import { wornCustomFrameIds } from './avatarFrames.js';
import { wornRankingBars } from './rankingBars.js';
import { displayPlayerTotals } from './rankZero.js';
import { aggregateTeams } from '@funplanet/domain';
import type { Activity, PlayerProfile, PlayerRanking, TeamRanking } from '@funplanet/shared';
import { eq, inArray } from 'drizzle-orm';
import { db } from '../db/client.js';
import { seasons, teams, users } from '../db/schema.js';
import { notFound } from '../http.js';
import { currentSeason, logoUrl, toSeason } from './config.js';
import { avatarOf } from './members.js';
import { seasonResults, type RankingFilter } from './seasonResults.js';
import { wornTeamFrameRanks } from './teamFrames.js';
import { equippedTitles } from './titles.js';

export type { RankingFilter };

export async function playerRankings(filter: RankingFilter): Promise<PlayerRanking[]> {
  const results = await seasonResults(filter);
  const [season] = await db.select({ rankZeroUserId: seasons.rankZeroUserId }).from(seasons).where(eq(seasons.id, filter.seasonId));
  // 特別展示（第 0 名）只套用在戰鬥陀螺排行榜
  const rankZeroUserId = (filter.game ?? 'beyblade') === 'beyblade' ? (season?.rankZeroUserId ?? null) : null;
  const totals = displayPlayerTotals(results, rankZeroUserId);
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
  const userIds = totals.map((t) => t.userId);
  const [titles, frames, customFrames, bars] = await Promise.all([
    equippedTitles(userIds),
    wornTeamFrameRanks(userIds, filter.seasonId),
    wornCustomFrameIds(userIds),
    wornRankingBars(userIds),
  ]);
  return totals.map((t) => {
    const person = byId.get(t.userId);
    return {
      userId: t.userId,
      rank: t.rank,
      name: person?.name ?? '',
      avatarUrl: person ? avatarOf(person) : null,
      teamName: person?.teamName ?? null,
      title: titles.get(t.userId) ?? null,
      teamFrameRank: frames.get(t.userId) ?? null,
      equippedFrameId: customFrames.get(t.userId) ?? null,
      rankingBar: bars.get(t.userId) ?? null,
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

export async function playerProfile(userId: number): Promise<PlayerProfile> {
  const [person] = await db
    .select({
      id: users.id,
      name: users.displayName,
      avatarUrl: users.avatarUrl,
      avatarPath: users.avatarPath,
      instagram: users.instagram,
      lineCommunity: users.lineCommunity,
      bio: users.bio,
      teamName: teams.name,
    })
    .from(users)
    .leftJoin(teams, eq(users.teamId, teams.id))
    .where(eq(users.id, userId));
  if (!person) throw notFound('找不到這位選手');
  const season = await currentSeason();
  const [titles, frames, customFrames, bars] = await Promise.all([
    equippedTitles([userId]),
    season ? wornTeamFrameRanks([userId], season.id) : Promise.resolve(new Map()),
    wornCustomFrameIds([userId]),
    wornRankingBars([userId]),
  ]);
  return {
    id: person.id,
    name: person.name,
    avatarUrl: avatarOf(person),
    bio: person.bio,
    instagram: person.instagram,
    lineCommunity: person.lineCommunity,
    teamName: person.teamName,
    title: titles.get(userId) ?? null,
    teamFrameRank: frames.get(userId) ?? null,
    equippedFrameId: customFrames.get(userId) ?? null,
    rankingBar: bars.get(userId) ?? null,
  };
}

export async function teamRankings(filter: RankingFilter): Promise<TeamRanking[]> {
  const totals = aggregateTeams(await seasonResults(filter));
  if (totals.length === 0) return [];
  const teamRows = await db.select().from(teams).where(inArray(teams.id, totals.map((t) => t.teamId)));
  const memberIds = totals.flatMap((t) => t.members.map((m) => m.userId));
  const people =
    memberIds.length === 0
      ? []
      : await db.select({ id: users.id, name: users.displayName }).from(users).where(inArray(users.id, memberIds));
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
      adjusted: t.adjusted,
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
    individual: { slots: individualSlots, qualified: players.filter((r) => r.rank > 0 && r.rank <= individualSlots) },
    team: { slots: teamSlots, qualified: teamsRows.filter((r) => r.rank <= teamSlots) },
  };
}
