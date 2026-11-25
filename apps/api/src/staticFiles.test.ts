import { mkdtempSync } from 'node:fs';
import { mkdir, rm, unlink, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { env } from './env.js';
import { uploadsRouter, webStatic } from './staticFiles.js';

const root = mkdtempSync(path.join(os.tmpdir(), 'funplanet-static-'));
const originalUploadDir = env.uploadDir;
let app: express.Express;

const noise = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#000', noise: { type: 'gaussian', mean: 128, sigma: 40 } } }).png().toBuffer();

beforeAll(async () => {
  const uploads = path.join(root, 'uploads');
  for (const dir of [uploads, path.join(root, 'web/assets'), path.join(root, 'web/title-effects')]) await mkdir(dir, { recursive: true });
  (env as { uploadDir: string }).uploadDir = uploads;
  await writeFile(path.join(uploads, 'cover-a.png'), await noise(1000, 1400));
  await writeFile(path.join(uploads, 'avatar-a.png'), await noise(600, 1200));
  await writeFile(path.join(uploads, 'avatar-bad.png'), 'not an image');
  await writeFile(path.join(uploads, 'notice-a.png'), await noise(50, 50));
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
  for (const name of ['notice-a.png', 'cover-missing.png', '..%2Fcover-a.png']) {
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
