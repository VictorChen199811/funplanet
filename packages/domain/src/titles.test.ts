import { describe, expect, it } from 'vitest';
import { endedPastMidnight, evaluateTitles, isSeasonTitleId, MIN_VALID_PARTICIPANTS, seasonTitles, taipeiMonth, type TitleDef, type TitleEventRecord, type TitleStats } from './titles.js';

const day = (n: number) => new Date(Date.UTC(2026, 0, 1) + n * 86400000).toISOString();

const played = (n: number, values: Partial<TitleEventRecord> = {}): TitleEventRecord => ({
  eventId: n,
  date: day(n),
  participants: 16,
  endedAt: null,
  rank: null,
  finishes: {},
  ...values,
});

const stats = (values: Partial<TitleStats>): TitleStats => ({ captain: false, events: [], teamPoints: [], ...values });

const def = (rule: TitleDef['rule']): TitleDef => ({ id: 't', name: '測試', category: 'attendance', tier: 1, description: '', rule });

const only = (rule: TitleDef['rule'], s: TitleStats) => evaluateTitles(s, [def(rule)])[0]!;

describe('稱號', () => {
  it('累積場次，解鎖日是達標的那一場', () => {
    const s = stats({ events: [played(3), played(1), played(2)] });
    expect(only({ kind: 'eventsPlayed', count: 2 }, s)).toMatchObject({ current: 2, target: 2, unlocked: true, unlockedAt: day(2) });
    expect(only({ kind: 'eventsPlayed', count: 5 }, s)).toMatchObject({ current: 3, unlocked: false, unlockedAt: null });
  });

  it(`實際參賽未滿 ${MIN_VALID_PARTICIPANTS} 人的賽事不算`, () => {
    const s = stats({ events: [played(1, { participants: MIN_VALID_PARTICIPANTS - 1, rank: 1 }), played(2, { participants: MIN_VALID_PARTICIPANTS, rank: 1 })] });
    expect(only({ kind: 'placed', rank: 1, count: 1 }, s).unlockedAt).toBe(day(2));
    expect(only({ kind: 'placed', rank: 1, count: 2 }, s)).toMatchObject({ current: 1, unlocked: false });
  });

  it('前三名與指定名次分開計算', () => {
    const s = stats({ events: [played(1, { rank: 1 }), played(2, { rank: 3 }), played(3, { rank: 4 }), played(4, { rank: 2 })] });
    expect(only({ kind: 'podiums', count: 3 }, s)).toMatchObject({ unlocked: true, unlockedAt: day(4) });
    expect(only({ kind: 'placed', rank: 3, count: 1 }, s).unlockedAt).toBe(day(2));
  });

  it('得分方式依每場的次數累加', () => {
    const s = stats({ events: [played(1, { finishes: { xtreme: 4, burst: 1 } }), played(2, { finishes: { xtreme: 6 } })] });
    expect(only({ kind: 'finishes', finish: 'xtreme', count: 10 }, s)).toMatchObject({ current: 10, unlockedAt: day(2) });
    expect(only({ kind: 'finishes', finish: 'burst', count: 3 }, s)).toMatchObject({ current: 1, unlocked: false });
  });

  it('同月場次以台北時間切月，取最多的月份', () => {
    const lastNight = '2026-01-31T15:30:00.000Z';
    expect(taipeiMonth(lastNight)).toBe('2026-01');
    expect(taipeiMonth('2026-01-31T16:30:00.000Z')).toBe('2026-02');
    const s = stats({
      events: [
        played(1, { date: '2026-01-05T10:00:00.000Z' }),
        played(2, { date: lastNight }),
        played(3, { date: '2026-02-01T10:00:00.000Z' }),
      ],
    });
    expect(only({ kind: 'eventsInMonth', count: 2 }, s)).toMatchObject({ current: 2, unlockedAt: lastNight });
    expect(only({ kind: 'eventsInMonth', count: 3 }, s)).toMatchObject({ current: 2, unlocked: false });
  });

  it('戰隊積分要替同一隊累積，被扣分後已解鎖的不收回', () => {
    const s = stats({
      teamPoints: [
        { teamId: 1, date: day(1), points: 3 },
        { teamId: 2, date: day(2), points: 3 },
        { teamId: 1, date: day(3), points: 2 },
        { teamId: 1, date: day(4), points: -4 },
      ],
    });
    expect(only({ kind: 'teamPoints', count: 5 }, s)).toMatchObject({ current: 5, unlocked: true, unlockedAt: day(3) });
    expect(only({ kind: 'teamPoints', count: 6 }, s)).toMatchObject({ current: 5, unlocked: false });
  });

  it('戰隊積分不受賽事人數限制', () => {
    const s = stats({ events: [played(1, { participants: 3 })], teamPoints: [{ teamId: 1, date: day(1), points: 5 }] });
    expect(only({ kind: 'teamPoints', count: 5 }, s).unlocked).toBe(true);
    expect(only({ kind: 'eventsPlayed', count: 1 }, s).unlocked).toBe(false);
  });

  it('隊長稱號只看現況，沒有解鎖日', () => {
    expect(only({ kind: 'captain' }, stats({ captain: true }))).toEqual({ id: 't', current: 1, target: 1, unlocked: true, unlockedAt: null });
    expect(only({ kind: 'captain' }, stats({})).unlocked).toBe(false);
  });

  it('同一場用上四種得分方式才算一場全能', () => {
    const all = { spin: 1, over: 2, burst: 1, xtreme: 3 };
    const s = stats({
      events: [
        played(1, { finishes: { spin: 2, over: 1, burst: 1 } }),
        played(2, { finishes: all }),
        played(3, { finishes: all, participants: MIN_VALID_PARTICIPANTS - 1 }),
        played(4, { finishes: all }),
      ],
    });
    expect(only({ kind: 'allFinishes', count: 1 }, s)).toMatchObject({ current: 1, unlockedAt: day(2) });
    expect(only({ kind: 'allFinishes', count: 2 }, s)).toMatchObject({ current: 2, unlockedAt: day(4) });
    expect(only({ kind: 'allFinishes', count: 3 }, s)).toMatchObject({ current: 2, unlocked: false });
  });

  it('連續月份以台北時間切月，中間空一個月就重算', () => {
    const at = (iso: string, values: Partial<TitleEventRecord> = {}) => played(0, { date: iso, ...values });
    const s = stats({
      events: [
        at('2026-01-10T10:00:00.000Z'),
        at('2026-02-28T16:30:00.000Z'), // 台北已是 3 月 1 日
        at('2026-03-15T10:00:00.000Z'),
        at('2026-05-02T10:00:00.000Z'),
        at('2026-06-02T10:00:00.000Z'),
      ],
    });
    // 1 月、3 月中間缺 2 月：最長連續是 3、(空)、5、6 → 2
    expect(only({ kind: 'monthStreak', count: 2 }, s)).toMatchObject({ current: 2, unlockedAt: '2026-06-02T10:00:00.000Z' });
    expect(only({ kind: 'monthStreak', count: 3 }, s)).toMatchObject({ current: 2, unlocked: false });

    const yearEnd = stats({ events: [at('2025-11-03T10:00:00.000Z'), at('2025-12-20T10:00:00.000Z'), at('2026-01-04T10:00:00.000Z'), at('2026-01-20T10:00:00.000Z')] });
    expect(only({ kind: 'monthStreak', count: 3 }, yearEnd)).toMatchObject({ current: 3, unlockedAt: '2026-01-04T10:00:00.000Z' });
  });

  it('連續月份只算有效賽事', () => {
    const s = stats({
      events: [
        played(0, { date: '2026-01-10T10:00:00.000Z' }),
        played(0, { date: '2026-02-10T10:00:00.000Z', participants: MIN_VALID_PARTICIPANTS - 1 }),
        played(0, { date: '2026-03-10T10:00:00.000Z' }),
      ],
    });
    expect(only({ kind: 'monthStreak', count: 2 }, s)).toMatchObject({ current: 1, unlocked: false });
  });

  it('連續登台被沒進前三的有效賽事打斷，人數不足的賽事不影響', () => {
    const s = stats({
      events: [
        played(1, { rank: 2 }),
        played(2, { rank: 5 }),
        played(3, { rank: 1 }),
        played(4, { rank: 9, participants: MIN_VALID_PARTICIPANTS - 1 }),
        played(5, { rank: 3 }),
        played(6, { rank: null }),
        played(7, { rank: 1 }),
      ],
    });
    expect(only({ kind: 'podiumStreak', count: 2 }, s)).toMatchObject({ current: 2, unlocked: true, unlockedAt: day(5) });
    expect(only({ kind: 'podiumStreak', count: 3 }, s)).toMatchObject({ current: 2, unlocked: false });
  });

  it('夜場以台北時間跨過午夜才算，23:59 結束不算', () => {
    const start = '2026-01-10T11:00:00.000Z'; // 台北 19:00
    expect(endedPastMidnight({ date: start, endedAt: '2026-01-10T15:59:59.000Z' })).toBe(false); // 23:59:59
    expect(endedPastMidnight({ date: start, endedAt: '2026-01-10T16:00:00.000Z' })).toBe(true); // 隔天 00:00
    expect(endedPastMidnight({ date: start, endedAt: null })).toBe(false);
  });

  it('夜場只算有效賽事，冠軍版只算夜場冠軍', () => {
    const late = (n: number, values: Partial<TitleEventRecord> = {}) => played(n, { date: `2026-01-${10 + n}T12:00:00.000Z`, endedAt: `2026-01-${10 + n}T16:30:00.000Z`, ...values });
    const s = stats({
      events: [
        late(1, { rank: 1 }),
        late(2, { rank: 1, participants: MIN_VALID_PARTICIPANTS - 1 }),
        late(3, { rank: 2 }),
        played(4, { rank: 1, endedAt: day(4) }),
        late(5, { rank: 1 }),
      ],
    });
    expect(only({ kind: 'lateNights', count: 3 }, s)).toMatchObject({ current: 3, unlocked: true, unlockedAt: '2026-01-15T12:00:00.000Z' });
    expect(only({ kind: 'lateNights', count: 3, rank: 1 }, s)).toMatchObject({ current: 2, unlocked: false });
  });

  it('賽季紀念稱號只算該賽季的有效賽事，名稱跟著賽季走', () => {
    const all = seasonTitles({ id: 7, name: '第二屆積分榮譽戰' });
    expect(all.slice(5).map((d) => [d.id, d.name, d.tier])).toEqual([
      ['season-7-p1', '第二屆積分榮譽戰 冠軍', 5],
      ['season-7-p2', '第二屆積分榮譽戰 亞軍', 4],
      ['season-7-p3', '第二屆積分榮譽戰 季軍', 4],
      ['season-7-t1', '第二屆積分榮譽戰 戰隊冠軍', 5],
      ['season-7-t2', '第二屆積分榮譽戰 戰隊亞軍', 4],
      ['season-7-t3', '第二屆積分榮譽戰 戰隊季軍', 4],
    ]);
    expect(seasonTitles({ id: 7, name: '第二屆積分榮譽戰', titleShortName: '榮譽戰Ⅱ' })[4]!.name).toBe('榮譽戰Ⅱ Lv.5');
    expect(isSeasonTitleId('season-7-p3')).toBe(true);
    expect(isSeasonTitleId('season-7-t4')).toBe(false);
    // 名次稱號季末才發，不會從成績判定解鎖
    expect(evaluateTitles(stats({ events: [played(1, { seasonId: 7, rank: 1 })] }), all.slice(5)).every((p) => !p.unlocked)).toBe(true);

    const defs = all.slice(0, 5);
    expect(defs.map((d) => [d.id, d.name, d.tier, d.category])).toEqual([
      ['season-7-1', '第二屆積分榮譽戰 Lv.1', 1, 'season'],
      ['season-7-2', '第二屆積分榮譽戰 Lv.2', 2, 'season'],
      ['season-7-3', '第二屆積分榮譽戰 Lv.3', 3, 'season'],
      ['season-7-4', '第二屆積分榮譽戰 Lv.4', 4, 'season'],
      ['season-7-5', '第二屆積分榮譽戰 Lv.5', 5, 'season'],
    ]);
    expect(defs.every((d) => isSeasonTitleId(d.id))).toBe(true);
    expect(isSeasonTitleId('season-7-6')).toBe(false);
    expect(isSeasonTitleId('events-1')).toBe(false);

    const s = stats({
      events: [
        ...Array.from({ length: 5 }, (_, i) => played(i + 1, { seasonId: 7 })),
        played(10, { seasonId: 7, participants: MIN_VALID_PARTICIPANTS - 1 }),
        played(11, { seasonId: 8 }),
        played(12, { seasonId: null }),
      ],
    });
    const progress = evaluateTitles(s, defs);
    expect(progress[0]).toMatchObject({ unlocked: true, unlockedAt: day(1) });
    expect(progress[1]).toMatchObject({ current: 5, unlocked: true, unlockedAt: day(5) });
    expect(progress[2]).toMatchObject({ current: 5, unlocked: false });
  });

  it('預設清單的 id 不重複', () => {
    const ids = evaluateTitles(stats({})).map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
