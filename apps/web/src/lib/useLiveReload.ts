import { useEffect, useRef } from 'react';

/**
 * 後台的即時更新：連上伺服器的推播，有任何寫入就呼叫 reload 重抓資料。
 * 推播斷線時瀏覽器會自己重連，重連後補抓一次；頁面原本的輪詢留著當保底。
 * enabled 為 false 時不連線。
 */
export function useLiveReload(reload: () => unknown, enabled = true): void {
  const latest = useRef(reload);
  latest.current = reload;

  useEffect(() => {
    if (!enabled) return;
    const source = new EventSource('/api/staff/stream');
    let connected = false;
    const run = () => void latest.current();
    source.addEventListener('changed', run);
    // 第一次連上時頁面才剛抓過資料；之後的 hello 是斷線重連，期間可能漏了變動
    source.addEventListener('hello', () => {
      if (connected) run();
      connected = true;
    });
    return () => source.close();
  }, [enabled]);
}
