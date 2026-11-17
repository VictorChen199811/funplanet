import sharp from 'sharp';
import { z } from 'zod';
import { badRequest } from '../http.js';

const cropSchema = (kind: 'title' | 'bar') => z.object({
  left: z.number().int().min(0),
  top: z.number().int().min(0),
  width: z.number().int().min(kind === 'bar' ? 240 : 96).max(kind === 'bar' ? 2400 : 2048),
  height: z.number().int().min(kind === 'bar' ? 40 : 24).max(kind === 'bar' ? 480 : 512),
}).strict().refine((crop) => crop.width > crop.height);

/** Crop all GIF frames together so timing, loop and transparency survive. */
export async function cropTitleImage(buffer: Buffer, cropJson: unknown, kind: 'title' | 'bar' = 'title'): Promise<Buffer> {
  if (cropJson === undefined) return buffer;
  try {
    if (typeof cropJson !== 'string') throw new Error('crop');
    const crop = cropSchema(kind).parse(JSON.parse(cropJson));
    const image = sharp(buffer, { animated: true, limitInputPixels: 16_777_216 });
    const metadata = await image.metadata();
    const height = metadata.pageHeight ?? metadata.height;
    if (!metadata.width || !height || crop.left + crop.width > metadata.width || crop.top + crop.height > height) throw new Error('bounds');
    if (!['png', 'webp', 'gif'].includes(metadata.format ?? '') || (metadata.format !== 'gif' && (metadata.pages ?? 1) > 1)) throw new Error('format');
    const extracted = image.extract(crop);
    const result = await (metadata.format === 'gif' ? extracted.gif() : metadata.format === 'webp' ? extracted.webp({ lossless: true }) : extracted.png()).toBuffer();
    if (result.length > 2 * 1024 * 1024) throw new Error('size');
    return result;
  } catch {
    throw badRequest('無法裁切圖片，請確認裁切範圍在圖片內、寬度大於高度，且輸出不超過 2MB');
  }
}
