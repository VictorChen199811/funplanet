import { aggregateTeams, type EventResult } from '@funplanet/domain';
import { isTeamFormat, type Game } from '@funplanet/shared';
import { and, eq, gt, isNotNull, or, type SQL } from 'drizzle-orm';
import { db, type Executor } from '../db/client.js';
import { entries, events, seasonPointAdjustments, seasons, teamPointAdjustments } from '../db/schema.js';

export interface RankingFilter {
  seasonId: number;
  venueId?: string;
  /** 只計這個遊戲；未指定時為戰鬥陀螺 */
  game?: Game;
}

/** 團體賽可以分別關掉個人積分與戰隊積分；其他賽制兩者都計 */
function teamEventScope(event: typeof events.$inferSelect, teamId: number | null): Pick<EventResult, 'teamId' | 'kind'> {
  if (!isTeamFormat(event.format)) return { teamId, kind: 'event' };
  const individual = event.formatOptions.teamIndividualPoints ?? true;
  const club = event.formatOptions.teamClubPoints ?? true;
  return { teamId: club ? teamId : null, kind: individual ? 'event' : 'club' };
}

type Placing = NonNullable<EventResult['placings']>[number];

/**
 * 每條命的積分 = 名次積分 + 參賽積分。參賽積分以賽事設定為準，
 * 但不超過這條命實際拿到的分數（團體賽兩種積分都關掉時是 0 分）
 */
function placingOf(rank: number | null, points: number, attendance: number): Placing {
  const attendancePoints = Math.max(0, Math.min(attendance, points));
  return { rank: rank ?? 0, points, rankPoints: points - attendancePoints, attendancePoints };
}

export async function seasonTeamTotals(filter: RankingFilter) {
  const [season] = await db.select({ limit: seasons.teamScoringLimit }).from(seasons).where(eq(seasons.id, filter.seasonId));
  return aggregateTeams(await seasonResults(filter), season?.limit);
}

export async function seasonResults(filter: RankingFilter, ex: Executor = db): Promise<EventResult[]> {
  const game = filter.game ?? 'beyblade';
  // 名次範圍外的選手沒有名次，但拿到參賽積分時仍要計入
  const where: SQL[] = [
    eq(events.seasonId, filter.seasonId),
    eq(events.game, game),
    eq(events.state, 'finished'),
    or(isNotNull(entries.finalRank), gt(entries.points, 0))!,
  ];
  if (filter.venueId) where.push(eq(events.venueId, filter.venueId));
  const rows = await ex
    .select({ entry: entries, event: events })
    .from(entries)
    .innerJoin(events, eq(entries.eventId, events.id))
    .where(and(...where));

  // 買命的多條命併成一筆：積分加總，名次與戰隊取名次最好的那條命（沒有名次的排最後）
  const people = new Map<number, Set<number>>();
  // 每條命的名次與積分另外留著，給選手戰績逐筆列出
  const best = new Map<string, { row: (typeof rows)[number]; points: number; placings: Placing[] }>();
  const order = (rank: number | null) => rank ?? Infinity;
  for (const r of rows) {
    people.set(r.event.id, (people.get(r.event.id) ?? new Set()).add(r.entry.userId));
    const key = `${r.event.id}:${r.entry.userId}`;
    const kept = best.get(key);
    const points = (kept?.points ?? 0) + (r.entry.points ?? 0);
    const better = !kept || order(r.entry.finalRank) < order(kept.row.entry.finalRank);
    const placings = [...(kept?.placings ?? []), placingOf(r.entry.finalRank, r.entry.points ?? 0, r.event.attendancePoints)];
    best.set(key, { row: better ? r : kept.row, points, placings });
  }
  const participants = new Map([...people].map(([eventId, ids]) => [eventId, ids.size] as const));
  const placingOrder = (rank: number) => (rank === 0 ? Infinity : rank);

  const eventResults: EventResult[] = [...best.values()].map(({ row: r, points, placings }) => ({
    eventId: r.event.id,
    eventName: r.event.name,
    date: r.event.startsAt.toISOString(),
    venueId: r.event.venueId,
    participants: participants.get(r.event.id) ?? 0,
    userId: r.entry.userId,
    // 0 表示只拿到參賽積分、沒有名次
    rank: r.entry.finalRank ?? 0,
    points,
    placings: placings.sort((a, b) => placingOrder(a.rank) - placingOrder(b.rank)),
    ...teamEventScope(r.event, r.entry.teamId),
  }));

  const adjRows = await ex
    .select()
    .from(seasonPointAdjustments)
    .where(and(eq(seasonPointAdjustments.seasonId, filter.seasonId), eq(seasonPointAdjustments.game, game)));
  const adjustments: EventResult[] = adjRows.map((a) => ({
    eventId: null,
    eventName: '積分調整',
    date: a.createdAt.toISOString(),
    venueId: '',
    participants: 0,
    userId: a.userId,
    teamId: a.teamId,
    rank: 0,
    points: a.delta,
    kind: 'adjustment',
  }));

  const teamRows = await ex
    .select()
    .from(teamPointAdjustments)
    .where(and(eq(teamPointAdjustments.seasonId, filter.seasonId), eq(teamPointAdjustments.game, game)));
  const teamAdjustments: EventResult[] = teamRows.map((a) => ({
    eventId: null,
    eventName: '戰隊積分調整',
    date: a.createdAt.toISOString(),
    venueId: '',
    participants: 0,
    userId: 0,
    teamId: a.teamId,
    rank: 0,
    points: a.delta,
    kind: 'team',
  }));

  return [...eventResults, ...adjustments, ...teamAdjustments];
}
