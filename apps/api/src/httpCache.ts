/** Bounded, process-local cache. Concurrent readers share the same load. */
export function createReadCache<K, V>(ttlMs: number, capacity: number) {
  const entries = new Map<K, { expires: number; promise: Promise<V> }>();
  return {
    clear() { entries.clear(); },
    get(key: K, load: () => Promise<V>): Promise<V> {
      const existing = entries.get(key);
      if (existing && existing.expires > Date.now()) return existing.promise;
      entries.delete(key);
      if (entries.size >= capacity) entries.delete(entries.keys().next().value!);
      const entry = { expires: Infinity, promise: undefined as unknown as Promise<V> };
      entry.promise = Promise.resolve().then(load).then((value) => {
        entry.expires = Date.now() + ttlMs;
        return value;
      }, (error: unknown) => {
        if (entries.get(key) === entry) entries.delete(key);
        throw error;
      });
      entries.set(key, entry);
      return entry.promise;
    },
  };
}
