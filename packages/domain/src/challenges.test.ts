import { describe, expect, it } from 'vitest';
import { rankChallengers, reachedMilestones } from './challenges.js';

const miles = [
  { id: 1, wins: 1 },
  { id: 2, wins: 3 },
  { id: 3, wins: 10 },
];

describe('館主挑戰里程碑', () => {
  it('剛好達到門檻就發', () => {
    expect(reachedMilestones(3, miles, [1]).map((m) => m.id)).toEqual([2]);
  });

  it('還沒達到門檻不發', () => {
    expect(reachedMilestones(2, miles, [1])).toEqual([]);
  });

  it('一次跨過好幾個門檻時全部補發，由低到高', () => {
    expect(reachedMilestones(10, [...miles].reverse(), []).map((m) => m.id)).toEqual([1, 2, 3]);
  });

  it('已領過的不重發', () => {
    expect(reachedMilestones(12, miles, [1, 2, 3])).toEqual([]);
  });

  it('停用的里程碑不發', () => {
    expect(reachedMilestones(5, [{ id: 1, wins: 1, disabled: true }, { id: 2, wins: 3 }], []).map((m) => m.id)).toEqual([2]);
  });
});

describe('挑戰榜排序', () => {
  it('勝場多的在前，同勝場挑戰次數少的在前，完全相同並列', () => {
    const ranked = rankChallengers([
      { userId: 1, wins: 7, tries: 12 },
      { userId: 2, wins: 23, tries: 31 },
      { userId: 3, wins: 7, tries: 9 },
      { userId: 4, wins: 7, tries: 9 },
      { userId: 5, wins: 0, tries: 2 },
    ]);
    expect(ranked.map((r) => [r.userId, r.rank])).toEqual([
      [2, 1],
      [3, 2],
      [4, 2],
      [1, 4],
      [5, 5],
    ]);
  });
});
