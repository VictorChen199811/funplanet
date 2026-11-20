import { randomUUID } from 'node:crypto';
import type { RankingBarConfig, RankingBarImage, RankingBarRecipient } from '@funplanet/shared';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { db, type Executor } from '../db/client.js';
import { products, rankingBars, userRankingBars, users } from '../db/schema.js';
import { badRequest, notFound } from '../http.js';
import { writeAudit } from './audit.js';

type Row = typeof rankingBars.$inferSelect;
type Assets = Pick<Row, 'staticPath' | 'animatedPath'>;

function toConfig(row: Row): RankingBarConfig {
  return {
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    staticUrl: `/uploads/${row.staticPath}`,
    animatedUrl: row.animatedPath ? `/uploads/${row.animatedPath}` : null,
    updatedAt: row.updatedAt.toISOString(),
    seasonAward: row.teamRank === 1 || row.teamRank === 2 || row.teamRank === 3 ? { seasonId: row.seasonId, rank: row.teamRank } : null,
  };
}

function toImage(row: Row): RankingBarImage {
  return { staticUrl: `/uploads/${row.staticPath}`, animatedUrl: row.animatedPath ? `/uploads/${row.animatedPath}` : null };
}

export async function getRankingBar(id: string, ex: Executor = db) {
  const [row] = await ex.select().from(rankingBars).where(eq(rankingBars.id, id));
  if (!row) throw notFound('找不到排名條');
  return toConfig(row);
}

export async function listRankingBars(): Promise<RankingBarConfig[]> {
  const rows = await db.select().from(rankingBars).orderBy(desc(rankingBars.updatedAt));
  return rows.map(toConfig);
}

export async function createRankingBar(staffId: number, assets: Assets, name = '姓名條') {
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(rankingBars).values({ id: `bar-${randomUUID()}`, name, ...assets }).returning();
    await writeAudit(tx, { staffId, action: 'ranking-bar.create', entityType: 'ranking-bar', entityId: row!.id, summary: '新增排名條' });
    return toConfig(row!);
  });
}

export async function updateRankingBar(staffId: number, id: string, change: Partial<Pick<Row, 'name' | 'enabled' | 'staticPath' | 'animatedPath'>>) {
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(rankingBars).where(eq(rankingBars.id, id)).for('update');
    if (!before) throw notFound('找不到排名條');
    const [after] = await tx.update(rankingBars).set({ ...change, updatedAt: new Date() }).where(eq(rankingBars.id, id)).returning();
    await writeAudit(tx, {
      staffId, action: 'ranking-bar.update', entityType: 'ranking-bar', entityId: id,
      summary: '更新排名條', payload: { before, after },
    });
    return { before, bar: toConfig(after!) };
  });
}

export async function ownedRankingBars(userId: number): Promise<RankingBarConfig[]> {
  const rows = await db.select({ bar: rankingBars }).from(userRankingBars)
    .innerJoin(rankingBars, eq(userRankingBars.barId, rankingBars.id))
    .where(eq(userRankingBars.userId, userId)).orderBy(asc(userRankingBars.grantedAt));
  return rows.map(({ bar }) => toConfig(bar));
}

export async function rankingBarRecipients(id: string): Promise<RankingBarRecipient[]> {
  await getRankingBar(id);
  const rows = await db.select({ userId: users.id, memberNo: users.memberNo, displayName: users.displayName, grantedAt: userRankingBars.grantedAt })
    .from(userRankingBars).innerJoin(users, eq(users.id, userRankingBars.userId))
    .where(eq(userRankingBars.barId, id)).orderBy(asc(userRankingBars.grantedAt));
  return rows.map((row) => ({ ...row, grantedAt: row.grantedAt.toISOString() }));
}

export async function grantRankingBar(staffId: number, id: string, userId: number, revoke = false) {
  await db.transaction(async (tx) => {
    const [bar] = await tx.select().from(rankingBars).where(eq(rankingBars.id, id)).for('update');
    if (!bar) throw notFound('找不到排名條');
    if (!revoke && !bar.enabled) throw badRequest('請先啟用排名條再發送');
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
    if (!user) throw notFound('找不到這位會員');
    const condition = and(eq(userRankingBars.userId, userId), eq(userRankingBars.barId, id));
    const changed = revoke
      ? await tx.delete(userRankingBars).where(condition).returning()
      : await tx.insert(userRankingBars).values({ userId, barId: id, grantedBy: staffId }).onConflictDoNothing().returning();
    if (revoke && user.equippedRankingBarId === id) await tx.update(users).set({ equippedRankingBarId: null }).where(eq(users.id, userId));
    if (changed.length) await writeAudit(tx, {
      staffId, action: revoke ? 'ranking-bar.revoke' : 'ranking-bar.grant', entityType: 'ranking-bar', entityId: id,
      summary: `${revoke ? '收回' : '發送'}排名條：${user.memberNo} ${user.displayName}`, payload: { userId },
    });
  });
}

export async function equipRankingBar(userId: number, barId: string | null) {
  return db.transaction(async (tx) => {
    if (barId) {
      const [bar] = await tx.select().from(rankingBars).where(eq(rankingBars.id, barId)).for('update');
      if (!bar?.enabled) throw badRequest('這個排名條目前無法配戴');
      const [grant] = await tx.select().from(userRankingBars).where(and(eq(userRankingBars.userId, userId), eq(userRankingBars.barId, barId)));
      if (!grant) throw badRequest('還沒取得這個排名條');
    }
    const [user] = await tx.update(users).set({ equippedRankingBarId: barId }).where(eq(users.id, userId)).returning();
    if (!user) throw notFound('找不到這位會員');
    return user;
  });
}

/** 已配戴、仍擁有、且啟用中的排名條 */
export async function wornRankingBars(userIds: number[]) {
  const shown = new Map<number, RankingBarImage>();
  if (!userIds.length) return shown;
  const rows = await db.select({ userId: users.id, bar: rankingBars }).from(users)
    .innerJoin(userRankingBars, and(eq(users.id, userRankingBars.userId), eq(users.equippedRankingBarId, userRankingBars.barId)))
    .innerJoin(rankingBars, and(eq(rankingBars.id, userRankingBars.barId), eq(rankingBars.enabled, true)))
    .where(inArray(users.id, userIds));
  for (const row of rows) shown.set(row.userId, toImage(row.bar));
  return shown;
}

/** 鎖定裝飾，與發送及配戴操作序列化；交易成功後才清除圖片。 */
export async function deleteRankingBar(staffId: number, id: string) {
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(rankingBars).where(eq(rankingBars.id, id)).for('update');
    if (!before) throw notFound('找不到排名條');
    const [product] = await tx.select({ id: products.id }).from(products).where(eq(products.rankingBarId, id)).limit(1);
    if (product) throw badRequest('此裝飾正在使用中，請先移除積分兌換');
    await tx.update(users).set({ equippedRankingBarId: null }).where(eq(users.equippedRankingBarId, id));
    await tx.delete(rankingBars).where(eq(rankingBars.id, id));
    await writeAudit(tx, { staffId, action: 'ranking-bar.delete', entityType: 'ranking-bar', entityId: id,
      summary: '刪除排名條', payload: { before } });
    return before;
  });
}
