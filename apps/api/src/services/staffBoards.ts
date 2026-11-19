import { STAFF_BOARD_LABELS, type BoardRanking, type StaffBoard } from '@funplanet/shared';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { boardPointAdjustments, pointLedger, seasons, staffAccounts, teams, users } from '../db/schema.js';
import { badRequest, notFound } from '../http.js';
import { writeAudit } from './audit.js';
import { applyPoints } from './rewards.js';
import { wornCustomFrameIds } from './avatarFrames.js';
import { avatarOf } from './members.js';
import { wornRankingBars } from './rankingBars.js';
import { equippedTitles } from './titles.js';

/** 這筆排行榜調整同步發出的點數（帳本 ref_key 是 board:<id>） */
const grantedPoints = eq(pointLedger.refKey, sql`'board:' || ${boardPointAdjustments.id}`);

/** 分數高的在前，同分同名次（1、1、3） */
export function rankBoardTotals(rows: { userId: number; points: number }[]) {
  const sorted = rows.filter((r) => r.points > 0).sort((a, b) => b.points - a.points || a.userId - b.userId);
  let rank = 0;
  return sorted.map((row, i) => {
    if (i === 0 || sorted[i - 1]!.points !== row.points) rank = i + 1;
    return { ...row, rank };
  });
}

export async function boardRankings(seasonId: number, board: StaffBoard): Promise<BoardRanking[]> {
  const sums = await db
    .select({ userId: boardPointAdjustments.userId, points: sql<number>`sum(${boardPointAdjustments.delta})::int` })
    .from(boardPointAdjustments)
    .where(and(eq(boardPointAdjustments.seasonId, seasonId), eq(boardPointAdjustments.board, board)))
    .groupBy(boardPointAdjustments.userId);
  const totals = rankBoardTotals(sums);
  if (totals.length === 0) return [];
  const userIds = totals.map((t) => t.userId);
  const [people, titles, customFrames, bars] = await Promise.all([
    db
      .select({
        id: users.id,
        name: users.displayName,
        avatarUrl: users.avatarUrl,
        avatarPath: users.avatarPath,
        instagram: users.instagram,
        teamName: teams.name,
      })
      .from(users)
      .leftJoin(teams, eq(users.teamId, teams.id))
      .where(inArray(users.id, userIds)),
    equippedTitles(userIds),
    wornCustomFrameIds(userIds),
    wornRankingBars(userIds),
  ]);
  const byId = new Map(people.map((p) => [p.id, p] as const));
  return totals.map((t) => {
    const person = byId.get(t.userId);
    return {
      userId: t.userId,
      rank: t.rank,
      name: person?.name ?? '',
      avatarUrl: person ? avatarOf(person) : null,
      teamName: person?.teamName ?? null,
      title: titles.get(t.userId) ?? null,
      equippedFrameId: customFrames.get(t.userId) ?? null,
      rankingBar: bars.get(t.userId) ?? null,
      instagram: person?.instagram ?? '',
      points: t.points,
    };
  });
}

export async function boardLedger(seasonId: number, board: StaffBoard, userId: number) {
  const [season] = await db.select({ id: seasons.id }).from(seasons).where(eq(seasons.id, seasonId));
  if (!season) throw notFound('找不到這個賽季');
  const [person] = await db
    .select({ id: users.id, memberNo: users.memberNo, displayName: users.displayName, teamName: teams.name, pointBalance: users.pointBalance })
    .from(users)
    .leftJoin(teams, eq(users.teamId, teams.id))
    .where(eq(users.id, userId));
  if (!person) throw notFound('找不到這位選手');
  const adjustments = await db
    .select({
      id: boardPointAdjustments.id,
      delta: boardPointAdjustments.delta,
      reason: boardPointAdjustments.reason,
      staffName: staffAccounts.displayName,
      createdAt: boardPointAdjustments.createdAt,
      points: pointLedger.delta,
    })
    .from(boardPointAdjustments)
    .innerJoin(staffAccounts, eq(boardPointAdjustments.createdByStaffId, staffAccounts.id))
    .leftJoin(pointLedger, grantedPoints)
    .where(and(eq(boardPointAdjustments.seasonId, seasonId), eq(boardPointAdjustments.board, board), eq(boardPointAdjustments.userId, userId)))
    .orderBy(desc(boardPointAdjustments.createdAt), desc(boardPointAdjustments.id));
  return {
    board,
    user: person,
    total: adjustments.reduce((sum, r) => sum + r.delta, 0),
    adjustments: adjustments.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })),
  };
}

/** 排行榜積分與商城點數分開設定；points 大於 0 時在同一個交易裡一起發點數 */
export async function adjustBoardPoints(input: {
  seasonId: number;
  board: StaffBoard;
  userId: number;
  delta: number;
  reason: string;
  staffId: number;
  points?: number;
}) {
  const reason = input.reason.trim();
  if (input.delta === 0) throw badRequest('增減不能是 0');
  if (!reason) throw badRequest('請填寫調整原因');

  await db.transaction(async (tx) => {
    const [season] = await tx.select({ id: seasons.id }).from(seasons).where(eq(seasons.id, input.seasonId));
    if (!season) throw notFound('找不到這個賽季');
    // 鎖住這位選手，避免兩位工作人員同時扣分扣到負數
    const [person] = await tx.select({ id: users.id, name: users.displayName }).from(users).where(eq(users.id, input.userId)).for('update');
    if (!person) throw notFound('找不到這位選手');
    const [current] = await tx
      .select({ sum: sql<number>`coalesce(sum(${boardPointAdjustments.delta}), 0)::int` })
      .from(boardPointAdjustments)
      .where(
        and(
          eq(boardPointAdjustments.seasonId, input.seasonId),
          eq(boardPointAdjustments.board, input.board),
          eq(boardPointAdjustments.userId, input.userId),
        ),
      );
    const total = current?.sum ?? 0;
    if (total + input.delta < 0) throw badRequest(`積分不足，目前只有 ${total} 分`);

    const [row] = await tx
      .insert(boardPointAdjustments)
      .values({ seasonId: input.seasonId, board: input.board, userId: input.userId, delta: input.delta, reason, createdByStaffId: input.staffId })
      .returning();

    const points = input.points ?? 0;
    if (points < 0) throw badRequest('同步發放的點數不能是負數');
    if (points > 0) {
      await applyPoints(tx, {
        userId: input.userId,
        delta: points,
        source: 'adjust',
        refKey: `board:${row!.id}`,
        reason: `${STAFF_BOARD_LABELS[input.board]}：${reason}`,
        staffId: input.staffId,
      });
    }

    await writeAudit(tx, {
      staffId: input.staffId,
      action: 'season.board-points.adjust',
      entityType: 'season',
      entityId: String(input.seasonId),
      summary: `${STAFF_BOARD_LABELS[input.board]}｜${person.name} ${input.delta > 0 ? '+' : ''}${input.delta} 分${points > 0 ? `，點數 +${points}` : ''}：${reason}`,
      payload: { board: input.board, userId: person.id, delta: input.delta, points, reason, adjustmentId: row!.id },
    });
  });
}

/** 這個排行榜在這個賽季最近幾筆調整，給工作人員核對；完整紀錄看稽核報表 */
export const RECENT_BOARD_ADJUSTMENTS = 5;

export async function recentBoardAdjustments(seasonId: number, board: StaffBoard) {
  const rows = await db
    .select({
      id: boardPointAdjustments.id,
      userId: boardPointAdjustments.userId,
      userName: users.displayName,
      delta: boardPointAdjustments.delta,
      reason: boardPointAdjustments.reason,
      staffName: staffAccounts.displayName,
      createdAt: boardPointAdjustments.createdAt,
      points: pointLedger.delta,
    })
    .from(boardPointAdjustments)
    .innerJoin(users, eq(boardPointAdjustments.userId, users.id))
    .innerJoin(staffAccounts, eq(boardPointAdjustments.createdByStaffId, staffAccounts.id))
    .leftJoin(pointLedger, grantedPoints)
    .where(and(eq(boardPointAdjustments.seasonId, seasonId), eq(boardPointAdjustments.board, board)))
    .orderBy(desc(boardPointAdjustments.createdAt), desc(boardPointAdjustments.id))
    .limit(RECENT_BOARD_ADJUSTMENTS);
  return rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() }));
}
