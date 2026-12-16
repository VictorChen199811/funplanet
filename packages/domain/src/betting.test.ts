import { betOdds, betPayout, settleBets } from '@funplanet/shared';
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
