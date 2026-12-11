import type { DisplaySnapshot } from '@funplanet/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, errorMessage } from '../lib/api';

/** 推播斷掉時的保底：每分鐘也會重抓一次 */
const FALLBACK_MS = 60_000;

export interface DisplayFeed {
  data: DisplaySnapshot | undefined;
  /** 網址失效（重新產生、刪除或功能關閉） */
  expired: boolean;
  /** 連不上伺服器；畫面保留上一份資料 */
  offline: boolean;
  error: string | null;
}

/**
 * 投屏的資料：先抓一次 snapshot，再開推播連線，伺服器說有變動就重抓。
 * 重抓中又收到變動時，抓完再補抓一次，確保畫面停在最新狀態。
 */
export function useDisplayFeed(token: string): DisplayFeed {
  const [data, setData] = useState<DisplaySnapshot>();
  const [expired, setExpired] = useState(false);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);
  const again = useRef(false);

  const load = useCallback(async () => {
    if (running.current) {
      again.current = true;
      return;
    }
    running.current = true;
    try {
      do {
        again.current = false;
        try {
          setData(await api<DisplaySnapshot>(`/display/${encodeURIComponent(token)}`));
          setExpired(false);
          setOffline(false);
          setError(null);
        } catch (err) {
          if (err instanceof ApiError && err.status === 404) setExpired(true);
          else setOffline(true);
          setError(errorMessage(err));
        }
      } while (again.current);
    } finally {
      running.current = false;
    }
  }, [token]);

  useEffect(() => {
    void load();
    const source = new EventSource(`/api/display/${encodeURIComponent(token)}/stream`);
    source.addEventListener('changed', () => void load());
    // 重新連上時資料可能已經變了
    source.addEventListener('hello', () => void load());
    source.onerror = () => setOffline(true);
    const timer = window.setInterval(() => void load(), FALLBACK_MS);
    return () => {
      source.close();
      window.clearInterval(timer);
    };
  }, [token, load]);

  return { data, expired, offline, error };
}
