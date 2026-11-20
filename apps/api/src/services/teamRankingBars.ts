import { BUILTIN_TEAM_RANKING_BARS, type TeamFrameRank, type TeamRankingBarConfig } from '@funplanet/shared';
import { eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { teamRankingBars } from '../db/schema.js';
import { writeAudit } from './audit.js';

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
      summary: `更新戰隊姓名條：${bar.name}`, payload: { before, after },
    });
    return { before: before!, bar };
  });
}
