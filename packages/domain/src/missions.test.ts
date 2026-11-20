import { describe, expect, it } from 'vitest';
import { cappedGrant, missionClaimKey, missionOpen, missionPeriodKey, normalizeMissionConfig, taipeiWeekStart } from './missions.js';

describe('台北週起算', () => {
  it('週一 00:00 起算，用台北時間判斷', () => {
    // 2026-11-09 是週一
    expect(taipeiWeekStart(new Date('2026-11-11T12:00:00+08:00')).toISOString()).toBe('2026-11-08T16:00:00.000Z');
    expect(taipeiWeekStart(new Date('2026-11-09T00:00:00+08:00')).toISOString()).toBe('2026-11-08T16:00:00.000Z');
    // 週日深夜仍屬上一週
    expect(taipeiWeekStart(new Date('2026-11-08T23:59:59+08:00')).toISOString()).toBe('2026-11-01T16:00:00.000Z');
    // UTC 週日、台北已是週一
    expect(taipeiWeekStart(new Date('2026-11-08T17:00:00Z')).toISOString()).toBe('2026-11-08T16:00:00.000Z');
  });
});

describe('每週上限', () => {
  it('不超過剩餘額度', () => {
    expect(cappedGrant(3, null, 100)).toBe(3);
    expect(cappedGrant(3, 10, 0)).toBe(3);
    expect(cappedGrant(3, 10, 8)).toBe(2);
    expect(cappedGrant(3, 10, 10)).toBe(0);
    expect(cappedGrant(3, 10, 12)).toBe(0);
  });
});

describe('任務期間', () => {
  const at = new Date('2026-11-07T10:00:00+08:00');
  it('停用或不在期間內不能領', () => {
    expect(missionOpen({ active: true, startsAt: null, endsAt: null }, at)).toBe(true);
    expect(missionOpen({ active: false, startsAt: null, endsAt: null }, at)).toBe(false);
    expect(missionOpen({ active: true, startsAt: new Date('2026-11-08T00:00:00+08:00'), endsAt: null }, at)).toBe(false);
    expect(missionOpen({ active: true, startsAt: null, endsAt: at }, at)).toBe(false);
  });
});

describe('任務設定', () => {
  it('只保留該類型的欄位，非正整數視為不限', () => {
    expect(normalizeMissionConfig('event_participation', { weeklyCap: 6, totalLimit: 3 })).toEqual({ weeklyCap: 6 });
    expect(normalizeMissionConfig('event_participation', { weeklyCap: 0 })).toEqual({ weeklyCap: null });
    expect(normalizeMissionConfig('qr_scan', { totalLimit: '20' })).toEqual({ totalLimit: 20, repeat: 'none' });
    expect(normalizeMissionConfig('qr_scan', null)).toEqual({ totalLimit: null, repeat: 'none' });
    expect(normalizeMissionConfig('qr_scan', { repeat: 'weekly' })).toEqual({ totalLimit: null, repeat: 'weekly' });
    expect(normalizeMissionConfig('qr_scan', { repeat: 'yearly' })).toEqual({ totalLimit: null, repeat: 'none' });
    expect(normalizeMissionConfig('qr_single_use', { totalLimit: 5 })).toEqual({});
    expect(normalizeMissionConfig('manual', { totalLimit: 5, repeat: 'daily' })).toEqual({});
  });
});

describe('重複任務的期別', () => {
  it('以台北時間換日、週一換週、1 日換月', () => {
    // 台北 11/20（五）23:30 和 11/21（六）00:30
    const friNight = new Date('2026-11-20T23:30:00+08:00');
    const satMorning = new Date('2026-11-21T00:30:00+08:00');
    expect(missionPeriodKey('daily', friNight)).toBe('d:2026-11-20');
    expect(missionPeriodKey('daily', satMorning)).toBe('d:2026-11-21');
    expect(missionPeriodKey('weekly', friNight)).toBe('w:2026-11-16');
    expect(missionPeriodKey('weekly', new Date('2026-11-23T00:00:00+08:00'))).toBe('w:2026-11-23');
    expect(missionPeriodKey('monthly', new Date('2026-11-30T23:59:00+08:00'))).toBe('m:2026-11');
    expect(missionPeriodKey('monthly', new Date('2026-12-01T00:00:00+08:00'))).toBe('m:2026-12');
    expect(missionPeriodKey('none', friNight)).toBeNull();
  });

  it('不重複的任務沿用原本的 refKey，重複任務多帶期別', () => {
    const at = new Date('2026-11-20T12:00:00+08:00');
    expect(missionClaimKey(3, 7, 'none', at)).toBe('mission:3:user:7');
    expect(missionClaimKey(3, 7, 'daily', at)).toBe('mission:3:user:7:d:2026-11-20');
  });
});
