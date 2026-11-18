import { heatLayout } from '@funplanet/shared';
import { describe, expect, it } from 'vitest';
import { heatPlan, heatPlacements, type HeatSeat } from './heats.js';
import { finalPlacements } from './placements.js';
import { seededRng } from './rng.js';

const ids = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const label = (s: HeatSeat) => ('entryId' in s ? `#${s.entryId}` : `${s.round}-${s.slot}-${s.place}`);

describe('heatLayout', () => {
  it('20 人、每組 5 人、前 2 名晉級：4 組 → 2 組 → 決賽 4 人', () => {
    expect(heatLayout(20, 5, 2)).toEqual([
      { groupSizes: [5, 5, 5, 5], advances: [2, 2, 2, 2] },
      { groupSizes: [4, 4], advances: [2, 2] },
      { groupSizes: [4], advances: [0] },
    ]);
  });

  it('不整除時平均分組', () => {
    expect(heatLayout(13, 5, 2)).toEqual([
      { groupSizes: [5, 4, 4], advances: [2, 2, 2] },
      { groupSizes: [3, 3], advances: [2, 2] },
      { groupSizes: [4], advances: [0] },
    ]);
  });

  it('人數不超過一組時直接決賽', () => {
    expect(heatLayout(4, 5, 2)).toEqual([{ groupSizes: [4], advances: [0] }]);
  });

  it('晉級人數不少於組內人數時，每組仍至少淘汰 1 人', () => {
    const layout = heatLayout(5, 4, 3);
    expect(layout[0]).toEqual({ groupSizes: [3, 2], advances: [2, 1] });
    expect(layout.at(-1)).toEqual({ groupSizes: [3], advances: [0] });
  });
});

describe('heatPlan', () => {
  it('第 1 輪依序發牌；晉級者蛇形分到下一輪，同組前兩名不會再同組', () => {
    const plan = heatPlan(ids(20), { size: 5, advance: 2, seeding: 'registration' });
    const round1 = plan.filter((h) => h.round === 1);
    expect(round1.map((h) => h.seats.map(label))).toEqual([
      ['#1', '#5', '#9', '#13', '#17'],
      ['#2', '#6', '#10', '#14', '#18'],
      ['#3', '#7', '#11', '#15', '#19'],
      ['#4', '#8', '#12', '#16', '#20'],
    ]);
    const round2 = plan.filter((h) => h.round === 2);
    expect(round2.map((h) => h.seats.map(label))).toEqual([
      ['1-0-1', '1-2-1', '1-3-2', '1-1-2'],
      ['1-1-1', '1-3-1', '1-2-2', '1-0-2'],
    ]);
    const final = plan.filter((h) => h.final);
    expect(final).toHaveLength(1);
    expect(final[0]).toMatchObject({ round: 3, advance: 0 });
    expect(final[0]!.seats).toHaveLength(4);
  });

  it('隨機分組只打亂第 1 輪，人數不變', () => {
    const plan = heatPlan(ids(13), { size: 5, advance: 2, seeding: 'random' }, seededRng(7));
    const first = plan.filter((h) => h.round === 1).flatMap((h) => h.seats.map(label));
    expect(first).toHaveLength(13);
    expect(new Set(first).size).toBe(13);
  });

  it('少於 2 人不能產生賽程', () => {
    expect(() => heatPlan([1], { size: 4, advance: 2, seeding: 'registration' })).toThrow();
  });
});

describe('heatPlacements', () => {
  it('決賽依名次；之前止步的依輪次與組內名次，同名次並列', () => {
    const results = [
      { round: 1, final: false, advance: 1, order: [1, 2, 3] },
      { round: 1, final: false, advance: 1, order: [4, 5, 6] },
      { round: 2, final: true, advance: 0, order: [4, 1] },
    ];
    expect(Object.fromEntries(heatPlacements(results))).toEqual({ 4: 1, 1: 2, 2: 3, 5: 3, 3: 5, 6: 5 });
  });

  it('取前 N 名時超過的不給名次', () => {
    const ranks = finalPlacements({
      format: 'heats',
      options: { thirdPlaceMatch: false, placings: 2, classifyTo: null },
      participants: ids(6),
      main: [],
      playoff: [],
      heats: [
        { round: 1, final: false, advance: 1, order: [1, 2, 3] },
        { round: 1, final: false, advance: 1, order: [4, 5, 6] },
        { round: 2, final: true, advance: 0, order: [4, 1] },
      ],
    });
    expect(Object.fromEntries(ranks)).toEqual({ 4: 1, 1: 2 });
  });
});
