import type { FinishType } from '@funplanet/shared';
import { loadFont } from '@remotion/fonts';
import type { CSSProperties } from 'react';
import { staticFile } from 'remotion';

/**
 * 寬體英文大字：和前台選手證同一套 Archivo（寬度軸 62%–125%）。
 * 依 Remotion 的做法從 public/ 載入字檔，Studio、Player 與輸出影片都讀得到；
 * 字檔是從 @fontsource-variable/archivo 複製的 latin 子集。
 */
const WIDE_FAMILY = 'Archivo Remotion';
void loadFont({ family: WIDE_FAMILY, url: staticFile('fonts/archivo-wdth.woff2'), weight: '100 900', stretch: '62% 125%' }).catch(() => undefined);

/**
 * 星空主題的顏色。Remotion 的 WebGL 特效（glow、lightLeak、lightning）只吃實際色碼、讀不到 CSS 變數，
 * 而 Studio 裡也沒有前台的 [data-cosmos] 外層，所以在這裡留一份。
 * 必須和 components/Layout.module.css 的 [data-cosmos] token 保持一致。
 */
export const COSMOS = {
  void: '#070b16',
  plate: '#0c1426',
  ion: '#7ad7f0',
  ionSoft: '#b7f3ff',
  /** 離子藍實心底上的字 */
  onAccent: '#04141c',
  starlight: '#e8f1ff',
  dust: '#9aabc4',
  stellar: '#e4c56a',
  stellarSoft: '#f6e7b8',
  nebula: '#b39dff',
  nebulaSoft: '#e2d9ff',
  aurora: '#7ee8b4',
  auroraSoft: '#d3f8e6',
  live: '#ff5a5a',
  goldDeep: '#f0d48a',
  silverDeep: '#d5dee8',
  bronzeDeep: '#e7b08a',
} as const;

/** 每種終結方式的代表色：轉停離子藍、擊飛極光綠、爆裂星雲紫、極限恆星金 */
export const FINISH_COLORS: Record<FinishType, { main: string; soft: string }> = {
  spin: { main: COSMOS.ion, soft: COSMOS.ionSoft },
  over: { main: COSMOS.aurora, soft: COSMOS.auroraSoft },
  burst: { main: COSMOS.nebula, soft: COSMOS.nebulaSoft },
  xtreme: { main: COSMOS.stellar, soft: COSMOS.stellarSoft },
};

export const FONT = "'IBM Plex Sans TC', 'PingFang TC', 'Noto Sans TC', 'Microsoft JhengHei', system-ui, sans-serif";

/** 和前台 passWide 一樣的寬體大寫英文 */
export const WIDE: CSSProperties = {
  fontFamily: `'${WIDE_FAMILY}', 'Archivo Variable', ${FONT}`,
  fontStretch: '125%',
  fontVariationSettings: "'wdth' 125",
  fontWeight: 900,
  textTransform: 'uppercase',
  letterSpacing: '-0.01em',
};

/** 和前台一樣的切角外框 */
export const CHAMFER = 'polygon(8px 0, 100% 0, 100% calc(100% - 8px), calc(100% - 8px) 100%, 0 100%, 0 8px)';

/** 投屏以 1280×720、30 fps 排版 */
export const VIDEO = { width: 1280, height: 720, fps: 30 } as const;

/** 透明度加在色碼上 */
export const alpha = (hex: string, a: number) => `color-mix(in srgb, ${hex} ${Math.round(a * 100)}%, transparent)`;
