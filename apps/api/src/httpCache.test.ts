import { afterEach, expect, it, vi } from 'vitest';
import { createReadCache } from './httpCache.js';

afterEach(() => vi.useRealTimers());

it('coalesces 128 simultaneous viewers and expires completed results', async () => {
  vi.useFakeTimers();
  const cache = createReadCache<number, number>(1000, 64);
  const load = vi.fn(async () => 42);
  expect(await Promise.all(Array.from({ length: 128 }, () => cache.get(1, load)))).toEqual(Array(128).fill(42));
  expect(load).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1001);
  await cache.get(1, load);
  expect(load).toHaveBeenCalledTimes(2);
});

it('does not retain failed loads', async () => {
  const cache = createReadCache<number, number>(1000, 64);
  await expect(cache.get(1, async () => { throw new Error('offline'); })).rejects.toThrow('offline');
  expect(await cache.get(1, async () => 2)).toBe(2);
});

it('clearing during a load cannot restore stale data', async () => {
  const cache = createReadCache<number, number>(1000, 64);
  let resolve!: (value: number) => void;
  const old = cache.get(1, () => new Promise<number>((done) => { resolve = done; }));
  await Promise.resolve();
  cache.clear();
  expect(await cache.get(1, async () => 2)).toBe(2);
  resolve(1);
  await old;
  expect(await cache.get(1, async () => 3)).toBe(2);
});

it('evicts old keys at capacity', async () => {
  const cache = createReadCache<number, number>(1000, 2);
  await cache.get(1, async () => 1);
  await cache.get(2, async () => 2);
  await cache.get(3, async () => 3);
  expect(await cache.get(1, async () => 4)).toBe(4);
});
