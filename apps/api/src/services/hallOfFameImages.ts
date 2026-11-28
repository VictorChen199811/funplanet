import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import sharp, { type Metadata } from 'sharp';
import { env } from '../env.js';
import { badRequest } from '../http.js';
import { removeUploads } from './hallOfFame.js';

const INPUT = { limitInputPixels: 50_000_000 } as const;

async function probe(buffer: Buffer, animated = false): Promise<Metadata> {
  try {
    return await sharp(buffer, { ...INPUT, animated }).metadata();
  } catch {
    throw badRequest('無法讀取圖片，請上傳 PNG、JPG 或 WebP');
  }
}

/** 寫入上傳目錄；save 失敗時刪掉剛寫的檔 */
export async function storeUploads<T>(files: { name: string; data: Buffer }[], save: () => Promise<T>): Promise<T> {
  try {
    await mkdir(env.uploadDir, { recursive: true });
    await Promise.all(files.map((file) => writeFile(path.join(env.uploadDir, file.name), file.data)));
    return await save();
  } catch (error) {
    await removeUploads(files.map((file) => file.name));
    throw error;
  }
}

const PHOTO_SIZE = 1200;
const PHOTO_MIN = 400;
const PHOTO_FORMATS = ['png', 'jpeg', 'webp', 'gif', 'heif', 'tiff'];

/**
 * 名人堂照片一律裁成正方形：轉正手機照片的方向，以中央為準裁切，最大 1200×1200，存成 WebP。
 */
export async function preparePhoto(buffer: Buffer) {
  const metadata = await probe(buffer);
  // GIF 只取第一格；heif 是 AVIF（這版 sharp 解不了 iPhone 的 HEIC，前端會先轉成 JPG）
  if (!PHOTO_FORMATS.includes(metadata.format ?? '')) throw badRequest('照片只支援 JPG、PNG、WebP、GIF、AVIF、TIFF 或 HEIC');
  const { width, height } = metadata.autoOrient;
  if (!width || !height) throw badRequest('無法讀取圖片尺寸');
  if (Math.min(width, height) < PHOTO_MIN) throw badRequest(`照片短邊至少需要 ${PHOTO_MIN} 像素（目前 ${width}×${height}）`);
  try {
    const size = Math.min(PHOTO_SIZE, width, height);
    const data = await sharp(buffer, { ...INPUT, autoOrient: true })
      .resize(size, size, { fit: 'cover', position: 'centre' })
      .webp({ quality: 86 })
      .toBuffer();
    return { name: `hof-${randomUUID()}.webp`, data };
  } catch {
    throw badRequest(metadata.format === 'heif' ? '無法處理這張 HEIC 照片，請先另存成 JPG 再上傳' : '圖片內容損毀，無法處理');
  }
}

const FRAME_MAX = 1024;
const FRAME_MIN = 256;

/**
 * 外框是正方形、中央透明的效果圖。GIF 保留動畫並另存第一格當靜態圖；其他格式存 PNG。
 */
export async function prepareFrame(buffer: Buffer) {
  const metadata = await probe(buffer, true);
  const format = metadata.format ?? '';
  if (!['png', 'webp', 'gif'].includes(format)) throw badRequest('外框只支援 PNG、WebP 或 GIF（需要透明背景）');
  const animated = (metadata.pages ?? 1) > 1;
  if (animated && format !== 'gif') throw badRequest('動態外框請使用 GIF');
  const width = metadata.width ?? 0;
  const height = animated ? (metadata.pageHeight ?? metadata.height ?? 0) : (metadata.height ?? 0);
  if (!width || !height) throw badRequest('無法讀取圖片尺寸');
  if (Math.abs(width - height) > Math.max(width, height) * 0.02) throw badRequest(`外框必須是正方形（目前 ${width}×${height}）`);
  if (width < FRAME_MIN) throw badRequest(`外框至少需要 ${FRAME_MIN}×${FRAME_MIN} 像素`);
  if (!metadata.hasAlpha) throw badRequest('外框需要透明背景，中央才看得到照片');
  const size = Math.min(FRAME_MAX, width);
  try {
    const id = randomUUID();
    if (animated) {
      const gif = await sharp(buffer, { ...INPUT, animated: true }).resize(size, size, { fit: 'fill' }).gif().toBuffer();
      const still = await sharp(gif, { page: 0, pages: 1 }).png().toBuffer();
      return { files: [{ name: `hofframe-${id}.png`, data: still }, { name: `hofframe-${id}-motion.gif`, data: gif }], staticPath: `hofframe-${id}.png`, animatedPath: `hofframe-${id}-motion.gif` as string | null };
    }
    const png = await sharp(buffer, INPUT).resize(size, size, { fit: 'fill' }).png().toBuffer();
    return { files: [{ name: `hofframe-${id}.png`, data: png }], staticPath: `hofframe-${id}.png`, animatedPath: null as string | null };
  } catch {
    throw badRequest('圖片內容損毀，無法處理');
  }
}

/** 頁面背景：轉正後寬度最多 1600，存成 WebP */
export async function prepareBackground(buffer: Buffer) {
  const metadata = await probe(buffer);
  if (!['png', 'jpeg', 'webp'].includes(metadata.format ?? '')) throw badRequest('背景只支援 PNG、JPG 或 WebP');
  try {
    const data = await sharp(buffer, { ...INPUT, autoOrient: true })
      .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 84 })
      .toBuffer();
    return { name: `hofbg-${randomUUID()}.webp`, data };
  } catch {
    throw badRequest('圖片內容損毀，無法處理');
  }
}
