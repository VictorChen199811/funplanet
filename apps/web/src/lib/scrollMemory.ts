import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router';

/** 每一筆瀏覽紀錄（location.key）離開時的捲動位置，按上一頁回來時捲回去 */
const positions = new Map<string, number>();
/** 上一個頁面的路徑：讓「回到排名」知道能不能直接回上一頁 */
let previousPath: string | null = null;

export function previousPathname(): string | null {
  return previousPath;
}

/** 資料是非同步載入的，頁面一開始可能還不夠高：等內容長出來再捲，最多等 3 秒，使用者自己動了就停 */
function restoreScroll(target: number): () => void {
  let frame = 0;
  const deadline = performance.now() + 3000;
  const stop = () => {
    cancelAnimationFrame(frame);
    for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const) window.removeEventListener(type, stop);
  };
  for (const type of ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const) window.addEventListener(type, stop, { passive: true });
  const tick = () => {
    const room = document.documentElement.scrollHeight - window.innerHeight;
    window.scrollTo(0, Math.min(target, Math.max(room, 0)));
    if (room >= target || performance.now() > deadline) stop();
    else frame = requestAnimationFrame(tick);
  };
  tick();
  return stop;
}

/** 換頁時捲到頂端；按上一頁／下一頁回到看過的頁面時，捲回當時的位置 */
export function useScrollMemory() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const key = useRef(location.key);
  const path = useRef(location.pathname);

  useEffect(() => {
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    const save = () => positions.set(key.current, window.scrollY);
    window.addEventListener('scroll', save, { passive: true });
    return () => window.removeEventListener('scroll', save);
  }, []);

  // 同一頁只換查詢字串（例如排名切換遊戲）也會換 key，位置要記在新的 key 底下
  useLayoutEffect(() => {
    key.current = location.key;
  }, [location.key]);

  useLayoutEffect(() => {
    if (path.current !== location.pathname) previousPath = path.current;
    path.current = location.pathname;
    const saved = navigationType === 'POP' ? positions.get(location.key) : undefined;
    if (saved === undefined) {
      window.scrollTo(0, 0);
      return;
    }
    return restoreScroll(saved);
    // 只看路徑：同一頁只換查詢字串時不捲動，維持原本的行為
  }, [location.pathname]);
}
