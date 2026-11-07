import { aggregatePlayers, aggregateTeams, type EventResult } from '@funplanet/domain';
import type { Activity, PlayerRanking, TeamRanking } from '@funplanet/shared';
import { and, eq, inArray, isNotNull, type SQL } from 'drizzle-orm';
import { db } from '../db/client.js';
import { entries, events, seasonPointAdjustments, seasons, teams, users } from '../db/schema.js';
import { notFound } from '../http.js';
import { logoUrl, toSeason } from './config.js';
import { avatarOf } from './members.js';
import { equippedTitles } from './titles.js';

export interface RankingFilter {
  seasonId: number;
  venueId?: string;
}

async function seasonResults(filter: RankingFilter): Promise<EventResult[]> {
  const where: SQL[] = [eq(events.seasonId, filter.seasonId), eq(events.state, 'finished'), isNotNull(entries.finalRank)];
  if (filter.venueId) where.push(eq(events.venueId, filter.venueId));
  const rows = await db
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
    teamId: r.entry.teamId,
    rank: r.entry.finalRank!,
    points: r.entry.points ?? 0,
    kind: 'event',
  }));

  const adjRows = await db.select().from(seasonPointAdjustments).where(eq(seasonPointAdjustments.seasonId, filter.seasonId));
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

  return [...eventResults, ...adjustments];
}

export async function playerRankings(filter: RankingFilter): Promise<PlayerRanking[]> {
  const totals = aggregatePlayers(await seasonResults(filter));
  if (totals.length === 0) return [];
  const people = await db
    .select({
      id: users.id,
      name: users.displayName,
      avatarUrl: users.avatarUrl,
      avatarPath: users.avatarPath,
      instagram: users.instagram,
      bio: users.bio,
      teamName: teams.name,
    })
    .from(users)
    .leftJoin(teams, eq(users.teamId, teams.id))
    .where(inArray(users.id, totals.map((t) => t.userId)));
  const byId = new Map(people.map((p) => [p.id, p] as const));
  const titles = await equippedTitles(totals.map((t) => t.userId));
  return totals.map((t) => {
    const person = byId.get(t.userId);
    return {
      userId: t.userId,
      rank: t.rank,
      name: person?.name ?? '',
      avatarUrl: person ? avatarOf(person) : null,
      teamName: person?.teamName ?? null,
      title: titles.get(t.userId)?.name ?? null,
      instagram: person?.instagram ?? '',
      bio: person?.bio ?? '',
      points: t.points,
      champions: t.champions,
      runnersUp: t.runnersUp,
      thirds: t.thirds,
      records: t.records.map((r) => ({
        eventId: r.eventId,
        eventName: r.eventName,
        date: r.date,
        venueId: r.venueId,
        rank: r.rank,
        points: r.points,
        participants: r.participants,
      })),
    };
  });
}

export async function teamRankings(filter: RankingFilter): Promise<TeamRanking[]> {
  const totals = aggregateTeams(await seasonResults(filter));
  if (totals.length === 0) return [];
  const teamRows = await db.select().from(teams).where(inArray(teams.id, totals.map((t) => t.teamId)));
  const memberIds = totals.flatMap((t) => t.members.map((m) => m.userId));
  const people = await db.select({ id: users.id, name: users.displayName }).from(users).where(inArray(users.id, memberIds));
  const teamById = new Map(teamRows.map((t) => [t.id, t] as const));
  const nameById = new Map(people.map((p) => [p.id, p.name] as const));
  return totals.map((t) => {
    const team = teamById.get(t.teamId);
    return {
      teamId: t.teamId,
      rank: t.rank,
      name: team?.name ?? '',
      logoUrl: logoUrl(team?.logoPath ?? null),
      venueId: team?.venueId ?? null,
      description: team?.description ?? '',
      points: t.points,
      members: t.members.map((m) => ({ userId: m.userId, name: nameById.get(m.userId) ?? '', points: m.points })),
    };
  });
}

/** 依名額取出目前排名內可晉級季後賽的選手與戰隊 */
export async function seasonActivity(seasonId: number): Promise<Activity> {
  const [season] = await db.select().from(seasons).where(eq(seasons.id, seasonId));
  if (!season) throw notFound('找不到這個賽季');
  const info = toSeason(season);
  const individualSlots = info.qualifiers.individual;
  const teamSlots = info.qualifiers.team;
  const players = individualSlots > 0 ? await playerRankings({ seasonId }) : [];
  const teamsRows = teamSlots > 0 ? await teamRankings({ seasonId }) : [];
  return {
    season: info,
    individual: { slots: individualSlots, qualified: players.filter((r) => r.rank <= individualSlots) },
    team: { slots: teamSlots, qualified: teamsRows.filter((r) => r.rank <= teamSlots) },
  };
}
