import { aggregateTeams, seasonRankTitleId } from '@funplanet/domain';
import { and, eq, isNull, lt } from 'drizzle-orm';
import { db } from '../db/client.js';
import { seasons, userTitles } from '../db/schema.js';
import { createNotifications, sendPush } from './notify.js';
import { displayPlayerTotals } from './rankZero.js';
import { seasonResults } from './seasonResults.js';
import { resolveTitles, titleNotices } from './titles.js';

type Podium = 1 | 2 | 3;
const onPodium = (rank: number): rank is Podium => rank === 1 || rank === 2 || rank === 3;

/**
 * 季末前三名稱號的得主。個人看戰鬥陀螺個人排名，第 0 名（特別展示）不算名次、同分並列都發；
 * 戰隊發給這季有替該隊拿到積分的隊員，季中離隊的也算，最後才加入、沒拿到積分的不算。
 */
export async function seasonRankRecipients(seasonId: number, rankZeroUserId: number | null, teamScoringLimit: number | null): Promise<{ userId: number; titleId: string }[]> {
  const results = await seasonResults({ seasonId });
  const out = new Map<string, { userId: number; titleId: string }>();
  const add = (userId: number, titleId: string) => out.set(`${userId}:${titleId}`, { userId, titleId });
  for (const player of displayPlayerTotals(results, rankZeroUserId)) {
    if (onPodium(player.rank)) add(player.userId, seasonRankTitleId(seasonId, 'player', player.rank));
  }
  for (const team of aggregateTeams(results, teamScoringLimit)) {
    if (!onPodium(team.rank)) continue;
    for (const member of team.members) if (member.points > 0) add(member.userId, seasonRankTitleId(seasonId, 'team', team.rank));
  }
  return [...out.values()];
}

/** 發放一個已結束賽季的前三名稱號；已發過或賽季不存在時回傳 false */
export async function awardSeasonRankTitles(seasonId: number): Promise<boolean> {
  const [season] = await db.select().from(seasons).where(eq(seasons.id, seasonId));
  if (!season || season.rankTitlesAwardedAt) return false;
  const recipients = await seasonRankRecipients(seasonId, season.rankZeroUserId, season.teamScoringLimit);
  const pushes = await db.transaction(async (tx) => {
    const [locked] = await tx.select().from(seasons).where(eq(seasons.id, seasonId)).for('update');
    if (!locked || locked.rankTitlesAwardedAt) return null;
    const inserted = recipients.length
      ? await tx
          .insert(userTitles)
          .values(recipients.map((r) => ({ ...r, unlockedAt: locked.endsAt })))
          .onConflictDoNothing()
          .returning({ userId: userTitles.userId, titleId: userTitles.titleId, unlockedAt: userTitles.unlockedAt })
      : [];
    await tx.update(seasons).set({ rankTitlesAwardedAt: new Date() }).where(eq(seasons.id, seasonId));
    const defs = await resolveTitles(inserted.map((row) => row.titleId), tx);
    const items = titleNotices(inserted.map((row) => ({ ...row, name: defs.get(row.titleId)?.name ?? row.titleId })));
    await createNotifications(tx, items);
    return items;
  });
  if (!pushes) return false;
  await sendPush(pushes);
  return true;
}

/** 所有已結束、還沒發放前三名稱號的賽季 */
export async function awardEndedSeasonRankTitles(now = new Date()): Promise<number> {
  const due = await db.select({ id: seasons.id }).from(seasons).where(and(isNull(seasons.rankTitlesAwardedAt), lt(seasons.endsAt, now)));
  let count = 0;
  for (const season of due) if (await awardSeasonRankTitles(season.id)) count += 1;
  return count;
}
