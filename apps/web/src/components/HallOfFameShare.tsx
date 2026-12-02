import {
  HALL_OF_FAME_PLACEMENT_LABELS,
  type HallOfFameDetail,
  type HallOfFamePerson,
  type HallOfFamePlacement,
} from '@funplanet/shared';
import { useState } from 'react';
import styles from './HallOfFameShare.module.css';

/** 分享圖：4:5 直式，Instagram、Threads、Facebook 動態都不會被裁切 */
const W = 1080;
const H = 1350;
const PHOTO = 680;
const PHOTO_TOP = 236;

const COLOR = {
  night: '#070b18',
  deep: '#0c1426',
  ion: '#7ad7f0',
  starlight: '#e8f1ff',
  muted: 'rgba(232, 241, 255, 0.72)',
  stellar: '#e4c56a',
  medal: { 1: '#e4c56a', 2: '#c9d3de', 3: '#d9935f' } as Record<HallOfFamePlacement, string>,
};
const PLACE_EN: Record<HallOfFamePlacement, string> = { 1: '1ST', 2: '2ND', 3: '3RD' };

export interface Honoree {
  placement: HallOfFamePlacement;
  person: HallOfFamePerson;
  teamName: string | null;
}

/** 目前登入的選手在這個項目裡的最好名次；不在名單上時為 null */
export function findHonoree(entry: HallOfFameDetail, userId: number | undefined): Honoree | null {
  if (!userId) return null;
  const found = [...entry.placings]
    .sort((a, b) => a.placement - b.placement)
    .flatMap((placing) => placing.people.filter((person) => person.userId === userId).map((person) => ({ placement: placing.placement, person, teamName: placing.team?.name ?? null })));
  return found[0] ?? null;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('圖片載入失敗，請重新整理後再試'));
    img.src = src;
  });
}

/** 品牌標誌是黑色、只有 viewBox 的 SVG：換成星光色並補上尺寸才能畫進 canvas */
async function loadMark(height: number): Promise<HTMLImageElement | null> {
  try {
    const svg = await (await fetch('/brand/funplanet-mark.svg')).text();
    const [, , vw = 1040, vh = 720] = (svg.match(/viewBox="([^"]+)"/)?.[1] ?? '').split(/\s+/).map(Number);
    const sized = svg.replace('<svg', `<svg width="${Math.round((height * vw) / vh)}" height="${height}"`).replaceAll('fill="#000"', `fill="${COLOR.starlight}"`);
    const url = URL.createObjectURL(new Blob([sized], { type: 'image/svg+xml' }));
    try {
      return await loadImage(url);
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return null; // 沒有標誌也照樣產生
  }
}

/** 字太長就縮小，直到放得進 maxWidth */
function fitFont(ctx: CanvasRenderingContext2D, text: string, weight: number, size: number, min: number, family: string, maxWidth: number) {
  let current = size;
  ctx.font = `${weight} ${current}px ${family}`;
  while (current > min && ctx.measureText(text).width > maxWidth) {
    current -= 2;
    ctx.font = `${weight} ${current}px ${family}`;
  }
}

function chamfer(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, cut: number) {
  ctx.beginPath();
  ctx.moveTo(x + cut, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h - cut);
  ctx.lineTo(x + w - cut, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + cut);
  ctx.closePath();
}

/** 圓角切角的小標籤（隊長、貢獻名次），回傳寬度方便往右排 */
function badge(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, fill: string, family: string) {
  ctx.font = `700 30px ${family}`;
  const w = ctx.measureText(text).width + 36;
  chamfer(ctx, x, y, w, 50, 10);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.fillStyle = '#0b1220';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + 18, y + 26);
  return w;
}

export async function drawShareImage(entry: HallOfFameDetail, honoree: Honoree): Promise<Blob> {
  const body = getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif';
  const wide = `'Archivo Variable', ${body}`;
  await Promise.all([document.fonts.load(`900 64px 'Archivo Variable'`), document.fonts.load(`700 64px ${body}`)]).catch(() => {});
  // 戰隊類別用選手所在名次的照片，亞季軍沒有照片時不借冠軍的
  const photoUrl = entry.category === 'team' ? (entry.placementPhotos[honoree.placement] ?? (honoree.placement === 1 ? entry.photoUrl : null)) : entry.photoUrl;
  const [photo, frame, mark] = await Promise.all([
    photoUrl ? loadImage(photoUrl) : Promise.resolve(null),
    loadImage(entry.frame.staticUrl).catch(() => null),
    loadMark(56),
  ]);

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('這個瀏覽器不支援產生圖片');
  const setWide = (on: boolean) => {
    if ('fontStretch' in ctx) ctx.fontStretch = on ? 'ultra-expanded' : 'normal';
  };

  // 背景：深空漸層、離子藍光暈與星點
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, COLOR.night);
  bg.addColorStop(1, COLOR.deep);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W * 0.8, PHOTO_TOP, 40, W * 0.8, PHOTO_TOP, 760);
  glow.addColorStop(0, 'rgba(48, 78, 160, 0.55)');
  glow.addColorStop(1, 'rgba(48, 78, 160, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(122, 215, 240, 0.14)';
  for (let y = 12; y < H; y += 28) for (let x = 12; x < W; x += 28) ctx.fillRect(x, y, 2, 2);

  // 頁首：品牌標誌與 HALL OF FAME
  const pad = 72;
  if (mark) ctx.drawImage(mark, pad, 56);
  setWide(true);
  ctx.fillStyle = COLOR.ion;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `900 30px ${wide}`;
  ctx.fillText('HALL OF FAME', W - pad, 96);
  ctx.font = `900 54px ${wide}`;
  ctx.textAlign = 'left';
  ctx.fillStyle = COLOR.starlight;
  ctx.fillText('NOW YOU KNOW', pad, 190);
  const lead = ctx.measureText('NOW YOU KNOW ').width;
  ctx.fillStyle = COLOR.stellar;
  ctx.fillText('MY NAME', pad + lead, 190);
  setWide(false);

  // 照片與外框：內建外框是切角，上傳的外框是完整正方形
  const px = (W - PHOTO) / 2;
  ctx.save();
  if (entry.frame.shape === 'chamfer') chamfer(ctx, px, PHOTO_TOP, PHOTO, PHOTO, PHOTO * 0.07);
  else { ctx.beginPath(); ctx.rect(px, PHOTO_TOP, PHOTO, PHOTO); }
  ctx.clip();
  ctx.fillStyle = COLOR.deep;
  ctx.fillRect(px, PHOTO_TOP, PHOTO, PHOTO);
  const inset = PHOTO * 0.012;
  if (photo) ctx.drawImage(photo, px + inset, PHOTO_TOP + inset, PHOTO - inset * 2, PHOTO - inset * 2);
  ctx.restore();
  if (frame) ctx.drawImage(frame, px, PHOTO_TOP, PHOTO, PHOTO);

  // 名次與名字
  const medal = COLOR.medal[honoree.placement];
  let y = PHOTO_TOP + PHOTO + 92;
  setWide(true);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = medal;
  ctx.font = `900 64px ${wide}`;
  ctx.fillText(PLACE_EN[honoree.placement], pad, y);
  const enWidth = ctx.measureText(PLACE_EN[honoree.placement]).width;
  setWide(false);
  ctx.font = `700 40px ${body}`;
  ctx.fillText(HALL_OF_FAME_PLACEMENT_LABELS[honoree.placement], pad + enWidth + 20, y - 4);

  ctx.fillStyle = COLOR.starlight;
  const nameMax = W - pad * 2;
  fitFont(ctx, honoree.person.name, 700, 64, 40, body, nameMax);
  y += 82;
  ctx.fillText(honoree.person.name, pad, y, nameMax);

  // 戰隊：隊名與隊長、貢獻名次標籤
  y += 30;
  let bx = pad;
  if (honoree.teamName) {
    ctx.fillStyle = COLOR.muted;
    fitFont(ctx, honoree.teamName, 600, 34, 24, body, 460);
    ctx.textBaseline = 'middle';
    ctx.fillText(honoree.teamName, bx, y + 26, 460);
    bx += Math.min(ctx.measureText(honoree.teamName).width, 460) + 20;
  }
  if (honoree.person.captain) bx += badge(ctx, '隊長', bx, y, COLOR.ion, body) + 12;
  if (honoree.person.contributionRank) badge(ctx, `貢獻第 ${honoree.person.contributionRank} 名`, bx, y, COLOR.medal[honoree.person.contributionRank], body);

  // 頁尾：項目標題與日期
  ctx.textBaseline = 'alphabetic';
  ctx.strokeStyle = 'rgba(122, 215, 240, 0.35)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(pad, H - 120);
  ctx.lineTo(W - pad, H - 120);
  ctx.stroke();
  ctx.fillStyle = COLOR.muted;
  ctx.textAlign = 'left';
  fitFont(ctx, entry.title, 600, 32, 22, body, W - pad * 2 - 260);
  ctx.fillText(entry.title, pad, H - 66, W - pad * 2 - 260);
  setWide(true);
  ctx.textAlign = 'right';
  ctx.fillStyle = COLOR.ion;
  ctx.font = `900 28px ${wide}`;
  ctx.fillText(entry.achievedOn.replaceAll('-', '.'), W - pad, H - 66);
  setWide(false);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('產生圖片失敗，請再試一次');
  return blob;
}

/** 獲選的選手才看得到：手機可直接分享到社群，其他情況下載 PNG */
export function HallOfFameShareButton({ entry, honoree }: { entry: HallOfFameDetail; honoree: Honoree }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileName = `FUNPLANET名人堂-${entry.title}-${honoree.person.name}.png`.replace(/[\\/:*?"<>|]/g, '');

  const run = async (mode: 'share' | 'download') => {
    setBusy(true);
    setError('');
    try {
      const blob = await drawShareImage(entry, honoree);
      const file = new File([blob], fileName, { type: 'image/png' });
      if (mode === 'share' && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: entry.title });
        return;
      }
      const href = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = href;
      a.download = fileName;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch (err) {
      // 使用者關掉分享選單不算錯誤
      if (!(err instanceof DOMException && err.name === 'AbortError')) setError(err instanceof Error ? err.message : '產生圖片失敗，請再試一次');
    } finally {
      setBusy(false);
    }
  };

  const canShareFiles = typeof navigator !== 'undefined' && typeof navigator.canShare === 'function';
  return (
    <div className={styles.share}>
      <p className={styles.note}>恭喜入選名人堂！下載專屬圖片分享到社群。</p>
      <div className={styles.actions}>
        {canShareFiles && <button className="btn" type="button" disabled={busy} onClick={() => void run('share')}>{busy ? '產生中…' : '分享圖片'}</button>}
        <button className={canShareFiles ? 'btn btn-outline' : 'btn'} type="button" disabled={busy} onClick={() => void run('download')}>{busy && !canShareFiles ? '產生中…' : '下載圖片'}</button>
      </div>
      {error && <p className={styles.error} role="alert">{error}</p>}
    </div>
  );
}
