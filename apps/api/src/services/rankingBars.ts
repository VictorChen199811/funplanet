import { randomUUID } from 'node:crypto';
import type { RankingBarConfig, RankingBarImage, RankingBarRecipient, WornRankingBar } from '@funplanet/shared';
import { and, asc, desc, eq, inArray, isNotNull, max, or } from 'drizzle-orm';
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
  if (!row) throw notFound('找不到背景版');
  return toConfig(row);
}

export async function listRankingBars(): Promise<RankingBarConfig[]> {
  const rows = await db.select().from(rankingBars).orderBy(desc(rankingBars.updatedAt));
  return rows.map(toConfig);
}

export async function createRankingBar(staffId: number, assets: Assets, name = '背景版') {
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(rankingBars).values({ id: `bar-${randomUUID()}`, name, ...assets }).returning();
    await writeAudit(tx, { staffId, action: 'ranking-bar.create', entityType: 'ranking-bar', entityId: row!.id, summary: '新增背景版' });
    return toConfig(row!);
  });
}

export async function updateRankingBar(staffId: number, id: string, change: Partial<Pick<Row, 'name' | 'enabled' | 'staticPath' | 'animatedPath'>>) {
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(rankingBars).where(eq(rankingBars.id, id)).for('update');
    if (!before) throw notFound('找不到背景版');
    const [after] = await tx.update(rankingBars).set({ ...change, updatedAt: new Date() }).where(eq(rankingBars.id, id)).returning();
    await writeAudit(tx, {
      staffId, action: 'ranking-bar.update', entityType: 'ranking-bar', entityId: id,
      summary: '更新背景版', payload: { before, after },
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
    if (!bar) throw notFound('找不到背景版');
    if (!revoke && !bar.enabled) throw badRequest('請先啟用背景版再發送');
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
    if (!user) throw notFound('找不到這位會員');
    const condition = and(eq(userRankingBars.userId, userId), eq(userRankingBars.barId, id));
    const changed = revoke
      ? await tx.delete(userRankingBars).where(condition).returning()
      : await tx.insert(userRankingBars).values({ userId, barId: id, grantedBy: staffId }).onConflictDoNothing().returning();
    if (revoke) await takeOffRankingBar(tx, id, userId);
    if (changed.length) await writeAudit(tx, {
      staffId, action: revoke ? 'ranking-bar.revoke' : 'ranking-bar.grant', entityType: 'ranking-bar', entityId: id,
      summary: `${revoke ? '收回' : '發送'}背景版：${user.memberNo} ${user.displayName}`, payload: { userId },
    });
  });
}

/** 只戴一條（或取下），同時結束輪播 */
export async function equipRankingBar(userId: number, barId: string | null) {
  return db.transaction(async (tx) => {
    if (barId) {
      const [bar] = await tx.select().from(rankingBars).where(eq(rankingBars.id, barId)).for('update');
      if (!bar?.enabled) throw badRequest('這個背景版目前無法配戴');
    }
    const [user] = await tx.update(users).set({ equippedRankingBarId: barId }).where(eq(users.id, userId)).returning();
    if (!user) throw notFound('找不到這位會員');
    if (barId) {
      const [grant] = await tx.select().from(userRankingBars).where(and(eq(userRankingBars.userId, userId), eq(userRankingBars.barId, barId)));
      if (!grant) throw badRequest('還沒取得這個背景版');
    }
    await tx.update(userRankingBars).set({ carouselPosition: null }).where(eq(userRankingBars.userId, userId));
    return user;
  });
}

/** 依順序輪播多條；空陣列等於取下。已在輪播裡的條被停用時可以留著，重新啟用後會繼續播 */
export async function setRankingBarCarousel(userId: number, barIds: string[]) {
  if (new Set(barIds).size !== barIds.length) throw badRequest('輪播裡有重複的背景版');
  return db.transaction(async (tx) => {
    // 和發送、刪除相同：先鎖背景版再鎖會員
    const bars = barIds.length ? await tx.select().from(rankingBars).where(inArray(rankingBars.id, barIds)).orderBy(asc(rankingBars.id)).for('update') : [];
    const [user] = await tx.update(users).set({ equippedRankingBarId: barIds[0] ?? null }).where(eq(users.id, userId)).returning();
    if (!user) throw notFound('找不到這位會員');
    const owned = await tx.select().from(userRankingBars).where(eq(userRankingBars.userId, userId));
    for (const id of barIds) {
      const grant = owned.find((row) => row.barId === id);
      if (!grant) throw badRequest('還沒取得這個背景版');
      if (grant.carouselPosition === null && !bars.find((bar) => bar.id === id)?.enabled) throw badRequest('這個背景版目前無法配戴');
    }
    await tx.update(userRankingBars).set({ carouselPosition: null }).where(eq(userRankingBars.userId, userId));
    for (const [position, id] of barIds.entries()) {
      await tx.update(userRankingBars).set({ carouselPosition: position }).where(and(eq(userRankingBars.userId, userId), eq(userRankingBars.barId, id)));
    }
    return user;
  });
}

/** 輪播中的背景版 id，依播放順序 */
export async function rankingBarCarousel(userId: number, ex: Executor = db): Promise<string[]> {
  const rows = await ex.select({ id: userRankingBars.barId }).from(userRankingBars)
    .where(and(eq(userRankingBars.userId, userId), isNotNull(userRankingBars.carouselPosition)))
    .orderBy(asc(userRankingBars.carouselPosition));
  return rows.map((row) => row.id);
}

/** 商城兌換到的背景版立即套用：正在輪播就接在最後，否則直接換上 */
export async function wearRedeemedRankingBar(tx: Executor, userId: number, barId: string) {
  const [last] = await tx.select({ position: max(userRankingBars.carouselPosition) }).from(userRankingBars).where(eq(userRankingBars.userId, userId));
  const position = last?.position ?? null;
  await tx.insert(userRankingBars).values({ userId, barId, carouselPosition: position === null ? null : position + 1 });
  if (position === null) await tx.update(users).set({ equippedRankingBarId: barId }).where(eq(users.id, userId));
}

/** 收回或刪除時呼叫：正戴著這條的人改戴輪播裡的下一條，沒有輪播就取下 */
export async function takeOffRankingBar(tx: Executor, barId: string, userId?: number) {
  const wearing = await tx.select({ id: users.id }).from(users)
    .where(and(eq(users.equippedRankingBarId, barId), userId === undefined ? undefined : eq(users.id, userId))).for('update');
  for (const { id } of wearing) {
    const next = (await rankingBarCarousel(id, tx)).find((other) => other !== barId) ?? null;
    await tx.update(users).set({ equippedRankingBarId: next }).where(eq(users.id, id));
  }
}

/** 已配戴、仍擁有、且啟用中的背景版，依輪播順序；沒有輪播時只有一條 */
async function wornRows(userIds: number[]) {
  const shown = new Map<number, Row[]>();
  if (!userIds.length) return shown;
  const rows = await db.select({ userId: users.id, bar: rankingBars }).from(users)
    .innerJoin(userRankingBars, and(eq(users.id, userRankingBars.userId), or(isNotNull(userRankingBars.carouselPosition), eq(users.equippedRankingBarId, userRankingBars.barId))))
    .innerJoin(rankingBars, and(eq(rankingBars.id, userRankingBars.barId), eq(rankingBars.enabled, true)))
    .where(inArray(users.id, userIds))
    .orderBy(asc(userRankingBars.carouselPosition));
  for (const row of rows) shown.set(row.userId, [...(shown.get(row.userId) ?? []), row.bar]);
  return shown;
}

export async function wornRankingBars(userIds: number[]) {
  const shown = new Map<number, WornRankingBar>();
  for (const [userId, [first, ...rest]] of await wornRows(userIds)) {
    shown.set(userId, { ...toImage(first!), ...(rest.length ? { carousel: rest.map(toImage) } : {}) });
  }
  return shown;
}

/** 選手簡介用：同 wornRankingBars 的順序，只給 id */
export async function wornRankingBarIds(userId: number): Promise<string[]> {
  return ((await wornRows([userId])).get(userId) ?? []).map((bar) => bar.id);
}

/** 鎖定裝飾，與發送及配戴操作序列化；交易成功後才清除圖片。 */
export async function deleteRankingBar(staffId: number, id: string) {
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(rankingBars).where(eq(rankingBars.id, id)).for('update');
    if (!before) throw notFound('找不到背景版');
    const [product] = await tx.select({ id: products.id }).from(products).where(eq(products.rankingBarId, id)).limit(1);
    if (product) throw badRequest('此裝飾正在使用中，請先移除積分兌換');
    await takeOffRankingBar(tx, id);
    await tx.delete(rankingBars).where(eq(rankingBars.id, id));
    await writeAudit(tx, { staffId, action: 'ranking-bar.delete', entityType: 'ranking-bar', entityId: id,
      summary: '刪除背景版', payload: { before } });
    return before;
  });
}
