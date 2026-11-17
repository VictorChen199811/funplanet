import { expect, it } from 'vitest';
import type { EventResult } from '@funplanet/domain';
import { displayPlayerTotals } from './services/rankZero.js';

it('排除展示選手後重新計算並列名次，取消展示則恢復原排名', () => {
  const results: EventResult[] = [10, 10, 5].map((points, i) => ({
    userId: i + 1, eventId: null, eventName: '調整', date: '2026-11-14',
    venueId: 'home', participants: 0, teamId: null, rank: 0, points, kind: 'adjustment',
  }));
  const ranks = (id: number | null) => displayPlayerTotals(results, id).map(({ userId, rank, points }) => ({ userId, rank, points }));
  expect(ranks(1)).toEqual([
    { userId: 1, rank: 0, points: 10 },
    { userId: 2, rank: 1, points: 10 },
    { userId: 3, rank: 2, points: 5 },
  ]);
  expect(ranks(3)).toEqual([
    { userId: 3, rank: 0, points: 5 },
    { userId: 1, rank: 1, points: 10 },
    { userId: 2, rank: 1, points: 10 },
  ]);
  expect(ranks(null)).toEqual([
    { userId: 1, rank: 1, points: 10 },
    { userId: 2, rank: 1, points: 10 },
    { userId: 3, rank: 3, points: 5 },
  ]);
});
