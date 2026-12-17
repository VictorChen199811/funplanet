import { betPayout, matchOdds, podiumOdds, settlePodium } from '@funplanet/shared';
import { describe, expect, it } from 'vitest';

describe('單場下注的賠率', () => {
  const none = { won: 0, played: 0, podiums: 0 };
  const record = (won: number, played: number, podiums = 0) => ({ won, played, podiums });

  it('勝率相同就是 2 倍，包括雙方都沒有戰績', () => {
    expect(matchOdds(none, none)).toBe(200);
    expect(matchOdds(record(12, 20), record(12, 20))).toBe(200);
  });

  it('勝率高的賠率低，依兩人勝率換算', () => {
    // (30+5)/(40+10) = 70%，對上沒有戰績的 50%：1 ÷ 0.7 與 1 ÷ 0.3
    expect(matchOdds(record(30, 40), none)).toBe(142);
    expect(matchOdds(none, record(30, 40))).toBe(333);
  });

  it('只打過一場就贏的人，賠率不會大幅偏離', () => {
    expect(matchOdds(record(1, 1), none)).toBe(183);
  });

  it('每次前三名多算 1 勝，賠率變低、對手變高', () => {
    // 10 勝 10 敗加 5 次前三名：20 比 15
    expect(matchOdds(record(10, 20, 5), none)).toBe(175);
    expect(matchOdds(none, record(10, 20, 5))).toBe(233);
    expect(matchOdds(record(10, 20, 5), record(10, 20, 5))).toBe(200);
  });

  it('限制在 1.1 到 10 倍', () => {
    expect(matchOdds(record(100, 100), record(0, 100))).toBe(110);
    expect(matchOdds(record(0, 100), record(100, 100))).toBe(1000);
  });

  it('不到上下限時，兩邊都押不會穩賺', () => {
    for (const [a, b] of [[record(30, 40), none], [record(9, 20), record(14, 17)], [record(3, 9, 2), record(2, 8)]] as const)
      expect(100 / matchOdds(a, b) + 100 / matchOdds(b, a)).toBeGreaterThanOrEqual(1);
  });

  it('派彩含本金，零頭捨去', () => {
    expect(betPayout(50, 142)).toBe(71);
    expect(betPayout(1, 199)).toBe(1);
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
