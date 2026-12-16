import { betOdds, betPayout, podiumOdds, settleBets, settlePodium } from '@funplanet/shared';
import { describe, expect, it } from 'vitest';

describe('單場下注的獎池', () => {
  it('賠率是總下注除以該方下注', () => {
    expect(betOdds(300, 200)).toBe(1.5);
    expect(betOdds(300, 100)).toBe(3);
    expect(betOdds(300, 0)).toBeNull();
    expect(betPayout(50, 300, 100)).toBe(150);
  });

  it('猜中的人依比例分獎池，零頭捨去，不會多發', () => {
    const bets = [{ entryId: 1, amount: 1 }, { entryId: 1, amount: 2 }, { entryId: 2, amount: 7 }];
    const done = settleBets(bets, 1);
    expect(done.map((d) => [d.status, d.payout])).toEqual([['won', 3], ['won', 6], ['lost', 0]]);
    expect(done.reduce((n, d) => n + d.payout, 0)).toBeLessThanOrEqual(10);
  });

  it('只有一方有人押時全退，不論押的是勝方或敗方', () => {
    const bets = [{ entryId: 1, amount: 5 }, { entryId: 1, amount: 8 }];
    for (const winner of [1, 2]) expect(settleBets(bets, winner).map((d) => [d.status, d.payout])).toEqual([['refunded', 5], ['refunded', 8]]);
  });
});

describe('猜前三名的獎池', () => {
  const bets = (pools: Record<number, number>) => Object.entries(pools).map(([id, amount]) => ({ pickUserId: Number(id), amount }));

  it('拿回本金，沒猜中的點數由猜中的選手各分一份', () => {
    // 4 號的 60 點分三份，各 20
    const done = settlePodium([...bets({ 1: 10, 2: 40, 3: 20, 4: 60 }), { pickUserId: 1, amount: 30 }], new Set([1, 2, 3]));
    expect(done.map((d) => [d.status, d.payout])).toEqual([['won', 15], ['won', 60], ['won', 40], ['lost', 0], ['won', 45]]);
  });

  it('進前三名但沒人押的選手不佔份數，零頭捨去不會多發', () => {
    const done = settlePodium(bets({ 1: 3, 2: 4, 9: 10 }), new Set([1, 2, 3]));
    expect(done.map((d) => d.payout)).toEqual([8, 9, 0]);
    const odd = settlePodium(bets({ 1: 3, 2: 7, 9: 5 }), new Set([1, 2]));
    expect(odd.reduce((n, d) => n + d.payout, 0)).toBeLessThanOrEqual(15);
  });

  it('全部猜中或全部沒猜中時全退', () => {
    for (const placed of [[1, 2], [8, 9]]) expect(settlePodium(bets({ 1: 3, 2: 4 }), new Set(placed)).map((d) => [d.status, d.payout])).toEqual([['refunded', 3], ['refunded', 4]]);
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
});
