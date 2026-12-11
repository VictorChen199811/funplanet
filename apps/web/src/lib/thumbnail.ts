import type { SyntheticEvent } from 'react';

const UPLOAD = /^\/uploads\/((?:avatar|team|cover|title|bar|frame|notice|poster|ranking|hof|hofframe)-[A-Za-z0-9_-]+\.(?:png|jpg|webp|gif))$/;

/** 上傳的頭像、戰隊圖、封面、稱號、背景版、頭像框、公告、賽季圖與名人堂照片改用縮圖網址；其他圖片原樣回傳 */
export function thumbnailUrl(url: string): string;
export function thumbnailUrl(url: string | null): string | null;
export function thumbnailUrl(url: string | null): string | null {
  if (!url) return url;
  const match = UPLOAD.exec(url);
  return match ? `/uploads/thumb/${match[1]}` : url;
}

/** 賽事頁頂端用的大圖（寬 1080）；列表仍用 thumbnailUrl 的 480 縮圖 */
export function largeCoverUrl(url: string): string {
  const match = /^\/uploads\/(cover-[A-Za-z0-9_-]+\.(?:png|jpg|webp))$/.exec(url);
  return match ? `/uploads/large/${match[1]}` : url;
}

/** 圖片載入失敗時依序改用後面的網址，例如動圖縮圖 → 靜態縮圖 → 靜態原圖 */
export function imageFallback(...urls: string[]) {
  return (event: SyntheticEvent<HTMLImageElement>) => {
    const img = event.currentTarget;
    const current = img.getAttribute('src');
    const next = urls.slice(urls.indexOf(current ?? '') + 1).find((url) => url !== current);
    if (next) img.src = next;
  };
}

/**
 * 動圖與它的靜態圖（減少動態時用）都改用縮圖。
 * 載入失敗時依序退回：動圖縮圖 → 動圖原檔 → 靜態縮圖 → 靜態原檔。
 */
export function motionImage(staticUrl: string, animatedUrl: string | null, animated = true) {
  const still = thumbnailUrl(staticUrl);
  const moving = animated && animatedUrl ? thumbnailUrl(animatedUrl) : null;
  return {
    src: moving ?? still,
    /** 給 prefers-reduced-motion 的 <source>；沒有動圖時為 null */
    reducedSrc: moving ? still : null,
    onError: imageFallback(...[moving, animated ? animatedUrl : null, still, staticUrl].filter((url): url is string => Boolean(url))),
  };
}
