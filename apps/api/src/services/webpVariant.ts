import sharp from 'sharp';

// 正式站只有 0.5 CPU；libvips 預設按主機核心數開執行緒，轉一張動圖就會搶光網站處理請求要用的 CPU
sharp.concurrency(1);

/** 縮圖的尺寸上限；只給高度時代表只限寬度 */
export interface WebpSize {
  width: number;
  height?: number;
  /** inside：完整放進框內；outside：短邊至少達到框（給 object-fit: cover 裁切用） */
  fit: 'inside' | 'outside';
}

/**
 * 解碼後的總像素上限（所有影格合計）。目前上傳的動圖最多約 60 格，
 * 2400×480 的背景版 60 格約 6900 萬像素；再大就直接送原圖，不冒記憶體用盡的風險。
 */
export const decodeLimit = { pixels: 72_000_000 };

export class TooManyPixelsError extends Error {}

/**
 * 轉成 WebP。動圖保留影格數、每格時間與循環次數；透明邊緣保留 alpha。
 * 回傳的 Buffer 可能比原檔大，是否採用由呼叫端決定。
 */
export async function encodeWebp(input: string | Buffer, size: WebpSize, quality = 75): Promise<{ data: Buffer; animated: boolean }> {
  const probe = await sharp(input, { animated: true, limitInputPixels: false }).metadata();
  const pages = probe.pages ?? 1;
  const frameHeight = probe.pageHeight ?? probe.height ?? 0;
  const pixels = (probe.width ?? 0) * frameHeight * pages;
  if (!probe.width || !frameHeight) throw new Error('無法讀取圖片尺寸');
  if (pixels > decodeLimit.pixels) throw new TooManyPixelsError(`圖片解碼後有 ${pixels} 像素，超過上限`);
  const animated = pages > 1;
  const image = sharp(input, animated
    ? { animated: true, limitInputPixels: decodeLimit.pixels }
    : { limitInputPixels: 50_000_000, autoOrient: true });
  const data = await image
    .resize(size.width, size.height ?? null, { fit: size.fit, withoutEnlargement: true })
    .webp({ quality, effort: 4 })
    .toBuffer();
  return { data, animated };
}
