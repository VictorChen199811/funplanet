import { randomUUID } from 'node:crypto';
import { customTitleRef, type CustomTitleConfig, type CustomTitleRecipient, type UploadedTitleRef } from '@funplanet/shared';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { db, type Executor } from '../db/client.js';
import { products, customTitles, userCustomTitles, users } from '../db/schema.js';
import { badRequest, notFound } from '../http.js';
import { writeAudit } from './audit.js';

type Row = typeof customTitles.$inferSelect;
type Assets = Pick<Row, 'staticPath' | 'animatedPath'>;

function toConfig(row: Row): CustomTitleConfig {
  return {
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    staticUrl: `/uploads/${row.staticPath}`,
    animatedUrl: row.animatedPath ? `/uploads/${row.animatedPath}` : null,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getCustomTitle(id: string, ex: Executor = db) {
  const [row] = await ex.select().from(customTitles).where(eq(customTitles.id, id));
  if (!row) throw notFound('找不到稱號');
  return toConfig(row);
}

export async function listCustomTitles(): Promise<CustomTitleConfig[]> {
  const rows = await db.select().from(customTitles).orderBy(desc(customTitles.updatedAt));
  return rows.map(toConfig);
}

export async function createCustomTitle(staffId: number, assets: Assets, name = '自訂稱號') {
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(customTitles).values({ id: `title-${randomUUID()}`, name, ...assets }).returning();
    await writeAudit(tx, { staffId, action: 'custom-title.create', entityType: 'custom-title', entityId: row!.id, summary: '新增稱號' });
    return toConfig(row!);
  });
}

export async function updateCustomTitle(staffId: number, id: string, change: Partial<Pick<Row, 'name' | 'enabled' | 'staticPath' | 'animatedPath'>>) {
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(customTitles).where(eq(customTitles.id, id)).for('update');
    if (!before) throw notFound('找不到稱號');
    const [after] = await tx.update(customTitles).set({ ...change, updatedAt: new Date() }).where(eq(customTitles.id, id)).returning();
    await writeAudit(tx, {
      staffId, action: 'custom-title.update', entityType: 'custom-title', entityId: id,
      summary: '更新稱號', payload: { before, after },
    });
    return { before, title: toConfig(after!) };
  });
}

export async function ownedCustomTitles(userId: number): Promise<CustomTitleConfig[]> {
  const rows = await db.select({ title: customTitles }).from(userCustomTitles)
    .innerJoin(customTitles, eq(userCustomTitles.titleId, customTitles.id))
    .where(eq(userCustomTitles.userId, userId)).orderBy(asc(userCustomTitles.grantedAt));
  return rows.map(({ title }) => toConfig(title));
}

export async function customTitleRecipients(id: string): Promise<CustomTitleRecipient[]> {
  await getCustomTitle(id);
  const rows = await db.select({ userId: users.id, memberNo: users.memberNo, displayName: users.displayName, grantedAt: userCustomTitles.grantedAt })
    .from(userCustomTitles).innerJoin(users, eq(users.id, userCustomTitles.userId))
    .where(eq(userCustomTitles.titleId, id)).orderBy(asc(userCustomTitles.grantedAt));
  return rows.map((row) => ({ ...row, grantedAt: row.grantedAt.toISOString() }));
}

export async function grantCustomTitle(staffId: number, id: string, userId: number, revoke = false) {
  await db.transaction(async (tx) => {
    const [title] = await tx.select().from(customTitles).where(eq(customTitles.id, id)).for('update');
    if (!title) throw notFound('找不到稱號');
    if (!revoke && !title.enabled) throw badRequest('請先啟用稱號再發送');
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
    if (!user) throw notFound('找不到這位會員');
    const condition = and(eq(userCustomTitles.userId, userId), eq(userCustomTitles.titleId, id));
    const changed = revoke
      ? await tx.delete(userCustomTitles).where(condition).returning()
      : await tx.insert(userCustomTitles).values({ userId, titleId: id, grantedBy: staffId }).onConflictDoNothing().returning();
    if (revoke && user.equippedDecorationTitleId === id) await tx.update(users).set({ equippedDecorationTitleId: null }).where(eq(users.id, userId));
    if (changed.length) await writeAudit(tx, {
      staffId, action: revoke ? 'custom-title.revoke' : 'custom-title.grant', entityType: 'custom-title', entityId: id,
      summary: `${revoke ? '收回' : '發送'}稱號：${user.memberNo} ${user.displayName}`, payload: { userId },
    });
  });
}

/** 配戴管理員稱號。與收回鎖定同一列，避免收回後仍配戴成功。 */
export async function equipGrantedTitle(userId: number, titleId: string) {
  return db.transaction(async (tx) => {
    const [title] = await tx.select().from(customTitles).where(eq(customTitles.id, titleId)).for('update');
    if (!title) throw badRequest('找不到這個稱號');
    if (!title.enabled) throw badRequest('這個稱號目前無法配戴');
    const [grant] = await tx.select().from(userCustomTitles).where(and(eq(userCustomTitles.userId, userId), eq(userCustomTitles.titleId, titleId)));
    if (!grant) throw badRequest('還沒取得這個稱號');
    const [user] = await tx.update(users).set({ equippedDecorationTitleId: titleId }).where(eq(users.id, userId)).returning();
    if (!user) throw notFound('找不到這位會員');
    return user;
  });
}

/** 已配戴、仍擁有、且啟用中的管理員稱號 */
export async function wornCustomTitleRefs(wearing: { userId: number; titleId: string }[]): Promise<Map<number, UploadedTitleRef>> {
  const shown = new Map<number, UploadedTitleRef>();
  if (!wearing.length) return shown;
  const rows = await db.select({ userId: userCustomTitles.userId, title: customTitles }).from(userCustomTitles)
    .innerJoin(customTitles, and(eq(customTitles.id, userCustomTitles.titleId), eq(customTitles.enabled, true)))
    .where(inArray(userCustomTitles.userId, wearing.map((row) => row.userId)));
  const wanted = new Set(wearing.map((row) => `${row.userId}:${row.titleId}`));
  for (const row of rows) {
    if (wanted.has(`${row.userId}:${row.title.id}`)) shown.set(row.userId, customTitleRef(toConfig(row.title)));
  }
  return shown;
}

/** 鎖定裝飾，與發送及配戴操作序列化；交易成功後才清除圖片。 */
export async function deleteCustomTitle(staffId: number, id: string) {
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(customTitles).where(eq(customTitles.id, id)).for('update');
    if (!before) throw notFound('找不到稱號');
    const [product] = await tx.select({ id: products.id }).from(products).where(eq(products.customTitleId, id)).limit(1);
    if (product) throw badRequest('此裝飾正在使用中，請先移除積分兌換');
    await tx.update(users).set({ equippedDecorationTitleId: null }).where(eq(users.equippedDecorationTitleId, id));
    await tx.delete(customTitles).where(eq(customTitles.id, id));
    await writeAudit(tx, { staffId, action: 'custom-title.delete', entityType: 'custom-title', entityId: id,
      summary: '刪除稱號', payload: { before } });
    return before;
  });
}
