/**
 * 一次性：把內建的頭像框與戰隊背景版 GIF 轉成動態 WebP，並更新共用設定裡的網址。
 * 只有 WebP 比較小時才換；原本的 GIF 保留，給還開著舊版頁面的人用。
 *
 *   pnpm --filter @funplanet/api exec tsx src/scripts/convertBuiltinArt.ts
 */
import { readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp, { type Metadata } from 'sharp';
import { encodeWebp, type WebpSize } from '../services/webpVariant.js';

const publicDir = fileURLToPath(new URL('../../../web/public/', import.meta.url));
const sharedDir = fileURLToPath(new URL('../../../../packages/shared/src/', import.meta.url));

const FRAME: WebpSize = { width: 256, height: 256, fit: 'inside' };
// 背景版維持原尺寸
const BAR: WebpSize = { width: 100_000, fit: 'inside' };

async function sources(): Promise<{ url: string; size: WebpSize }[]> {
  const list: { url: string; size: WebpSize }[] = [];
  for (const dir of ['title-effects', 'team-frames']) {
    for (const name of await readdir(path.join(publicDir, dir))) {
      const url = `/${dir}/${name}/frame.gif`;
      if (await stat(path.join(publicDir, url)).then(() => true, () => false)) list.push({ url, size: FRAME });
    }
  }
  for (const name of await readdir(path.join(publicDir, 'team-ranking-bars'))) {
    if (name.endsWith('.gif')) list.push({ url: `/team-ranking-bars/${name}`, size: BAR });
  }
  return list.sort((a, b) => a.url.localeCompare(b.url));
}

const timing = (meta: Metadata) => JSON.stringify([meta.pages ?? 1, meta.loop ?? 0, meta.delay ?? []]);

const converted: string[] = [];
let before = 0;
let after = 0;
for (const { url, size } of await sources()) {
  const source = path.join(publicDir, url);
  const target = source.replace(/\.gif$/, '.webp');
  const original = await readFile(source);
  const started = performance.now();
  const { data } = await encodeWebp(original, size);
  const ms = Math.round(performance.now() - started);
  const [inMeta, outMeta] = await Promise.all([sharp(original, { animated: true }).metadata(), sharp(data, { animated: true }).metadata()]);
  if (timing(inMeta) !== timing(outMeta)) throw new Error(`${url} 的影格或時間不一致`);
  before += original.length;
  if (data.length >= original.length) {
    await unlink(target).catch(() => {});
    after += original.length;
    console.log(`保留 GIF  ${url}  ${original.length} → ${data.length}（${ms}ms）`);
    continue;
  }
  await writeFile(target, data);
  after += data.length;
  converted.push(url);
  console.log(`WebP     ${url}  ${original.length} → ${data.length}（${ms}ms，${outMeta.pages} 格）`);
}

for (const file of ['avatarFrames.ts', 'index.ts']) {
  const full = path.join(sharedDir, file);
  const text = await readFile(full, 'utf8');
  let next = text;
  for (const url of converted) next = next.replaceAll(`"${url}"`, `"${url.replace(/\.gif$/, '.webp')}"`).replaceAll(`'${url}'`, `'${url.replace(/\.gif$/, '.webp')}'`);
  if (next !== text) await writeFile(full, next);
}
console.log(`共 ${converted.length} 張改用 WebP：${before} → ${after} bytes`);
