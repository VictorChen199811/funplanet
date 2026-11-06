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

/**
 * 讀取一個 API；path 為 null 時不發請求。
 * pollMs 有值時定期更新，分頁在背景時暫停。
 */
export function useResource<T>(path: string | null, options: { pollMs?: number } = {}): Resource<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<number | null>(null);
  const [loading, setLoading] = useState(path !== null);
  const current = useRef(path);
  current.current = path;

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!path) return;
      try {
        const result = await api<T>(path, { signal });
        if (current.current !== path) return;
        setData(result);
        setError(null);
        setStatus(200);
      } catch (err) {
        if ((err as Error).name === 'AbortError' || current.current !== path) return;
        setError(errorMessage(err));
        setStatus(err instanceof ApiError ? err.status : null);
      } finally {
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
    if (!path || !options.pollMs) return;
    const tick = () => {
      if (document.visibilityState === 'visible') void load();
    };
    const id = window.setInterval(tick, options.pollMs);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [path, options.pollMs, load]);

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
