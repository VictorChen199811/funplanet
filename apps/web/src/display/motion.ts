import { useGSAP } from '@gsap/react';
import gsap from 'gsap';

// 外掛只註冊一次，之後所有投屏元件都能用 useGSAP
gsap.registerPlugin(useGSAP);

export { gsap, useGSAP };

/** 使用者在系統設定減少動態時，動畫直接跳到結果 */
export function prefersReducedMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** 電視上遠看的節奏：比網頁稍慢、收尾柔和 */
export const TV_EASE = 'power3.out';
