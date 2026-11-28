// 名人堂內建外框「星耀金框」：1024×1024 正方形、中央透明。
// 執行：node output/hall-of-fame-frame/build.mjs（在 apps/api 目錄可解析 sharp）
// 產出 apps/web/public/hall-of-fame/classic/frame.png（靜態）與 frame.webp（16 格動圖）
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../../apps/api/package.json', import.meta.url));
const sharp = require('sharp');
const out = fileURLToPath(new URL('../../apps/web/public/hall-of-fame/classic/', import.meta.url));
mkdirSync(out, { recursive: true });

const S = 1024;
const FRAMES = 16;

/** 四角的八芒星飾片 */
function star(cx, cy, r, fill) {
  const pts = [];
  for (let i = 0; i < 16; i += 1) {
    const a = (Math.PI / 8) * i - Math.PI / 2;
    const rr = i % 2 === 0 ? (i % 4 === 0 ? r : r * 0.62) : r * 0.24;
    pts.push(`${(cx + rr * Math.cos(a)).toFixed(1)},${(cy + rr * Math.sin(a)).toFixed(1)}`);
  }
  return `<polygon points="${pts.join(' ')}" fill="${fill}" stroke="#5a3a0a" stroke-width="2"/>`;
}

function svg(t) {
  // t：0..1 的動畫進度，控制沿對角掃過的光帶與四角星的閃爍
  const sweep = -0.6 + t * 2.2;
  const glow = 0.55 + 0.45 * Math.sin(t * Math.PI * 2);
  const corners = [[64, 64], [S - 64, 64], [64, S - 64], [S - 64, S - 64]];
  const sparkles = [[S / 2, 22], [S / 2, S - 22], [22, S / 2], [S - 22, S / 2]];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}" viewBox="0 0 ${S} ${S}">
  <defs>
    <linearGradient id="gold" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#fff3c4"/>
      <stop offset="0.25" stop-color="#e9b949"/>
      <stop offset="0.5" stop-color="#a8701c"/>
      <stop offset="0.75" stop-color="#f2cf6b"/>
      <stop offset="1" stop-color="#8a5a12"/>
    </linearGradient>
    <linearGradient id="shine" x1="0" y1="0" x2="1" y2="1">
      <stop offset="${Math.max(0, sweep - 0.12).toFixed(3)}" stop-color="#fff" stop-opacity="0"/>
      <stop offset="${Math.min(1, Math.max(0, sweep)).toFixed(3)}" stop-color="#fff" stop-opacity="0.95"/>
      <stop offset="${Math.min(1, sweep + 0.12).toFixed(3)}" stop-color="#fff" stop-opacity="0"/>
    </linearGradient>
    <radialGradient id="gem" cx="0.4" cy="0.35" r="0.7">
      <stop offset="0" stop-color="#f6e7ff"/>
      <stop offset="0.45" stop-color="#b57bff"/>
      <stop offset="1" stop-color="#4b1d8f"/>
    </radialGradient>
    <filter id="soft" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="6"/></filter>
    <mask id="ring">
      <rect width="${S}" height="${S}" fill="#fff"/>
      <rect x="58" y="58" width="${S - 116}" height="${S - 116}" rx="18" fill="#000"/>
    </mask>
  </defs>
  <!-- 外暈 -->
  <rect x="18" y="18" width="${S - 36}" height="${S - 36}" rx="34" fill="none" stroke="#f5c44e" stroke-opacity="${(0.35 * glow).toFixed(2)}" stroke-width="18" filter="url(#soft)"/>
  <!-- 主框 -->
  <rect width="${S}" height="${S}" fill="url(#gold)" mask="url(#ring)" rx="36"/>
  <rect x="14" y="14" width="${S - 28}" height="${S - 28}" rx="28" fill="none" stroke="#5a3a0a" stroke-width="3"/>
  <rect x="32" y="32" width="${S - 64}" height="${S - 64}" rx="22" fill="none" stroke="#fff4c8" stroke-opacity="0.75" stroke-width="3"/>
  <rect x="44" y="44" width="${S - 88}" height="${S - 88}" rx="20" fill="none" stroke="#6b4310" stroke-width="2"/>
  <rect x="58" y="58" width="${S - 116}" height="${S - 116}" rx="18" fill="none" stroke="#3a2306" stroke-width="4"/>
  <!-- 光帶 -->
  <rect width="${S}" height="${S}" fill="url(#shine)" mask="url(#ring)" rx="36" opacity="0.85"/>
  <!-- 四邊中央的晶石 -->
  ${sparkles.map(([x, y]) => `<g><rect x="${x - 16}" y="${y - 16}" width="32" height="32" transform="rotate(45 ${x} ${y})" fill="url(#gem)" stroke="#5a3a0a" stroke-width="2"/></g>`).join('')}
  <!-- 四角星 -->
  ${corners.map(([x, y]) => star(x, y, 58, 'url(#gold)')).join('')}
  ${corners.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="12" fill="url(#gem)" stroke="#5a3a0a" stroke-width="2"/>`).join('')}
  ${corners.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="30" fill="#fff6d8" opacity="${(0.25 * glow).toFixed(2)}" filter="url(#soft)"/>`).join('')}
</svg>`;
}

const render = (t) => sharp(Buffer.from(svg(t))).png().toBuffer();
await sharp(await render(0.5)).png({ compressionLevel: 9 }).toFile(`${out}frame.png`);
const frames = await Promise.all(Array.from({ length: FRAMES }, (_, i) => render(i / FRAMES)));
await sharp(frames, { join: { animated: true } })
  .webp({ quality: 82, effort: 6, loop: 0, delay: Array(FRAMES).fill(140) })
  .toFile(`${out}frame.webp`);
console.log('done', out);
