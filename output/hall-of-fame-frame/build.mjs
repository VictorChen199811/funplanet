// 名人堂內建外框「星耀登入證框」：1024×1024、中央透明，設計語言同選手登入證：
// 左上、右下切角，離子藍到恆星金的細漸層邊，HUD 角括號，頂端卡孔，全息光帶斜掃。
// 執行：node output/hall-of-fame-frame/build.mjs（從 apps/api 解析 sharp）
// 產出 apps/web/public/hall-of-fame/classic/frame.png（靜態）與 frame.webp（16 格動圖）
// 切角大小（CUT / S = 7%）必須和 HallOfFamePhoto.module.css 的 --hof-cut 一致。
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../../apps/api/package.json', import.meta.url));
const sharp = require('sharp');
const out = fileURLToPath(new URL('../../apps/web/public/hall-of-fame/classic/', import.meta.url));
mkdirSync(out, { recursive: true });

const S = 1024;
const CUT = 72; // 7%
const B = 14; // 外框寬度
const FRAMES = 16;

const ION = '#7ad7f0';
const ION_SOFT = '#b7f3ff';
const STAR = '#e8f1ff';
const GOLD = '#e4c56a';

/** 切角多邊形，inset 為往內縮的距離 */
function chamfer(inset) {
  const c = CUT - inset * 0.414; // 內縮後斜邊保持 45 度
  const a = inset;
  const b = S - inset;
  return `${a + c},${a} ${b},${a} ${b},${b - c} ${b - c},${b} ${a},${b} ${a},${a + c}`;
}

function svg(t) {
  // t：0..1 的動畫進度。光帶沿對角線掃過；邊上的光點繞一圈
  const sweep = -0.3 + t * 1.6;
  const pulse = 0.5 + 0.5 * Math.sin(t * Math.PI * 2);
  // 光點沿外框中線繞行
  const perimeter = [
    [CUT, B / 2], [S - B / 2, B / 2], [S - B / 2, S - CUT], [S - CUT, S - B / 2], [B / 2, S - B / 2], [B / 2, CUT], [CUT, B / 2],
  ];
  const lengths = perimeter.slice(1).map((p, i) => Math.hypot(p[0] - perimeter[i][0], p[1] - perimeter[i][1]));
  let d = t * lengths.reduce((s, l) => s + l, 0);
  let glint = perimeter[0];
  for (let i = 0; i < lengths.length; i += 1) {
    if (d <= lengths[i]) {
      const [x0, y0] = perimeter[i];
      const [x1, y1] = perimeter[i + 1];
      glint = [x0 + ((x1 - x0) * d) / lengths[i], y0 + ((y1 - y0) * d) / lengths[i]];
      break;
    }
    d -= lengths[i];
  }
  const stop = (o) => Math.min(1, Math.max(0, o)).toFixed(3);
  const ticks = Array.from({ length: 9 }, (_, i) => {
    const x = CUT + 40 + i * 14;
    return `<rect x="${x}" y="${B + 12}" width="2" height="${i % 4 === 0 ? 14 : 8}" fill="${ION}" opacity="0.7"/>`;
  }).join('');
  const ticksBottom = Array.from({ length: 9 }, (_, i) => {
    const x = S - CUT - 40 - i * 14;
    return `<rect x="${x}" y="${S - B - 12 - (i % 4 === 0 ? 14 : 8)}" width="2" height="${i % 4 === 0 ? 14 : 8}" fill="${GOLD}" opacity="0.75"/>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">
  <defs>
    <!-- 同 .pc 的外框漸層：離子淺藍 → 星光 → 離子藍，收在恆星金（榮譽） -->
    <linearGradient id="edge" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${ION_SOFT}"/>
      <stop offset="0.3" stop-color="${STAR}" stop-opacity="0.55"/>
      <stop offset="0.65" stop-color="${ION}"/>
      <stop offset="1" stop-color="${GOLD}"/>
    </linearGradient>
    <!-- 同 .holo 的全息光帶 -->
    <linearGradient id="holo" x1="0" y1="0" x2="1" y2="0.85">
      <stop offset="${stop(sweep - 0.16)}" stop-color="#fff" stop-opacity="0"/>
      <stop offset="${stop(sweep - 0.05)}" stop-color="${ION}" stop-opacity="0.55"/>
      <stop offset="${stop(sweep)}" stop-color="#fff" stop-opacity="0.9"/>
      <stop offset="${stop(sweep + 0.05)}" stop-color="${GOLD}" stop-opacity="0.5"/>
      <stop offset="${stop(sweep + 0.16)}" stop-color="#fff" stop-opacity="0"/>
    </linearGradient>
    <mask id="ring">
      <polygon points="${chamfer(0)}" fill="#fff"/>
      <polygon points="${chamfer(B)}" fill="#000"/>
    </mask>
    <mask id="inner">
      <polygon points="${chamfer(B)}" fill="#fff"/>
    </mask>
    <filter id="glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="7"/></filter>
  </defs>

  <!-- 外框本體 -->
  <polygon points="${chamfer(0)}" fill="url(#edge)" mask="url(#ring)"/>
  <polygon points="${chamfer(0)}" fill="url(#holo)" mask="url(#ring)"/>
  <!-- 內側細線（同 line-2） -->
  <polygon points="${chamfer(B + 10)}" fill="none" stroke="${ION}" stroke-opacity="0.4" stroke-width="2"/>
  <!-- 照片上的淡全息光帶 -->
  <rect width="${S}" height="${S}" fill="url(#holo)" mask="url(#inner)" opacity="0.14"/>

  <!-- 頂端卡孔，同登入證 -->
  <rect x="${S / 2 - 46}" y="${B + 10}" width="92" height="16" rx="8" fill="#050507"/>
  <rect x="${S / 2 - 46}" y="${B + 10}" width="92" height="16" rx="8" fill="none" stroke="#fff" stroke-opacity="0.12" stroke-width="2"/>

  <!-- HUD 角括號：右上離子藍、左下恆星金 -->
  <path d="M ${S - B - 120} ${B + 18} H ${S - B - 18} V ${B + 120}" fill="none" stroke="${ION_SOFT}" stroke-width="6"/>
  <path d="M ${B + 18} ${S - B - 120} V ${S - B - 18} H ${B + 120}" fill="none" stroke="${GOLD}" stroke-width="6"/>
  <!-- 切角斜邊上的亮段 -->
  <line x1="${B + 6}" y1="${CUT + 30}" x2="${CUT + 30}" y2="${B + 6}" stroke="${STAR}" stroke-width="5" stroke-linecap="square"/>
  <line x1="${S - B - 6}" y1="${S - CUT - 30}" x2="${S - CUT - 30}" y2="${S - B - 6}" stroke="${GOLD}" stroke-width="5" stroke-linecap="square"/>

  <!-- 刻度 -->
  ${ticks}
  ${ticksBottom}

  <!-- 恆星：右下角括號旁，四芒星 -->
  <g transform="translate(${S - CUT - 210} ${S - B - 34})">
    <path d="M0 -16 L4 -4 L16 0 L4 4 L0 16 L-4 4 L-16 0 L-4 -4 Z" fill="${GOLD}" opacity="${(0.6 + 0.4 * pulse).toFixed(2)}"/>
  </g>

  <!-- 繞行光點 -->
  <circle cx="${glint[0].toFixed(1)}" cy="${glint[1].toFixed(1)}" r="16" fill="${ION_SOFT}" opacity="0.8" filter="url(#glow)"/>
  <circle cx="${glint[0].toFixed(1)}" cy="${glint[1].toFixed(1)}" r="5" fill="#fff"/>
</svg>`;
}

const render = (t) => sharp(Buffer.from(svg(t))).png().toBuffer();
// 靜態圖取光帶不在畫面上的一格，減少動態效果時畫面乾淨
await sharp(await render(0.95)).png({ compressionLevel: 9 }).toFile(`${out}frame.png`);
const frames = await Promise.all(Array.from({ length: FRAMES }, (_, i) => render(i / FRAMES)));
await sharp(frames, { join: { animated: true } })
  .webp({ quality: 82, effort: 6, loop: 0, delay: Array(FRAMES).fill(140) })
  .toFile(`${out}frame.webp`);
console.log('done', out);
