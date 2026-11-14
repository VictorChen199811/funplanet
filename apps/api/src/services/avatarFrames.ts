import { randomUUID } from 'node:crypto';
import { BUILTIN_AVATAR_FRAMES, type AvatarFrameConfig, type AvatarFrameRecipient } from '@funplanet/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { db, type Executor } from '../db/client.js';
import { products, avatarFrames, userAvatarFrames, users } from '../db/schema.js';
import { badRequest, notFound } from '../http.js';
import { writeAudit } from './audit.js';

type Row = typeof avatarFrames.$inferSelect;
function toConfig(id: string, row?: Row): AvatarFrameConfig {
  const builtin = BUILTIN_AVATAR_FRAMES.find((frame) => frame.id === id);
  if (!builtin && (!row?.name || !row.staticPath)) throw notFound('找不到頭像框');
  return {
    id, name: builtin?.name ?? row!.name!, kind: builtin?.kind ?? 'custom',
    enabled: row?.enabled ?? true,
    custom: Boolean(row?.staticPath),
    staticUrl: row?.staticPath ? `/uploads/${row.staticPath}` : builtin!.staticUrl,
    animatedUrl: row?.staticPath ? (row.animatedPath ? `/uploads/${row.animatedPath}` : null) : builtin!.animatedUrl,
    updatedAt: row?.updatedAt.toISOString() ?? null,
  };
}
export async function getAvatarFrame(id: string, ex: Executor = db) {
  const [row] = await ex.select().from(avatarFrames).where(eq(avatarFrames.id, id));
  return toConfig(id, row);
}
export async function listAvatarFrames(): Promise<AvatarFrameConfig[]> {
  const rows = new Map((await db.select().from(avatarFrames).orderBy(asc(avatarFrames.updatedAt))).map((row) => [row.id, row]));
  return [...BUILTIN_AVATAR_FRAMES.map((frame) => toConfig(frame.id, rows.get(frame.id))),
    ...Array.from(rows.values()).filter((row) => row.name !== null).map((row) => toConfig(row.id, row))];
}
export async function createAvatarFrame(staffId: number, name: string, assets: Pick<Row, 'staticPath' | 'animatedPath'>) {
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(avatarFrames).values({ id: `custom-${randomUUID()}`, name, ...assets }).returning();
    await writeAudit(tx, { staffId, action: 'avatar-frame.create', entityType: 'avatar-frame', entityId: row!.id, summary: `新增頭像框：${name}` });
    return toConfig(row!.id, row);
  });
}
export async function updateAvatarFrame(staffId: number, id: string, change: Partial<Pick<Row, 'enabled' | 'staticPath' | 'animatedPath' | 'name'>>) {
  await getAvatarFrame(id);
  return db.transaction(async (tx) => {
    await tx.insert(avatarFrames).values({ id }).onConflictDoNothing();
    const [before] = await tx.select().from(avatarFrames).where(eq(avatarFrames.id, id)).for('update');
    if (before!.name && change.staticPath === null) throw badRequest('自訂頭像框沒有內建圖片，請更換圖片或停用');
    if (!before!.name && change.name !== undefined) throw badRequest('內建頭像框不能改名');
    const [after] = await tx.update(avatarFrames).set({ ...change, updatedAt: new Date() }).where(eq(avatarFrames.id, id)).returning();
    await writeAudit(tx, { staffId, action: 'avatar-frame.update', entityType: 'avatar-frame', entityId: id,
      summary: `更新頭像框：${toConfig(id, after).name}`, payload: { before, after } });
    return { before: before!, frame: toConfig(id, after) };
  });
}
export async function ownedAvatarFrames(userId: number): Promise<AvatarFrameConfig[]> {
  const rows = await db.select({ frame: avatarFrames }).from(userAvatarFrames)
    .innerJoin(avatarFrames, eq(userAvatarFrames.frameId, avatarFrames.id))
    .where(eq(userAvatarFrames.userId, userId)).orderBy(asc(userAvatarFrames.grantedAt));
  return rows.map(({ frame }) => toConfig(frame.id, frame));
}
export async function avatarFrameRecipients(id: string): Promise<AvatarFrameRecipient[]> {
  if ((await getAvatarFrame(id)).kind !== 'custom') throw badRequest('只有自訂頭像框可以發送');
  const rows = await db.select({ userId: users.id, memberNo: users.memberNo, displayName: users.displayName, grantedAt: userAvatarFrames.grantedAt })
    .from(userAvatarFrames).innerJoin(users, eq(users.id, userAvatarFrames.userId))
    .where(eq(userAvatarFrames.frameId, id)).orderBy(asc(userAvatarFrames.grantedAt));
  return rows.map((row) => ({ ...row, grantedAt: row.grantedAt.toISOString() }));
}
export async function grantAvatarFrame(staffId: number, id: string, userId: number, revoke = false) {
  await db.transaction(async (tx) => {
    const [frame] = await tx.select().from(avatarFrames).where(eq(avatarFrames.id, id)).for('update');
    if (!frame?.name) throw badRequest('只有自訂頭像框可以發送或收回');
    if (!revoke && !frame.enabled) throw badRequest('請先啟用頭像框再發送');
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
    if (!user) throw notFound('找不到這位會員');
    const condition = and(eq(userAvatarFrames.userId, userId), eq(userAvatarFrames.frameId, id));
    const changed = revoke
      ? await tx.delete(userAvatarFrames).where(condition).returning()
      : await tx.insert(userAvatarFrames).values({ userId, frameId: id, grantedBy: staffId }).onConflictDoNothing().returning();
    if (revoke && user.equippedFrameId === id) await tx.update(users).set({ equippedFrameId: null }).where(eq(users.id, userId));
    if (changed.length) await writeAudit(tx, { staffId, action: revoke ? 'avatar-frame.revoke' : 'avatar-frame.grant', entityType: 'avatar-frame', entityId: id,
      summary: `${revoke ? '收回' : '發送'}「${frame.name}」：${user.memberNo} ${user.displayName}`, payload: { userId } });
  });
}
export async function equipAvatarFrame(userId: number, frameId: string | null) {
  return db.transaction(async (tx) => {
    if (frameId) {
      const [frame] = await tx.select().from(avatarFrames).where(eq(avatarFrames.id, frameId)).for('update');
      if (!frame?.name || !frame.enabled) throw badRequest('這個頭像框目前無法配戴');
      const [grant] = await tx.select().from(userAvatarFrames).where(and(eq(userAvatarFrames.userId, userId), eq(userAvatarFrames.frameId, frameId)));
      if (!grant) throw badRequest('尚未取得這個頭像框');
    }
    const [user] = await tx.update(users).set({ equippedFrameId: frameId }).where(eq(users.id, userId)).returning();
    if (!user) throw notFound('找不到這位會員');
    return user;
  });
}
export async function wornCustomFrameIds(userIds: number[]) {
  if (!userIds.length) return new Map<number, string>();
  const rows = await db.select({ userId: users.id, frameId: avatarFrames.id }).from(users)
    .innerJoin(userAvatarFrames, and(eq(users.id, userAvatarFrames.userId), eq(users.equippedFrameId, userAvatarFrames.frameId)))
    .innerJoin(avatarFrames, and(eq(avatarFrames.id, userAvatarFrames.frameId), eq(avatarFrames.enabled, true)))
    .where(inArray(users.id, userIds));
  return new Map(rows.map((row) => [row.userId, row.frameId]));
}

/** 鎖定裝飾，與發送及配戴操作序列化；交易成功後才清除圖片。 */
export async function deleteAvatarFrame(staffId: number, id: string) {
  return db.transaction(async (tx) => {
    if (BUILTIN_AVATAR_FRAMES.some((frame) => frame.id === id)) throw badRequest('內建頭像框不能刪除');
    const [before] = await tx.select().from(avatarFrames).where(eq(avatarFrames.id, id)).for('update');
    if (!before) throw notFound('找不到頭像框');
    const [product] = await tx.select({ id: products.id }).from(products).where(eq(products.avatarFrameId, id)).limit(1);
    if (product) throw badRequest('此裝飾正在使用中，請先移除積分兌換');
    await tx.update(users).set({ equippedFrameId: null }).where(eq(users.equippedFrameId, id));
    await tx.delete(avatarFrames).where(eq(avatarFrames.id, id));
    await writeAudit(tx, { staffId, action: 'avatar-frame.delete', entityType: 'avatar-frame', entityId: id,
      summary: '刪除頭像框', payload: { before } });
    return before;
  });
}
