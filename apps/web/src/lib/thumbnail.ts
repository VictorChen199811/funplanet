/** 上傳的頭像、戰隊圖與封面改用縮圖網址；其他圖片原樣回傳 */
export function thumbnailUrl(url: string): string {
  const match = /^\/uploads\/((?:avatar|team|cover)-[A-Za-z0-9_-]+\.(?:png|jpg|webp))$/.exec(url);
  return match ? `/uploads/thumb/${match[1]}` : url;
}
