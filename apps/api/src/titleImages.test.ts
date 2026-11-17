import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { cropTitleImage } from './services/titleImages.js';

const region = { left: 12, top: 30, width: 100, height: 40 };
const square = () => sharp({ create: { width: 128, height: 128, channels: 4, background: '#ff000080' } }).png().toBuffer();

describe('稱號圖片裁切', () => {
  it('未提供裁切時保留原檔', async () => {
    const original = await square();
    expect(await cropTitleImage(original, undefined)).toBe(original);
  });

  it.each(['png', 'webp'] as const)('正方形 %s 裁切成橫向並保留透明度', async (format) => {
    const original = await sharp(await square()).toFormat(format, { lossless: true }).toBuffer();
    const output = await cropTitleImage(original, JSON.stringify(region));
    expect(await sharp(output).metadata()).toMatchObject({ format, width: 100, height: 40, hasAlpha: true });
    expect(await sharp(output).raw().toBuffer()).toEqual(await sharp(original).extract(region).raw().toBuffer());
  });

  it('GIF 每格都裁切，保留透明度、順序、不同延遲與循環次數', async () => {
    const raw = Buffer.alloc(128 * 128 * 2 * 4);
    for (let frame = 0; frame < 2; frame++) {
      for (let y = 20; y < 100; y++) {
        for (let x = 20; x < 100; x++) {
          const offset = ((frame * 128 + y) * 128 + x) * 4;
          raw[offset + frame] = 255;
          raw[offset + 3] = 255;
        }
      }
    }
    const original = await sharp(raw, { raw: { width: 128, height: 256, channels: 4, pageHeight: 128 } }).gif({ delay: [80, 170], loop: 3 }).toBuffer();
    const output = await cropTitleImage(original, JSON.stringify(region));
    expect(await sharp(output, { animated: true }).metadata()).toMatchObject({ width: 100, pageHeight: 40, pages: 2, delay: [80, 170], loop: 3, hasAlpha: true });
    for (let page = 0; page < 2; page++) {
      expect(await sharp(output, { page, pages: 1 }).ensureAlpha().raw().toBuffer()).toEqual(
        await sharp(original, { page, pages: 1 }).extract(region).ensureAlpha().raw().toBuffer(),
      );
    }
  });

  it.each([
    '{', '{}', 'null', JSON.stringify({ ...region, top: 100 }),
    JSON.stringify({ ...region, left: -1 }), JSON.stringify({ ...region, left: 0.5 }),
    JSON.stringify({ ...region, width: 40 }), JSON.stringify({ ...region, height: 100 }),
    JSON.stringify({ ...region, extra: true }),
  ])('拒絕錯誤或超出邊界的裁切 %s', async (crop) => {
    await expect(cropTitleImage(await square(), crop)).rejects.toThrow('無法裁切圖片');
  });

  it('拒絕不支援或損壞的圖片', async () => {
    await expect(cropTitleImage(Buffer.from('invalid'), JSON.stringify(region))).rejects.toThrow();
    const jpeg = await sharp(await square()).jpeg().toBuffer();
    await expect(cropTitleImage(jpeg, JSON.stringify(region))).rejects.toThrow();
  });
});
