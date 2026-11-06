import { describe, expect, it } from 'vitest';
import { roundRobinPlan } from './roundRobin.js';
import { computeStandings, type PlayedMatch } from './standings.js';
import { SWISS_BYE_SCORE, swissFirstRound, swissNextRound } from './swiss.js';

const win = (a: number, b: number, s1 = 4, s2 = 1): PlayedMatch => ({ player1: a, player2: b, winner: a, score1: s1, score2: s2, isBye: false });
const bye = (a: number): PlayedMatch => ({ player1: a, player2: null, winner: a, score1: SWISS_BYE_SCORE, score2: 0, isBye: true });

describe('瑞士制', () => {
  it('第一輪依報名順序兩兩配對，奇數時最後一位輪空', () => {
    expect(swissFirstRound([1, 2, 3, 4, 5], 'registration')).toEqual([
      { player1: 1, player2: 2 },
      { player1: 3, player2: 4 },
      { player1: 5, player2: null },
    ]);
  });

  it('輪空記 1 勝與 2 得分', () => {
    const rows = computeStandings([1, 2, 3], [win(1, 2), bye(3)], { useBuchholz: true });
    const third = rows.find((r) => r.entryId === 3)!;
    expect(third.wins).toBe(1);
    expect(third.pointsFor).toBe(2);
    expect(third.byes).toBe(1);
  });

  it('下一輪避免重複對戰', () => {
    const ids = [1, 2, 3, 4];
    const standings = computeStandings(ids, [win(1, 2), win(3, 4)], { useBuchholz: true });
    const pairs = swissNextRound(standings);
    for (const p of pairs) {
      const key = [p.player1, p.player2].sort().join('-');
      expect(['1-2', '3-4']).not.toContain(key);
    }
  });

  it('奇數人數時，輪空不給已輪空過的選手', () => {
    const ids = [1, 2, 3, 4, 5];
    const standings = computeStandings(ids, [win(1, 2), win(3, 4), bye(5)], { useBuchholz: true });
    const pairs = swissNextRound(standings);
    const byePair = pairs.find((p) => p.player2 === null)!;
    expect(byePair.player1).not.toBe(5);
    expect(pairs.flatMap((p) => [p.player1, p.player2]).filter((x) => x !== null).sort()).toEqual(ids);
  });

  it('同勝場時以對手勝場總和排序，優先於報名順序', () => {
    const matches = [win(1, 2), win(3, 4), win(1, 3), win(4, 2)];
    const order = [1, 2, 4, 3];
    const withBuchholz = computeStandings(order, matches, { useBuchholz: true });
    expect(withBuchholz.map((r) => r.entryId)).toEqual([1, 3, 4, 2]);
    const withoutBuchholz = computeStandings(order, matches, { useBuchholz: false });
    expect(withoutBuchholz.map((r) => r.entryId)).toEqual([1, 4, 3, 2]);
  });
});

describe('循環賽', () => {
  it('六人循環每人打五場、不重複', () => {
    const plan = roundRobinPlan([1, 2, 3, 4, 5, 6]);
    expect(plan).toHaveLength(15);
    const keys = new Set(plan.map((p) => [p.player1, p.player2].sort().join('-')));
    expect(keys.size).toBe(15);
    for (const id of [1, 2, 3, 4, 5, 6]) {
      expect(plan.filter((p) => p.player1 === id || p.player2 === id)).toHaveLength(5);
    }
  });

  it('奇數人數時每輪有一人休息', () => {
    const plan = roundRobinPlan([1, 2, 3, 4, 5]);
    expect(plan).toHaveLength(10);
    expect(new Set(plan.map((p) => p.round)).size).toBe(5);
  });
});
