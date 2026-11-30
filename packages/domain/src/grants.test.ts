import { describe, expect, it } from 'vitest';
import { pointGrantWindow, taipeiDayStart } from './grants.js';

const iso = (w: ReturnType<typeof pointGrantWindow>) => w && { from: w.from?.toISOString() ?? null, to: w.to?.toISOString() ?? null };

describe('普發期間', () => {
  const now = new Date('2026-11-30T10:00:00+08:00');

  it('全部會員不限期間', () => {
    expect(iso(pointGrantWindow('all', null, now))).toEqual({ from: null, to: null });
  });

  it('過去七天、本週（台北週一 00:00 起）', () => {
    expect(iso(pointGrantWindow('last_7_days', null, now))).toEqual({ from: '2026-11-23T02:00:00.000Z', to: now.toISOString() });
    expect(iso(pointGrantWindow('this_week', null, now))).toEqual({ from: '2026-11-29T16:00:00.000Z', to: now.toISOString() });
  });

  it('過去一個月是上個月同一時刻；上個月沒有那一天就取月底', () => {
    expect(pointGrantWindow('last_month', null, now)!.from!.toISOString()).toBe('2026-10-30T02:00:00.000Z');
    expect(pointGrantWindow('last_month', null, new Date('2026-03-31T09:00:00+08:00'))!.from!.toISOString()).toBe('2026-02-28T01:00:00.000Z');
    expect(pointGrantWindow('last_month', null, new Date('2026-01-15T09:00:00+08:00'))!.from!.toISOString()).toBe('2025-12-15T01:00:00.000Z');
  });

  it('特定日期是台北時間那一整天；日期不對時回傳 null', () => {
    expect(iso(pointGrantWindow('day', '2026-11-20', now))).toEqual({ from: '2026-11-19T16:00:00.000Z', to: '2026-11-20T16:00:00.000Z' });
    expect(pointGrantWindow('day', null, now)).toBeNull();
    expect(pointGrantWindow('day', '2026-02-30', now)).toBeNull();
    expect(taipeiDayStart('2026/11/20')).toBeNull();
  });
});
