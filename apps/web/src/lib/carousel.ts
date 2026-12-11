import { useSyncExternalStore } from 'react';

/** 背景版輪播每一條停留的時間 */
export const CAROUSEL_SECONDS = 6;
const PERIOD = CAROUSEL_SECONDS * 1000;

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;

// 整頁共用一個計時器，對齊時鐘：同一位選手出現在好幾處時會一起換
function schedule() {
  timer = setTimeout(() => {
    schedule();
    for (const listener of listeners) listener();
  }, PERIOD - (Date.now() % PERIOD) + 20);
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) schedule();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) clearTimeout(timer);
  };
}

const idle = () => () => {};
const still = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 目前輪到第幾條；只有一條或使用者要求減少動態時固定在第一條 */
export function useCarouselIndex(count: number): number {
  const index = () => (count > 1 && !still() ? Math.floor(Date.now() / PERIOD) % count : 0);
  return useSyncExternalStore(count > 1 ? subscribe : idle, index);
}
