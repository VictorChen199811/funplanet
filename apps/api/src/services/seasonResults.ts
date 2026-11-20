import type { EventResult } from '@funplanet/domain';
import type { Game } from '@funplanet/shared';
import { and, eq, isNotNull, type SQL } from 'drizzle-orm';
import { db, type Executor } from '../db/client.js';
import { entries, events, seasonPointAdjustments, teamPointAdjustments } from '../db/schema.js';

export interface RankingFilter {
  seasonId: number;
  venueId?: string;
  /** 只計這個遊戲；未指定時為戰鬥陀螺 */
  game?: Game;
}

/** 團體賽可以分別關掉個人積分與戰隊積分；其他賽制兩者都計 */
function teamEventScope(event: typeof events.$inferSelect, teamId: number | null): Pick<EventResult, 'teamId' | 'kind'> {
  if (event.format !== 'team') return { teamId, kind: 'event' };
  const individual = event.formatOptions.teamIndividualPoints ?? true;
  const club = event.formatOptions.teamClubPoints ?? true;
  return { teamId: club ? teamId : null, kind: individual ? 'event' : 'club' };
}

export async function seasonResults(filter: RankingFilter, ex: Executor = db): Promise<EventResult[]> {
  const game = filter.game ?? 'beyblade';
  const where: SQL[] = [eq(events.seasonId, filter.seasonId), eq(events.game, game), eq(events.state, 'finished'), isNotNull(entries.finalRank)];
  if (filter.venueId) where.push(eq(events.venueId, filter.venueId));
  const rows = await ex
    .select({ entry: entries, event: events })
    .from(entries)
    .innerJoin(events, eq(entries.eventId, events.id))
    .where(and(...where));

  const people = new Map<number, Set<number>>();
  const best = new Map<string, (typeof rows)[number]>();
  for (const r of rows) {
    people.set(r.event.id, (people.get(r.event.id) ?? new Set()).add(r.entry.userId));
    const key = `${r.event.id}:${r.entry.userId}`;
    const kept = best.get(key);
    if (!kept || r.entry.finalRank! < kept.entry.finalRank!) best.set(key, r);
  }
  const participants = new Map([...people].map(([eventId, ids]) => [eventId, ids.size] as const));

  const eventResults: EventResult[] = [...best.values()].map((r) => ({
    eventId: r.event.id,
    eventName: r.event.name,
    date: r.event.startsAt.toISOString(),
    venueId: r.event.venueId,
    participants: participants.get(r.event.id) ?? 0,
    userId: r.entry.userId,
    rank: r.entry.finalRank!,
    points: r.entry.points ?? 0,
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
