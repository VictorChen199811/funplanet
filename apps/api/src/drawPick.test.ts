import { describe, expect, it } from 'vitest';
import { pick } from './services/draws.js';

const entrant = (userId: number, entries: number) => ({ userId, name: `選手${userId}`, memberNo: `FP${userId}`, teamName: null, entries });

describe('抽獎抽籤', () => {
  it('同一人在一次抽獎中最多中一次，人數不足時只抽出剩下的人', () => {
    const pool = [entrant(1, 3), entrant(2, 1), entrant(3, 2)];
    for (const perEntry of [true, false]) {
      const winners = pick(pool, 5, perEntry);
      expect(winners).toHaveLength(3);
      expect(new Set(winners.map((w) => w.userId)).size).toBe(3);
      expect(winners[0]).not.toHaveProperty('entries');
    }
  });

  it('開啟買命加權時中獎機會依報名筆數增加，關閉時每人機會相同', () => {
    // 1 號報名 9 次、2 號報名 1 次，各抽 4000 次看 1 號中獎的比例
    const pool = [entrant(1, 9), entrant(2, 1)];
    const rate = (perEntry: boolean) => {
      let hits = 0;
      for (let i = 0; i < 4000; i++) if (pick(pool, 1, perEntry)[0]!.userId === 1) hits++;
      return hits / 4000;
    };
    expect(rate(true)).toBeGreaterThan(0.85);
    expect(rate(true)).toBeLessThan(0.95);
    expect(rate(false)).toBeGreaterThan(0.45);
    expect(rate(false)).toBeLessThan(0.55);
  });
});
