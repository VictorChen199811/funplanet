import { describe, expect, it } from 'vitest';
import {
  bracketSize,
  expectedSingleEliminationPlayers,
  matchKey,
  seedOrder,
  singleEliminationDownstream,
  singleEliminationPlan,
  type PlannedMatch,
} from './bracket.js';
import { singleEliminationPlacements } from './placements.js';
import { seededRng } from './rng.js';

function play(matches: PlannedMatch[], pick: (m: PlannedMatch) => number | null) {
  const rounds = Math.max(...matches.map((m) => m.round));
  for (let round = 1; round <= rounds; round++) {
    for (const bracket of ['main', 'third'] as const) {
      const expected = expectedSingleEliminationPlayers(matches);
      for (const m of matches) {
        if (m.round !== round || m.bracket !== bracket) continue;
        const next = expected.get(matchKey(m));
        if (next) {
          m.player1 = next.player1;
          m.player2 = next.player2;
        }
        if (m.winner === null && m.player1 !== null && m.player2 !== null) m.winner = pick(m);
      }
    }
  }
}

describe('單淘汰', () => {
  it('種子排位讓前兩種子分在不同半區', () => {
    expect(seedOrder(4)).toEqual([1, 4, 2, 3]);
    expect(seedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
  });

  it('人數補到 2 的次方', () => {
    expect(bracketSize(5)).toBe(8);
    expect(bracketSize(8)).toBe(8);
    expect(bracketSize(23)).toBe(32);
  });

  it('輪空給前段種子並直接晉級', () => {
    const plan = singleEliminationPlan([1, 2, 3, 4, 5], { seeding: 'registration', thirdPlaceMatch: false });
    const first = plan.filter((m) => m.round === 1);
    expect(first).toHaveLength(4);
    const byes = first.filter((m) => m.isBye);
    expect(byes.map((m) => m.winner).sort()).toEqual([1, 2, 3]);
    expect(first.every((m) => m.player1 !== null)).toBe(true);
    const round2 = plan.filter((m) => m.round === 2);
    expect(round2.flatMap((m) => [m.player1, m.player2]).filter((p) => p !== null).sort()).toEqual([1, 2, 3]);
  });

  it('隨機配對使用傳入的亂數，結果可重現', () => {
    const a = singleEliminationPlan([1, 2, 3, 4, 5, 6, 7, 8], { seeding: 'random', thirdPlaceMatch: false, rng: seededRng(7) });
    const b = singleEliminationPlan([1, 2, 3, 4, 5, 6, 7, 8], { seeding: 'random', thirdPlaceMatch: false, rng: seededRng(7) });
    expect(a).toEqual(b);
  });

  it('準決賽敗者進季軍賽，名次分出 1 到 4', () => {
    const plan = singleEliminationPlan([1, 2, 3, 4, 5, 6, 7, 8], { seeding: 'registration', thirdPlaceMatch: true });
    play(plan, (m) => Math.min(m.player1!, m.player2!));
    const third = plan.find((m) => m.bracket === 'third')!;
    expect([third.player1, third.player2].sort()).toEqual([3, 4]);
    const ranks = singleEliminationPlacements([1, 2, 3, 4, 5, 6, 7, 8], plan);
    expect(ranks.get(1)).toBe(1);
    expect(ranks.get(2)).toBe(2);
    expect(ranks.get(3)).toBe(3);
    expect(ranks.get(4)).toBe(4);
    expect(ranks.get(8)).toBe(5);
  });

  it('沒有季軍賽時準決賽敗者並列第三', () => {
    const plan = singleEliminationPlan([1, 2, 3, 4], { seeding: 'registration', thirdPlaceMatch: false });
    play(plan, (m) => Math.min(m.player1!, m.player2!));
    const ranks = singleEliminationPlacements([1, 2, 3, 4], plan);
    expect(ranks.get(3)).toBe(3);
    expect(ranks.get(4)).toBe(3);
  });

  it('後續場次：準決賽同時影響決賽與季軍賽', () => {
    expect(singleEliminationDownstream({ bracket: 'main', round: 2, slot: 1 }, 3)).toEqual([
      { bracket: 'main', round: 3, slot: 0 },
      { bracket: 'third', round: 3, slot: 0 },
    ]);
    expect(singleEliminationDownstream({ bracket: 'main', round: 1, slot: 3 }, 3)).toEqual([
      { bracket: 'main', round: 2, slot: 1 },
    ]);
    expect(singleEliminationDownstream({ bracket: 'main', round: 3, slot: 0 }, 3)).toEqual([]);
  });

  it('少於 2 人無法開賽', () => {
    expect(() => singleEliminationPlan([1], { seeding: 'registration', thirdPlaceMatch: false })).toThrow();
  });
});
