import { describe, expect, it } from 'vitest';
import { shiftStampMonth, stampActiveWindow, stampClaimDeadline, stampDate, stampDayStart, stampMonth, stampMonthWindow, stampStarted, tiersForMonth } from './stampCard.js';

describe('簽到表的日期', () => {
  it('以台北時間決定是哪一天、哪一個月', () => {
    // 台北 12/1 00:30 是 UTC 11/30 16:30
    const at = new Date('2026-11-30T16:30:00Z');
    expect(stampDate(at)).toBe('2026-12-01');
    expect(stampMonth(at)).toBe('2026-12');
    expect(stampDate(new Date('2026-11-30T15:59:59Z'))).toBe('2026-11-30');
  });

  it('月份範圍從台北 1 日 00:00 到次月 1 日 00:00，跨年也正確', () => {
    expect(stampMonthWindow('2026-12')).toEqual({ from: new Date('2026-11-30T16:00:00Z'), to: new Date('2026-12-31T16:00:00Z') });
    expect(stampMonthWindow('2026-13')).toBeNull();
    expect(stampMonthWindow('2026-1')).toBeNull();
    expect(shiftStampMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftStampMonth('2026-01', -1)).toBe('2025-12');
  });
});

describe('領獎期限', () => {
  it('本月領到月底，上個月在次月前 7 天還能補領，更早的不行', () => {
    const now = new Date('2026-12-05T04:00:00Z');
    expect(stampClaimDeadline('2026-12', now, 7)).toEqual(new Date('2027-01-07T16:00:00Z'));
    expect(stampClaimDeadline('2026-11', now, 7)).toEqual(new Date('2026-12-07T16:00:00Z'));
    expect(stampClaimDeadline('2026-10', now, 7)).toBeNull();
    expect(stampClaimDeadline('2027-01', now, 7)).toBeNull();
    // 台北 12/8 00:00 起就不能補領 11 月
    expect(stampClaimDeadline('2026-11', new Date('2026-12-07T16:00:00Z'), 7)).toBeNull();
  });
});

describe('適用的門檻', () => {
  it('只列啟用中、月底前就設定好的門檻，依天數排序', () => {
    const tiers = [
      { id: 1, days: 4, createdAt: new Date('2026-10-01T00:00:00Z') },
      { id: 2, days: 2, createdAt: new Date('2026-10-01T00:00:00Z') },
      { id: 3, days: 6, disabled: true, createdAt: new Date('2026-10-01T00:00:00Z') },
      { id: 4, days: 8, createdAt: new Date('2026-12-02T00:00:00Z') },
    ];
    expect(tiersForMonth(tiers, '2026-11').map((t) => t.id)).toEqual([2, 1]);
    expect(tiersForMonth(tiers, '2026-12').map((t) => t.id)).toEqual([2, 1, 4]);
  });
});

describe('簽到表的開始日期', () => {
  const dec = stampMonthWindow('2026-12')!;
  const jan = stampMonthWindow('2027-01')!;

  it('開始日期當天 00:00（台北）起算，不是真的日期就回傳 null', () => {
    expect(stampDayStart('2027-01-01')).toEqual(new Date('2026-12-31T16:00:00Z'));
    expect(stampDayStart('2027-02-30')).toBeNull();
    expect(stampDayStart('2027-1-1')).toBeNull();
  });

  it('整個月在開始日期之前就不算，落在月中從那天算起，之後的月份不受影響', () => {
    expect(stampActiveWindow(dec, '2027-01-01')).toBeNull();
    expect(stampActiveWindow(jan, '2027-01-01')).toEqual(jan);
    expect(stampActiveWindow(dec, '2026-12-15')).toEqual({ from: new Date('2026-12-14T16:00:00Z'), to: dec.to });
    expect(stampActiveWindow(dec, null)).toEqual(dec);
  });

  it('開始日期當天（台北）就算已經開始', () => {
    expect(stampStarted(new Date('2026-12-31T15:59:59Z'), '2027-01-01')).toBe(false);
    expect(stampStarted(new Date('2026-12-31T16:00:00Z'), '2027-01-01')).toBe(true);
    expect(stampStarted(new Date('2026-12-11T00:00:00Z'), null)).toBe(true);
  });
});
