import { describe, expect, it } from 'vitest';
import {
  aggregatePlayers,
  aggregateTeams,
  DEFAULT_POINTS_RULE,
  normalizePointsRule,
  pointsForRank,
  type EventResult,
} from './points.js';

const result = (userId: number, rank: number, points: number, teamId: number | null = null, eventId = 1): EventResult => ({
  eventId,
  eventName: `賽事 ${eventId}`,
  date: `2026-11-0${eventId}`,
  venueId: 'home',
  participants: 32,
  userId,
  teamId,
  rank,
  points,
});

describe('名次積分', () => {
  it('依完賽人數套用對應檔', () => {
    expect(pointsForRank(1, 16)).toBe(3);
    expect(pointsForRank(2, 16)).toBe(1);
    expect(pointsForRank(3, 16)).toBe(0);
    expect(pointsForRank(1, 20)).toBe(3);
    expect(pointsForRank(1, 21)).toBe(5);
    expect(pointsForRank(2, 32)).toBe(3);
    expect(pointsForRank(3, 40)).toBe(2);
    expect(pointsForRank(1, 41)).toBe(10);
    expect(pointsForRank(3, 64)).toBe(3);
    expect(pointsForRank(4, 64)).toBe(0);
  });

  it('讀取舊的兩檔格式', () => {
    const rule = normalizePointsRule({ table: [5, 3, 2, 1], smallEventThreshold: 12, smallTable: [3, 2, 1] });
    expect(pointsForRank(1, 8, rule)).toBe(3);
    expect(pointsForRank(1, 12, rule)).toBe(5);
    expect(pointsForRank(4, 32, rule)).toBe(1);
  });

  it('只有一檔時不設人數上限', () => {
    const rule = { bands: [{ maxParticipants: 20, table: [10, 5, 3, 2] }] };
    expect(normalizePointsRule(rule).bands).toEqual([{ maxParticipants: null, table: [10, 5, 3, 2] }]);
    expect(pointsForRank(1, 26, rule)).toBe(10);
    expect(pointsForRank(4, 26, rule)).toBe(2);
  });

  it('沒有規則時用預設三檔', () => {
    expect(normalizePointsRule(null).bands).toEqual(DEFAULT_POINTS_RULE.bands);
  });
});

describe('個人排名', () => {
  it('同分時比冠軍數，全部相同時並列', () => {
    const rows = aggregatePlayers([
      result(1, 1, 5, null, 1),
      result(2, 2, 3, null, 1),
      result(2, 3, 2, null, 2),
      result(3, 2, 3, null, 2),
      result(4, 2, 3, null, 3),
    ]);
    expect(rows.map((r) => [r.userId, r.rank])).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
      [4, 3],
    ]);
  });

  it('不列出 0 分選手，紀錄由新到舊', () => {
    const rows = aggregatePlayers([result(1, 3, 2, null, 1), result(1, 1, 5, null, 2), result(9, 9, 0)]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.records.map((r) => r.eventId)).toEqual([2, 1]);
  });

  it('手動調整計入總分，不計冠亞季', () => {
    const rows = aggregatePlayers([
      result(1, 2, 3, null, 1),
      { ...result(1, 0, 4, 10, 0), eventId: null, eventName: '積分調整', kind: 'adjustment' },
    ]);
    expect(rows[0]).toMatchObject({ userId: 1, points: 7, champions: 0, runnersUp: 1, thirds: 0 });
  });
});

describe('戰隊排名', () => {
  it('依報名時所屬戰隊累計，未加入戰隊不計', () => {
    const rows = aggregateTeams([result(1, 1, 5, 10), result(2, 2, 3, 10), result(3, 3, 2, 20), result(4, 4, 1, null)]);
    expect(rows).toEqual([
      { teamId: 10, points: 8, adjusted: 0, rank: 1, members: [{ userId: 1, points: 5 }, { userId: 2, points: 3 }] },
      { teamId: 20, points: 2, adjusted: 0, rank: 2, members: [{ userId: 3, points: 2 }] },
    ]);
  });

  it('各隊按整季累計取前兩人，同分不超額，保留完整明細並另加戰隊調整', () => {
    const results: EventResult[] = [
      result(3, 2, 4, 10),
      result(1, 3, 3, 10),
      { ...result(1, 3, 3, 10, 2), kind: 'club' },
      result(2, 1, 5, 10),
      { ...result(2, 0, -1, 10), kind: 'adjustment' },
      { ...result(0, 0, 1, 10), kind: 'team' },
      result(4, 1, 11, 20),
    ];
    expect(aggregateTeams(results, 2)).toEqual([
      { teamId: 10, rank: 1, points: 11, adjusted: 1, members: [{ userId: 1, points: 6 }, { userId: 2, points: 4 }, { userId: 3, points: 4 }] },
      { teamId: 20, rank: 1, points: 11, adjusted: 0, members: [{ userId: 4, points: 11 }] },
    ]);
    expect(aggregateTeams(results, null)[0]!.points).toBe(15);
    expect(aggregateTeams(results, 1).map((t) => [t.teamId, t.points, t.rank])).toEqual([[20, 11, 1], [10, 7, 2]]);
  });

  it('手動調整可計入當時的戰隊', () => {
    const rows = aggregateTeams([
      result(1, 1, 5, 10),
      { ...result(1, 0, 2, 10, 0), eventId: null, kind: 'adjustment' },
    ]);
    expect(rows[0]).toMatchObject({ teamId: 10, points: 7 });
  });

  it('扣回後總分為 0 的戰隊不列入排名', () => {
    const rows = aggregateTeams([
      result(1, 1, 5, 10),
      { ...result(1, 0, -5, 10, 0), eventId: null, kind: 'adjustment' },
      result(2, 2, 3, 20),
    ]);
    expect(rows).toEqual([{ teamId: 20, points: 3, adjusted: 0, rank: 1, members: [{ userId: 2, points: 3 }] }]);
  });

  it('直接調整只計入戰隊總分，不計入隊員，也不計入個人排名', () => {
    const bonus = { ...result(0, 0, 4, 10, 0), eventId: null, eventName: '戰隊積分調整', kind: 'team' as const };
    const teams = aggregateTeams([result(1, 1, 5, 10), bonus]);
    expect(teams[0]).toMatchObject({ teamId: 10, points: 9, adjusted: 4, members: [{ userId: 1, points: 5 }] });
    expect(aggregatePlayers([result(1, 1, 5, 10), bonus])).toMatchObject([{ userId: 1, points: 5 }]);
  });
});
