import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { aggregateTeams } from '@funplanet/domain';
import { BUILTIN_TEAM_RANKING_BARS, type TeamFrameRank, type TeamRankingBarConfig } from '@funplanet/shared';
import { and, eq, inArray, isNull, lt } from 'drizzle-orm';
import { db } from '../db/client.js';
import { rankingBars, seasons, teamRankingBars, userRankingBars, users } from '../db/schema.js';
import { env } from '../env.js';
import { writeAudit } from './audit.js';
import { seasonResults } from './seasonResults.js';

type Row = typeof teamRankingBars.$inferSelect;

function toConfig(rank: TeamFrameRank, row?: Row): TeamRankingBarConfig {
  const builtin = BUILTIN_TEAM_RANKING_BARS.find((bar) => bar.rank === rank)!;
  const custom = Boolean(row?.staticPath);
  return {
    rank,
    name: builtin.name,
    enabled: row?.enabled ?? true,
    custom,
    staticUrl: custom ? `/uploads/${row!.staticPath}` : builtin.staticUrl,
    animatedUrl: custom ? (row!.animatedPath ? `/uploads/${row!.animatedPath}` : null) : builtin.animatedUrl,
    updatedAt: row?.updatedAt.toISOString() ?? null,
  };
}

export async function listTeamRankingBars(): Promise<TeamRankingBarConfig[]> {
  const rows = new Map((await db.select().from(teamRankingBars)).map((row) => [row.rank, row]));
  return BUILTIN_TEAM_RANKING_BARS.map((bar) => toConfig(bar.rank, rows.get(bar.rank)));
}

/** 更新圖片或啟用狀態；圖片設為 null 代表還原內建圖片 */
export async function updateTeamRankingBar(staffId: number, rank: TeamFrameRank, change: Partial<Pick<Row, 'enabled' | 'staticPath' | 'animatedPath'>>) {
  return db.transaction(async (tx) => {
    await tx.insert(teamRankingBars).values({ rank }).onConflictDoNothing();
    const [before] = await tx.select().from(teamRankingBars).where(eq(teamRankingBars.rank, rank)).for('update');
    const [after] = await tx.update(teamRankingBars).set({ ...change, updatedAt: new Date() }).where(eq(teamRankingBars.rank, rank)).returning();
    const bar = toConfig(rank, after);
    await writeAudit(tx, {
      staffId, action: 'team-ranking-bar.update', entityType: 'team-ranking-bar', entityId: String(rank),
      summary: `更新戰隊背景版：${bar.name}`, payload: { before, after },
    });
    return { before: before!, bar };
  });
}

// 內建圖片在正式環境位於 web/dist，開發時位於 web/public
const BUILTIN_ROOTS = ['../../../web/dist/', '../../../web/public/'].map((dir) => fileURLToPath(new URL(dir, import.meta.url)));
const PLACE: Record<TeamFrameRank, string> = { 1: '冠軍', 2: '亞軍', 3: '季軍' };

/** 把目前的背景版圖片複製一份成新檔，之後後台換圖也不影響已發出的背景版 */
async function copyImage(url: string): Promise<string> {
  const target = `bar-${randomUUID()}${path.extname(url)}`;
  const sources = url.startsWith('/uploads/')
    ? [path.join(env.uploadDir, path.basename(url))]
    : BUILTIN_ROOTS.map((root) => path.join(root, url));
  await mkdir(env.uploadDir, { recursive: true });
  for (const source of sources) {
    try {
      await copyFile(source, path.join(env.uploadDir, target));
      return target;
    } catch { /* 試下一個位置 */ }
  }
  throw new Error(`找不到背景版圖片 ${url}`);
}

async function removeFiles(paths: (string | null)[]) {
  await Promise.all(paths.filter((item): item is string => Boolean(item)).map((item) => unlink(path.join(env.uploadDir, item)).catch(() => {})));
}

/**
 * 賽季結束後，把當季戰隊前三名的背景版變成個人背景版，發給當下仍在該戰隊的隊員。
 * 每個賽季只發一次；停用中的名次不發。
 */
export async function awardSeasonTeamBars(seasonId: number) {
  const ranks = new Map<TeamFrameRank, number[]>();
  for (const team of aggregateTeams(await seasonResults({ seasonId }))) {
    if (team.rank === 1 || team.rank === 2 || team.rank === 3) ranks.set(team.rank, [...(ranks.get(team.rank) ?? []), team.teamId]);
  }
  const bars = (await listTeamRankingBars()).filter((bar) => bar.enabled && ranks.has(bar.rank));
  const copies: { bar: TeamRankingBarConfig; staticPath: string; animatedPath: string | null }[] = [];
  try {
    for (const bar of bars) {
      const staticPath = await copyImage(bar.staticUrl);
      copies.push({ bar, staticPath, animatedPath: null });
      if (bar.animatedUrl) copies.at(-1)!.animatedPath = await copyImage(bar.animatedUrl);
    }
    const awarded = await db.transaction(async (tx) => {
      const [season] = await tx.select().from(seasons).where(eq(seasons.id, seasonId)).for('update');
      if (!season || season.teamBarsAwardedAt) return false;
      for (const { bar, staticPath, animatedPath } of copies) {
        const name = `${season.name} 戰隊${PLACE[bar.rank]}背景版`.slice(0, 40);
        const [created] = await tx.insert(rankingBars).values({ id: `bar-${randomUUID()}`, name, staticPath, animatedPath, seasonId, teamRank: bar.rank }).returning();
        const members = await tx.select({ id: users.id }).from(users).where(inArray(users.teamId, ranks.get(bar.rank)!));
        if (members.length) {
          await tx.insert(userRankingBars).values(members.map((member) => ({ userId: member.id, barId: created!.id }))).onConflictDoNothing();
        }
      }
      await tx.update(seasons).set({ teamBarsAwardedAt: new Date() }).where(eq(seasons.id, seasonId));
      return true;
    });
    if (!awarded) await removeFiles(copies.flatMap((copy) => [copy.staticPath, copy.animatedPath]));
    return awarded;
  } catch (error) {
    await removeFiles(copies.flatMap((copy) => [copy.staticPath, copy.animatedPath]));
    throw error;
  }
}

/** 所有已結束、還沒發放的賽季 */
export async function awardEndedSeasonTeamBars(now = new Date()) {
  const due = await db.select({ id: seasons.id }).from(seasons).where(and(isNull(seasons.teamBarsAwardedAt), lt(seasons.endsAt, now)));
  let count = 0;
  for (const season of due) if (await awardSeasonTeamBars(season.id)) count += 1;
  return count;
}
