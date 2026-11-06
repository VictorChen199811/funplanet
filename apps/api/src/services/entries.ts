import { seatStatusForNewEntry, waitlistPromotions } from '@funplanet/domain';
import type { CheckInResult } from '@funplanet/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { db, type Tx } from '../db/client.js';
import { entries, events, users } from '../db/schema.js';
import { badRequest, conflict, forbidden, notFound } from '../http.js';
import { isRegistrationOpen, lockEvent, toEntryState } from './events.js';
import { createNotifications, sendPush, type NotificationInput } from './notify.js';

type EventRow = typeof events.$inferSelect;

const BEFORE_START: EventRow['state'][] = ['registration', 'check_in'];

/** 依目前名額把候補轉正取，回傳要推播的通知 */
export async function applyPromotions(tx: Tx, event: EventRow): Promise<NotificationInput[]> {
  if (!BEFORE_START.includes(event.state)) return [];
  const rows = await tx.select().from(entries).where(eq(entries.eventId, event.id));
  const ids = waitlistPromotions(rows.map(toEntryState), event.capacity);
  if (ids.length === 0) return [];
  await tx.update(entries).set({ status: 'confirmed' }).where(inArray(entries.id, ids));
  const promoted = rows.filter((r) => ids.includes(r.id));
  const items = promoted.map((r) => ({
    userId: r.userId,
    title: '候補轉正取',
    body: `你在「${event.name}」已轉為正取，請準時到場報到。`,
    eventId: event.id,
  }));
  await createNotifications(tx, items);
  return items;
}

export async function register(eventId: number, userId: number) {
  const pushes = await db.transaction(async (tx) => {
    const event = await lockEvent(tx, eventId);
    if (!isRegistrationOpen(event)) throw badRequest('這場賽事目前不開放報名');
    const [user] = await tx.select().from(users).where(eq(users.id, userId));
    if (!user) throw notFound('找不到會員資料');
    if (!user.profileCompletedAt) throw badRequest('請先填寫選手資料再報名');

    const rows = await tx.select().from(entries).where(eq(entries.eventId, eventId));
    const existing = rows.find((r) => r.userId === userId);
    if (existing && existing.status !== 'cancelled') throw conflict('你已經報名這場賽事');
    if (existing) await tx.delete(entries).where(eq(entries.id, existing.id));

    const confirmed = rows.filter((r) => r.status === 'confirmed').length;
    await tx.insert(entries).values({
      eventId,
      userId,
      teamId: user.teamId,
      status: seatStatusForNewEntry(confirmed, event.capacity),
    });
    return [] as NotificationInput[];
  });
  await sendPush(pushes);
}

export async function cancelEntry(entryId: number, actor: { userId?: number; staff?: boolean }) {
  const pushes = await db.transaction(async (tx) => {
    const [entry] = await tx.select().from(entries).where(eq(entries.id, entryId));
    if (!entry) throw notFound('找不到這筆報名');
    if (!actor.staff && entry.userId !== actor.userId) throw forbidden();
    const event = await lockEvent(tx, entry.eventId);
    if (!BEFORE_START.includes(event.state)) throw badRequest('賽事已開始，無法取消報名');
    if (entry.status === 'cancelled') return [];
    await tx
      .update(entries)
      .set({ status: 'cancelled', cancelledAt: new Date(), checkedInAt: null, reserved: false })
      .where(eq(entries.id, entryId));
    return applyPromotions(tx, event);
  });
  await sendPush(pushes);
}

export async function staffAddEntry(eventId: number, userId: number, reserved: boolean) {
  await db.transaction(async (tx) => {
    const event = await lockEvent(tx, eventId);
    if (!BEFORE_START.includes(event.state) && event.state !== 'draft') throw badRequest('賽事已開始，無法再加入選手');
    const [user] = await tx.select().from(users).where(eq(users.id, userId));
    if (!user) throw notFound('找不到這位選手');
    const rows = await tx.select().from(entries).where(eq(entries.eventId, eventId));
    const existing = rows.find((r) => r.userId === userId);
    if (existing && existing.status !== 'cancelled') throw conflict('這位選手已經報名');
    if (existing) await tx.delete(entries).where(eq(entries.id, existing.id));
    const confirmed = rows.filter((r) => r.status === 'confirmed').length;
    const status = reserved ? 'confirmed' : seatStatusForNewEntry(confirmed, event.capacity);
    await tx.insert(entries).values({ eventId, userId, teamId: user.teamId, status, reserved: reserved && status === 'confirmed' });
  });
}

export async function setReserved(entryId: number, reserved: boolean) {
  await db.transaction(async (tx) => {
    const [entry] = await tx.select().from(entries).where(eq(entries.id, entryId));
    if (!entry) throw notFound('找不到這筆報名');
    const event = await lockEvent(tx, entry.eventId);
    if (!BEFORE_START.includes(event.state)) throw badRequest('賽事已開始，無法調整保留席位');
    if (entry.status !== 'confirmed') throw badRequest('只有正取選手可以保留席位');
    await tx.update(entries).set({ reserved }).where(eq(entries.id, entryId));
  });
}

async function markCheckedIn(tx: Tx, entry: typeof entries.$inferSelect, staffId: number, name: string, memberNo: string): Promise<CheckInResult> {
  if (entry.status !== 'confirmed' && entry.status !== 'waitlisted') throw badRequest('這筆報名已取消或記為未到');
  const already = entry.checkedInAt !== null;
  if (!already) {
    await tx.update(entries).set({ checkedInAt: new Date(), checkedInBy: staffId }).where(eq(entries.id, entry.id));
  }
  return { entryId: entry.id, name, memberNo, status: entry.status, alreadyCheckedIn: already };
}

export async function checkInByUser(eventId: number, userId: number, staffId: number): Promise<CheckInResult> {
  return db.transaction(async (tx) => {
    const event = await lockEvent(tx, eventId);
    if (!BEFORE_START.includes(event.state)) throw badRequest('這場賽事目前不開放報到');
    const [row] = await tx
      .select({ entry: entries, name: users.displayName, memberNo: users.memberNo })
      .from(entries)
      .innerJoin(users, eq(entries.userId, users.id))
      .where(and(eq(entries.eventId, eventId), eq(entries.userId, userId)));
    if (!row) throw notFound('這位選手沒有報名本場賽事');
    return markCheckedIn(tx, row.entry, staffId, row.name, row.memberNo);
  });
}

export async function checkInByEntry(entryId: number, staffId: number): Promise<CheckInResult> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({ entry: entries, name: users.displayName, memberNo: users.memberNo })
      .from(entries)
      .innerJoin(users, eq(entries.userId, users.id))
      .where(eq(entries.id, entryId));
    if (!row) throw notFound('找不到這筆報名');
    const event = await lockEvent(tx, row.entry.eventId);
    if (!BEFORE_START.includes(event.state)) throw badRequest('這場賽事目前不開放報到');
    return markCheckedIn(tx, row.entry, staffId, row.name, row.memberNo);
  });
}

export async function undoCheckIn(entryId: number) {
  await db.transaction(async (tx) => {
    const [entry] = await tx.select().from(entries).where(eq(entries.id, entryId));
    if (!entry) throw notFound('找不到這筆報名');
    const event = await lockEvent(tx, entry.eventId);
    if (!BEFORE_START.includes(event.state)) throw badRequest('賽事已開始，無法取消報到');
    await tx.update(entries).set({ checkedInAt: null, checkedInBy: null }).where(eq(entries.id, entryId));
  });
}

/** 調整名額後立刻依序遞補 */
export async function updateCapacity(eventId: number, capacity: number) {
  const pushes = await db.transaction(async (tx) => {
    const event = await lockEvent(tx, eventId);
    if (event.rosterBuiltAt) throw badRequest('賽事已開始，無法調整名額');
    const rows = await tx.select().from(entries).where(eq(entries.eventId, eventId));
    const confirmed = rows.filter((r) => r.status === 'confirmed').length;
    if (capacity < confirmed) throw badRequest(`目前已有 ${confirmed} 位正取，名額不可低於此數`);
    const [updated] = await tx.update(events).set({ capacity }).where(eq(events.id, eventId)).returning();
    return applyPromotions(tx, updated!);
  });
  await sendPush(pushes);
}
