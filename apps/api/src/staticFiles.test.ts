import { mkdtempSync } from 'node:fs';
import { mkdir, rm, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { env } from './env.js';
import { thumbnailWait, uploadsRouter, webStatic } from './staticFiles.js';
import { prewarmAnimatedUploads } from './services/uploadImages.js';
import { decodeLimit } from './services/webpVariant.js';

const root = mkdtempSync(path.join(os.tmpdir(), 'funplanet-static-'));
const originalUploadDir = env.uploadDir;
let app: express.Express;

const noise = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#000', noise: { type: 'gaussian', mean: 128, sigma: 40 } } }).png().toBuffer();

/** 透明底、會移動的方塊動畫，跟上傳的稱號、背景版一樣有透明邊緣 */
function animatedGif(width: number, frameHeight: number, frames: number) {
  const pixels = Buffer.alloc(width * frameHeight * frames * 4);
  for (let f = 0; f < frames; f += 1) {
    for (let y = 0; y < frameHeight; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const offset = ((f * frameHeight + y) * width + x) * 4;
        const inside = Math.abs(x - (width * (f + 1)) / (frames + 1)) < width / 6 && Math.abs(y - frameHeight / 2) < frameHeight / 3;
        if (!inside) continue;
        pixels.set([(x * 7 + f * 40) % 256, (y * 5) % 256, (x * y) % 256, 255], offset);
      }
    }
  }
  return sharp(pixels, { raw: { width, height: frameHeight * frames, channels: 4, pageHeight: frameHeight } })
    .gif({ delay: Array.from({ length: frames }, (_, i) => 80 + i * 10), loop: 3 })
    .toBuffer();
}

beforeAll(async () => {
  const uploads = path.join(root, 'uploads');
  for (const dir of [uploads, path.join(root, 'web/assets'), path.join(root, 'web/title-effects')]) await mkdir(dir, { recursive: true });
  (env as { uploadDir: string }).uploadDir = uploads;
  await writeFile(path.join(uploads, 'cover-a.png'), await noise(1000, 1400));
  await writeFile(path.join(uploads, 'avatar-a.png'), await noise(600, 1200));
  await writeFile(path.join(uploads, 'avatar-bad.png'), 'not an image');
  await writeFile(path.join(uploads, 'notice-a.png'), await noise(1600, 3000));
  await writeFile(path.join(uploads, 'event-a.png'), await noise(50, 50));
  await writeFile(path.join(uploads, 'poster-a.jpg'), await sharp(await noise(2000, 1000)).jpeg().toBuffer());
  await writeFile(path.join(uploads, 'ranking-a.png'), await noise(1500, 500));
  await writeFile(path.join(uploads, 'title-a.gif'), await animatedGif(960, 240, 12));
  await writeFile(path.join(uploads, 'bar-a.gif'), await animatedGif(1600, 200, 8));
  await writeFile(path.join(uploads, 'frame-a.gif'), await animatedGif(512, 512, 6));
  await writeFile(path.join(uploads, 'frame-tiny.gif'), await sharp({ create: { width: 4, height: 8, channels: 4, background: '#f00', pageHeight: 4 } }).gif().toBuffer());
  await writeFile(path.join(root, 'web/assets/a-123.js'), 'a');
  await writeFile(path.join(root, 'web/title-effects/frame.gif'), 'gif');
  app = express();
  app.use('/uploads', uploadsRouter());
  app.use(webStatic(path.join(root, 'web')));
});
afterAll(async () => {
  (env as { uploadDir: string }).uploadDir = originalUploadDir;
  await rm(root, { recursive: true, force: true });
});

it('serves small thumbnails that can be cached for a year', async () => {
  const responses = await Promise.all([1, 2].map(() => request(app).get('/uploads/thumb/cover-a.png').expect(200)));
  const cover = responses[0]!;
  expect(cover.headers['content-type']).toBe('image/webp');
  expect(cover.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  expect(await sharp(cover.body).metadata()).toMatchObject({ width: 343, height: 480 });
  const avatar = await request(app).get('/uploads/thumb/avatar-a.png').expect(200);
  expect(await sharp(avatar.body).metadata()).toMatchObject({ width: 256, height: 512 });
});

it('rejects unsupported names and falls back to the original for unreadable images', async () => {
  for (const name of ['event-a.png', 'cover-missing.png', '..%2Fcover-a.png', 'title-a.svg']) {
    await request(app).get(`/uploads/thumb/${name}`).expect(404);
  }
  const fallback = await request(app).get('/uploads/thumb/avatar-bad.png').expect(200);
  expect(fallback.headers['cache-control']).toBe('public, max-age=300');
});

it('stops serving a thumbnail once the original is removed', async () => {
  await writeFile(path.join(env.uploadDir, 'avatar-gone.png'), await noise(20, 20));
  await request(app).get('/uploads/thumb/avatar-gone.png').expect(200);
  await unlink(path.join(env.uploadDir, 'avatar-gone.png'));
  await request(app).get('/uploads/thumb/avatar-gone.png').expect(404);
});

it('keeps unchanged art cached across deploys', async () => {
  const asset = await request(app).get('/assets/a-123.js').expect(200);
  expect(asset.headers['cache-control']).toContain('immutable');
  const first = await request(app).get('/title-effects/frame.gif').expect(200);
  expect(first.headers['cache-control']).toBe('public, max-age=86400');
  const file = path.join(root, 'web/title-effects/frame.gif');
  await utimes(file, new Date(), new Date(Date.now() + 60_000));
  await request(app).get('/title-effects/frame.gif').set('If-None-Match', first.headers.etag!).expect(304);
  await writeFile(file, 'new');
  await request(app).get('/title-effects/frame.gif').set('If-None-Match', first.headers.etag!).expect(200);
});

it('converts uploaded animations to smaller animated WebP that keeps frames, timing and loop', async () => {
  const cases = [['title-a.gif', 480, 120], ['bar-a.gif', 1000, 125], ['frame-a.gif', 256, 256]] as const;
  for (const [name, width, height] of cases) {
    const response = await request(app).get(`/uploads/thumb/${name}`).expect(200);
    expect(response.headers['content-type']).toBe('image/webp');
    expect(response.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    const [before, after] = await Promise.all([
      sharp(path.join(env.uploadDir, name), { animated: true }).metadata(),
      sharp(response.body, { animated: true }).metadata(),
    ]);
    expect(after).toMatchObject({ width, pageHeight: height, pages: before.pages, loop: before.loop, delay: before.delay, hasAlpha: true });
    expect(response.body.length).toBeLessThan((await stat(path.join(env.uploadDir, name))).size);
  }
});

it('serves the original when WebP would not be smaller', async () => {
  const response = await request(app).get('/uploads/thumb/frame-tiny.gif').expect(200);
  expect(response.headers['content-type']).toBe('image/gif');
  expect(response.headers['cache-control']).toBe('public, max-age=31536000, immutable');
});

it('limits notices, posters, ranking banners and large covers to fixed sizes', async () => {
  const size = async (url: string) => sharp((await request(app).get(url).expect(200)).body).metadata();
  expect(await size('/uploads/thumb/notice-a.png')).toMatchObject({ format: 'webp', width: 640, height: 1200 });
  expect(await size('/uploads/thumb/poster-a.jpg')).toMatchObject({ format: 'webp', width: 1080, height: 540 });
  expect(await size('/uploads/thumb/ranking-a.png')).toMatchObject({ format: 'webp', width: 1080, height: 360 });
  expect(await size('/uploads/large/cover-a.png')).toMatchObject({ format: 'webp', width: 1000, height: 1400 });
  expect(await size('/uploads/thumb/cover-a.png')).toMatchObject({ width: 343, height: 480 });
  for (const url of ['/uploads/large/avatar-a.png', '/uploads/large/notice-a.png', '/uploads/thumb/1080/cover-a.png']) {
    await request(app).get(url).expect(404);
  }
});

it('answers with the original and a short cache while a slow conversion finishes', async () => {
  await writeFile(path.join(env.uploadDir, 'title-slow.gif'), await animatedGif(960, 240, 4));
  thumbnailWait.ms = 0;
  try {
    const first = await request(app).get('/uploads/thumb/title-slow.gif').expect(200);
    expect(first.headers['content-type']).toBe('image/gif');
    expect(first.headers['cache-control']).toBe('public, max-age=300');
  } finally {
    thumbnailWait.ms = 3000;
  }
  const later = await request(app).get('/uploads/thumb/title-slow.gif').expect(200);
  expect(later.headers['content-type']).toBe('image/webp');
  expect(later.headers['cache-control']).toContain('immutable');
});

it('prewarms existing animated uploads in the background', async () => {
  await writeFile(path.join(env.uploadDir, 'bar-warm.gif'), await animatedGif(1200, 200, 4));
  expect(await prewarmAnimatedUploads()).toBeGreaterThan(0);
  // 已轉好的圖不必等，就算等待時間是 0 也直接拿到 WebP
  thumbnailWait.ms = 0;
  try {
    const response = await request(app).get('/uploads/thumb/bar-warm.gif').expect(200);
    expect(response.headers['content-type']).toBe('image/webp');
  } finally {
    thumbnailWait.ms = 3000;
  }
  expect(await prewarmAnimatedUploads()).toBe(0);
});

it('sends the original instead of decoding animations with too many pixels', async () => {
  await writeFile(path.join(env.uploadDir, 'title-huge.gif'), await animatedGif(400, 100, 4));
  const limit = decodeLimit.pixels;
  decodeLimit.pixels = 400 * 100 * 4 - 1;
  try {
    for (let i = 0; i < 2; i += 1) {
      const response = await request(app).get('/uploads/thumb/title-huge.gif').expect(200);
      expect(response.headers['content-type']).toBe('image/gif');
      expect(response.headers['cache-control']).toBe('public, max-age=300');
    }
  } finally {
    decodeLimit.pixels = limit;
  }
});

it('keeps converted thumbnails on the upload disk so a restart does not convert them again', async () => {
  await writeFile(path.join(env.uploadDir, 'frame-keep.gif'), await animatedGif(512, 512, 4));
  await request(app).get('/uploads/thumb/frame-keep.gif').expect(200);
  await request(app).get('/uploads/thumb/frame-tiny.gif').expect(200);
  expect((await stat(path.join(env.uploadDir, '.thumbs/v1/thumb/frame-keep.gif.webp'))).size).toBeGreaterThan(0);
  await stat(path.join(env.uploadDir, '.thumbs/v1/thumb/frame-tiny.gif.orig'));
  // 縮圖資料夾不對外公開
  await request(app).get('/uploads/.thumbs/v1/thumb/frame-keep.gif.webp').expect(404);

  // 模擬重開：模組狀態全部清空，只剩磁碟上的檔案。
  // title-huge.gif 前面故意調低像素上限而沒轉，重開後上限恢復就會轉，先拿掉以免干擾計數
  await unlink(path.join(env.uploadDir, 'title-huge.gif'));
  const uploadDir = env.uploadDir;
  vi.resetModules();
  const fresh = await import('./env.js');
  (fresh.env as { uploadDir: string }).uploadDir = uploadDir;
  const images = await import('./services/uploadImages.js');
  try {
    expect(await images.prewarmAnimatedUploads()).toBe(0);
    expect(await images.thumbnailFile('frame-keep.gif', 'thumb', 0)).toMatchObject({ original: false });
    expect(await images.thumbnailFile('frame-tiny.gif', 'thumb', 0)).toMatchObject({ original: true });
  } finally {
    (fresh.env as { uploadDir: string }).uploadDir = originalUploadDir;
  }
});

it('removes thumbnails whose original is gone and folders from older cache versions', async () => {
  const cache = path.join(env.uploadDir, '.thumbs');
  await mkdir(path.join(cache, 'v1/thumb'), { recursive: true });
  await mkdir(path.join(cache, 'v0/thumb'), { recursive: true });
  await writeFile(path.join(cache, 'v1/thumb/bar-ghost.gif.webp'), 'x');
  await writeFile(path.join(cache, 'v1/thumb/bar-ghost.gif.webp.0b1c-2d.tmp'), 'x');
  await writeFile(path.join(cache, 'v0/thumb/bar-a.gif.webp'), 'x');
  await prewarmAnimatedUploads();
  await expect(stat(path.join(cache, 'v1/thumb/bar-ghost.gif.webp'))).rejects.toThrow();
  await expect(stat(path.join(cache, 'v1/thumb/bar-ghost.gif.webp.0b1c-2d.tmp'))).rejects.toThrow();
  await expect(stat(path.join(cache, 'v0'))).rejects.toThrow();
  await stat(path.join(cache, 'v1/thumb/bar-a.gif.webp'));
});
