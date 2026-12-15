import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, errorMessage } from './api';

export interface Resource<T> {
  data: T | undefined;
  error: string | null;
  status: number | null;
  loading: boolean;
  reload: () => Promise<void>;
  setData: (value: T) => void;
}

/** 固定間隔，或依目前資料決定要不要輪詢（回傳 undefined 表示不輪詢） */
export type PollMs<T> = number | ((data: T | undefined) => number | undefined);

/**
 * 讀取一個 API；path 為 null 時不發請求。
 * pollMs 有值時定期更新，分頁在背景時暫停。
 */
export function useResource<T>(path: string | null, options: { pollMs?: PollMs<T> } = {}): Resource<T> {
  const [data, setState] = useState<T>();
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<number | null>(null);
  const [loading, setLoading] = useState(path !== null);
  const current = useRef(path);
  const pending = useRef<{ path: string; signal?: AbortSignal } | null>(null);
  const latest = useRef(0);
  current.current = path;
  const pollMs = typeof options.pollMs === 'function' ? options.pollMs(data) : options.pollMs;

  /** 操作的回應直接寫回畫面；還在路上的請求是更早送出的，回來時不能蓋掉這份較新的資料 */
  const setData = useCallback((value: T) => {
    latest.current++;
    setState(value);
  }, []);

  /** poll 為 true 時，若同路徑請求還在跑就略過；reload 一律重抓，只採用最新一次的結果 */
  const load = useCallback(
    async (signal?: AbortSignal, poll = false) => {
      if (!path) return;
      if (poll && pending.current?.path === path && !pending.current.signal?.aborted) return;
      const request = { path, signal };
      pending.current = request;
      const seq = ++latest.current;
      try {
        const result = await api<T>(path, { signal });
        if (current.current !== path || seq !== latest.current) return;
        setState(result);
        setError(null);
        setStatus(200);
      } catch (err) {
        if ((err as Error).name === 'AbortError' || current.current !== path || seq !== latest.current) return;
        setError(errorMessage(err));
        setStatus(err instanceof ApiError ? err.status : null);
      } finally {
        if (pending.current === request) pending.current = null;
        if (current.current === path) setLoading(false);
      }
    },
    [path],
  );

  useEffect(() => {
    if (!path) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [path, load]);

  useEffect(() => {
    if (!path || !pollMs) return;
    const tick = () => {
      if (document.visibilityState === 'visible') void load(undefined, true);
    };
    const id = window.setInterval(tick, pollMs);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [path, pollMs, load]);

  const reload = useCallback(() => load(), [load]);
  return { data, error, status, loading, reload, setData };
}

/** 包一個非同步操作：處理送出中與錯誤訊息 */
export function useAction<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    async (...args: A): Promise<R | undefined> => {
      setPending(true);
      setError(null);
      try {
        return await fn(...args);
      } catch (err) {
        setError(errorMessage(err));
        return undefined;
      } finally {
        setPending(false);
      }
    },
    [fn],
  );
  return { run, pending, error, setError };
}

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return reduced;
}
