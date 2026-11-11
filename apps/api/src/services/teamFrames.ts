import { aggregateTeams } from '@funplanet/domain';
import type { TeamFrameRank } from '@funplanet/shared';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { db } from '../db/client.js';
import { users } from '../db/schema.js';
import { badRequest } from '../http.js';
import { currentSeason } from './config.js';
import { seasonResults } from './seasonResults.js';

function asFrameRank(rank: number | undefined): TeamFrameRank | null {
  return rank === 1 || rank === 2 || rank === 3 ? rank : null;
}

async function ranksForSeason(seasonId: number) {
  const totals = aggregateTeams(await seasonResults({ seasonId }));
  return new Map(totals.map((team) => [team.teamId, team.rank] as const));
}

/** 所屬戰隊在這個賽季的前三名框；沒有戰隊或不是前三名時為 null */
export async function availableTeamFrameRank(userId: number, seasonId: number | null): Promise<TeamFrameRank | null> {
  if (!seasonId) return null;
  const [person] = await db.select({ teamId: users.teamId }).from(users).where(eq(users.id, userId));
  if (!person?.teamId) return null;
  return asFrameRank((await ranksForSeason(seasonId)).get(person.teamId));
}

/** 有套用、而且戰隊在這個賽季是前三名的選手 */
export async function wornTeamFrameRanks(userIds: number[], seasonId: number): Promise<Map<number, TeamFrameRank>> {
  const shown = new Map<number, TeamFrameRank>();
  if (userIds.length === 0) return shown;
  const wearing = await db
    .select({ id: users.id, teamId: users.teamId })
    .from(users)
    .where(and(inArray(users.id, userIds), eq(users.teamFrame, true), isNotNull(users.teamId)));
  if (wearing.length === 0) return shown;
  const ranks = await ranksForSeason(seasonId);
  for (const person of wearing) {
    const rank = asFrameRank(ranks.get(person.teamId!));
    if (rank) shown.set(person.id, rank);
  }
  return shown;
}

export async function setTeamFrame(userId: number, teamFrame: boolean) {
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user) throw badRequest('找不到這位選手');
  if (teamFrame) {
    if (!user.teamId) throw badRequest('還沒有戰隊');
    const season = await currentSeason();
    const rank = await availableTeamFrameRank(user.id, season?.id ?? null);
    if (!rank) throw badRequest('戰隊目前不是本賽季前三名');
  }
  const [updated] = await db.update(users).set({ teamFrame, equippedFrameId: null }).where(eq(users.id, userId)).returning();
  return updated!;
}
