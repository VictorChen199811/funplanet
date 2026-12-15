import { useEffect, useRef } from 'react';

/**
 * 後台的即時更新：連上伺服器的推播，有任何寫入就呼叫 reload 重抓資料。
 * 推播斷線時瀏覽器會自己重連，重連後補抓一次；頁面原本的輪詢留著當保底。
 * 分頁在背景時關掉連線：背景分頁不跟著重抓，也不佔瀏覽器對同一個網站的連線數
 * （HTTP/1.1 只有 6 條，開太多後台分頁會把其他請求卡住）。切回來時重新連上並補抓一次。
 * enabled 為 false 時不連線。
 */
export function useLiveReload(reload: () => unknown, enabled = true): void {
  const latest = useRef(reload);
  latest.current = reload;

  useEffect(() => {
    if (!enabled) return;
    let source: EventSource | null = null;
    // 掛上頁面後第一次連上時，頁面才剛抓過資料；之後每次連上（斷線重連、從背景切回來）期間都可能漏了變動
    let fresh = true;
    const run = () => void latest.current();

    const open = () => {
      if (source) return;
      source = new EventSource('/api/staff/stream');
      source.addEventListener('changed', run);
      source.addEventListener('hello', () => {
        if (!fresh) run();
        fresh = false;
      });
    };
    const close = () => {
      source?.close();
      source = null;
    };
    const sync = () => {
      if (document.visibilityState === 'visible') open();
      else {
        close();
        // 還沒連上就被切到背景時，回來也要補抓
        fresh = false;
      }
    };

    sync();
    document.addEventListener('visibilitychange', sync);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      close();
    };
  }, [enabled]);
}
