import { betOdds, betPayout, podiumOdds, settleBets, settlePodium } from '@funplanet/shared';
import { describe, expect, it } from 'vitest';

describe('單場下注的賠率', () => {
  it('賠率是總下注除以該方下注，至少 2 倍', () => {
    expect(betOdds(300, 200)).toBe(2);
    expect(betOdds(300, 100)).toBe(3);
    expect([betOdds(300, 0), betOdds(300, 300), betOdds(0, 0)]).toEqual([2, 2, 2]);
    expect(betPayout(50, 300, 100)).toBe(150);
    expect(betPayout(50, 300, 200)).toBe(100);
  });

  it('猜中的人依賠率派彩，零頭捨去', () => {
    const bets = [{ entryId: 1, amount: 1 }, { entryId: 1, amount: 2 }, { entryId: 2, amount: 7 }];
    const done = settleBets(bets, 1);
    expect(done.map((d) => [d.status, d.payout])).toEqual([['won', 3], ['won', 6], ['lost', 0]]);
    expect(done.reduce((n, d) => n + d.payout, 0)).toBeLessThanOrEqual(10);
  });

  it('只有一方有人押時，猜中拿回兩倍，猜錯歸莊家', () => {
    const bets = [{ entryId: 1, amount: 5 }, { entryId: 1, amount: 8 }];
    expect(settleBets(bets, 1).map((d) => [d.status, d.payout])).toEqual([['won', 10], ['won', 16]]);
    expect(settleBets(bets, 2).map((d) => [d.status, d.payout])).toEqual([['lost', 0], ['lost', 0]]);
  });
});

describe('猜前三名的派彩', () => {
  const bets = (pools: Record<number, number>) => Object.entries(pools).map(([id, amount]) => ({ pickUserId: Number(id), amount }));

  it('拿回本金再分沒猜中的點數，不到 2 倍時補到 2 倍', () => {
    // 4 號的 60 點分三份，各 20；只有 3 號剛好 2 倍，其他人補到 2 倍
    const done = settlePodium([...bets({ 1: 10, 2: 40, 3: 20, 4: 60 }), { pickUserId: 1, amount: 30 }], new Set([1, 2, 3]));
    expect(done.map((d) => [d.status, d.payout])).toEqual([['won', 20], ['won', 80], ['won', 40], ['lost', 0], ['won', 60]]);
  });

  it('進前三名但沒人押的選手不佔份數，零頭捨去', () => {
    const done = settlePodium(bets({ 1: 3, 2: 4, 9: 10 }), new Set([1, 2, 3]));
    expect(done.map((d) => d.payout)).toEqual([8, 9, 0]);
  });

  it('全部猜中時拿回兩倍，全部沒猜中時歸莊家', () => {
    expect(settlePodium(bets({ 1: 3, 2: 4 }), new Set([1, 2])).map((d) => [d.status, d.payout])).toEqual([['won', 6], ['won', 8]]);
    expect(settlePodium(bets({ 1: 3, 2: 4 }), new Set([8, 9])).map((d) => [d.status, d.payout])).toEqual([['lost', 0], ['lost', 0]]);
  });

  it('賠率範圍涵蓋每一種前三名的實際派彩', () => {
    const pools = [10, 40, 20, 60, 0, 30];
    const range = podiumOdds(10, pools.slice(1))!;
    const seen: number[] = [];
    for (let a = 1; a < pools.length; a++)
      for (let b = a + 1; b < pools.length; b++) {
        const done = settlePodium(pools.map((amount, i) => ({ pickUserId: i, amount })).filter((p) => p.amount > 0), new Set([0, a, b]));
        seen.push(done[0]!.payout / 10);
      }
    expect(Math.min(...seen)).toBeCloseTo(range.min, 0);
    expect(Math.max(...seen)).toBeCloseTo(range.max, 0);
    expect(seen.every((n) => n <= range.max && n >= Math.floor(range.min))).toBe(true);
    expect(podiumOdds(0, [5])).toBeNull();
  });

  it('賠率範圍至少 2 倍', () => {
    expect(podiumOdds(10, [0, 0, 0])).toEqual({ min: 2, max: 2 });
    expect(podiumOdds(10, [])).toEqual({ min: 2, max: 2 });
    expect(podiumOdds(10, [40, 0, 0])).toEqual({ min: 2, max: 5 });
    expect(podiumOdds(40, [10, 0, 0])).toEqual({ min: 2, max: 2 });
    expect(podiumOdds(20, [10, 20, 0, 0])).toEqual({ min: 2, max: 2.5 });
  });
});
