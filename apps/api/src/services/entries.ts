import { seatStatusForNewEntry, waitlistPromotions } from '@funplanet/domain';
import { isTeamFormat, DEFAULT_TEAM_SIZE, lifeName, type CheckInResult } from '@funplanet/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { db, type Tx } from '../db/client.js';
import { entries, events, eventSquads, users } from '../db/schema.js';
import { badRequest, conflict, forbidden, notFound } from '../http.js';
import { eventSeats, isRegistrationOpen, lockEvent, toEntryState } from './events.js';
import { createNotifications, sendPush, type NotificationInput } from './notify.js';

type EventRow = typeof events.$inferSelect;

const BEFORE_START: EventRow['state'][] = ['registration', 'check_in'];

/** 依目前名額把候補轉正取，回傳要推播的通知 */
export async function applyPromotions(tx: Tx, event: EventRow): Promise<NotificationInput[]> {
  if (!BEFORE_START.includes(event.state)) return [];
  const rows = await tx.select().from(entries).where(eq(entries.eventId, event.id));
  const ids = waitlistPromotions(rows.map(toEntryState), eventSeats(event));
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

type EntryRow = typeof entries.$inferSelect;

/**
 * 這位選手下一筆報名用第幾條命。取最小的空號；同號的已取消報名先刪掉，讓唯一索引成立。
 * 已達上限（預設為賽事的買命上限）時回傳 null。
 */
export async function claimLife(tx: Tx, event: EventRow, rows: EntryRow[], userId: number, limit = event.formatOptions.maxEntries): Promise<number | null> {
  const mine = rows.filter((r) => r.userId === userId);
  const active = new Set(mine.filter((r) => r.status !== 'cancelled').map((r) => r.life));
  if (active.size >= limit) return null;
  let life = 1;
  while (active.has(life)) life++;
  const stale = mine.find((r) => r.life === life);
  if (stale) await tx.delete(entries).where(eq(entries.id, stale.id));
  return life;
}

export async function register(eventId: number, userId: number) {
  const pushes = await db.transaction(async (tx) => {
    const event = await lockEvent(tx, eventId);
    if (!isRegistrationOpen(event)) throw badRequest('這場賽事目前不開放報名');
    const [user] = await tx.select().from(users).where(eq(users.id, userId));
    if (!user) throw notFound('找不到會員資料');
    if (!user.profileCompletedAt) throw badRequest('請先填寫選手資料再報名');

    const rows = await tx.select().from(entries).where(eq(entries.eventId, eventId));
    // 團體賽的買命由隊長整隊再報名，選手自己只能報名一次
    const team = isTeamFormat(event.format);
    const life = await claimLife(tx, event, rows, userId, team ? 1 : event.formatOptions.maxEntries);
    if (life === null) {
      if (team && event.formatOptions.maxEntries > 1) throw conflict('你已經報名這場賽事；要再報名一次，請隊長在隊伍裡整隊再報名');
      throw conflict(event.formatOptions.maxEntries > 1 ? `這場每人最多報名 ${event.formatOptions.maxEntries} 次` : '你已經報名這場賽事');
    }

    const confirmed = rows.filter((r) => r.status === 'confirmed').length;
    await tx.insert(entries).values({
      eventId,
      userId,
      teamId: user.teamId,
      life,
      status: seatStatusForNewEntry(confirmed, eventSeats(event)),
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
      .set({ status: 'cancelled', cancelledAt: new Date(), checkedInAt: null, reserved: false, squadId: null })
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
    const life = await claimLife(tx, event, rows, userId);
    if (life === null) {
      throw conflict(event.formatOptions.maxEntries > 1 ? `這位選手已報名 ${event.formatOptions.maxEntries} 次，達到上限` : '這位選手已經報名');
    }
    const confirmed = rows.filter((r) => r.status === 'confirmed').length;
    const status = reserved ? 'confirmed' : seatStatusForNewEntry(confirmed, eventSeats(event));
    await tx.insert(entries).values({ eventId, userId, teamId: user.teamId, life, status, reserved: reserved && status === 'confirmed' });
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

const isActive = (e: EntryRow) => e.status === 'confirmed' || e.status === 'waitlisted';

async function markCheckedIn(tx: Tx, list: EntryRow[], staffId: number, name: string, memberNo: string): Promise<CheckInResult> {
  const active = list.filter(isActive);
  if (active.length === 0) throw badRequest('這筆報名已取消或記為未到');
  const pending = active.filter((e) => e.checkedInAt === null);
  if (pending.length) {
    await tx
      .update(entries)
      .set({ checkedInAt: new Date(), checkedInBy: staffId })
      .where(inArray(entries.id, pending.map((e) => e.id)));
  }
  const first = pending[0] ?? active[0]!;
  return {
    entryId: first.id,
    name,
    memberNo,
    status: active.some((e) => e.status === 'confirmed') ? 'confirmed' : 'waitlisted',
    alreadyCheckedIn: pending.length === 0,
    checkedInCount: pending.length,
  };
}

export async function checkInByUser(eventId: number, userId: number, staffId: number): Promise<CheckInResult> {
  return db.transaction(async (tx) => {
    const event = await lockEvent(tx, eventId);
    if (!BEFORE_START.includes(event.state)) throw badRequest('這場賽事目前不開放報到');
    const rows = await tx
      .select({ entry: entries, name: users.displayName, memberNo: users.memberNo })
      .from(entries)
      .innerJoin(users, eq(entries.userId, users.id))
      .where(and(eq(entries.eventId, eventId), eq(entries.userId, userId)));
    if (rows.length === 0) throw notFound('這位選手沒有報名本場賽事');
    return markCheckedIn(
      tx,
      rows.map((r) => r.entry),
      staffId,
      rows[0]!.name,
      rows[0]!.memberNo,
    );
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
    return markCheckedIn(tx, [row.entry], staffId, lifeName(row.name, row.entry.life), row.memberNo);
  });
}

async function squadEntries(tx: Tx, eventId: number, squadId: number): Promise<EntryRow[]> {
  const event = await lockEvent(tx, eventId);
  if (!isTeamFormat(event.format)) throw badRequest('這場不是團體賽');
  if (!BEFORE_START.includes(event.state)) throw badRequest('這場賽事目前不開放報到');
  const [squad] = await tx.select({ id: eventSquads.id }).from(eventSquads).where(and(eq(eventSquads.id, squadId), eq(eventSquads.eventId, eventId)));
  if (!squad) throw notFound('找不到這支隊伍');
  const rows = await tx.select().from(entries).where(and(eq(entries.squadId, squadId), inArray(entries.status, ['confirmed', 'waitlisted'])));
  if (rows.length === 0) throw badRequest('這隊還沒有隊員');
  return rows;
}

/** 團體賽整隊報到：隊上還沒報到的隊員一次全部報到；回傳這次報到了幾位 */
export async function checkInSquad(eventId: number, squadId: number, staffId: number): Promise<number> {
  return db.transaction(async (tx) => {
    const pending = (await squadEntries(tx, eventId, squadId)).filter((e) => e.checkedInAt === null);
    if (pending.length) {
      await tx
        .update(entries)
        .set({ checkedInAt: new Date(), checkedInBy: staffId })
        .where(inArray(entries.id, pending.map((e) => e.id)));
    }
    return pending.length;
  });
}

/** 團體賽整隊取消報到 */
export async function undoSquadCheckIn(eventId: number, squadId: number) {
  await db.transaction(async (tx) => {
    const rows = await squadEntries(tx, eventId, squadId);
    await tx
      .update(entries)
      .set({ checkedInAt: null, checkedInBy: null })
      .where(inArray(entries.id, rows.map((e) => e.id)));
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

/** 名額不能少於目前的正取人數；團體賽的名額是隊伍數，換算成人數再比 */
export async function assertSeatsFit(ex: Pick<Tx, 'select'>, eventId: number, next: Pick<EventRow, 'format' | 'capacity' | 'formatOptions'>) {
  const rows = await ex.select({ status: entries.status }).from(entries).where(eq(entries.eventId, eventId));
  const confirmed = rows.filter((r) => r.status === 'confirmed').length;
  const seats = eventSeats(next);
  if (seats >= confirmed) return;
  if (isTeamFormat(next.format)) {
    const size = next.formatOptions.teamSize ?? DEFAULT_TEAM_SIZE;
    throw badRequest(`目前已有 ${confirmed} 位正取，每隊 ${size} 人至少要 ${Math.ceil(confirmed / size)} 隊名額`);
  }
  throw badRequest(`目前已有 ${confirmed} 位正取，名額不可低於此數`);
}

/** 調整名額（或團體賽每隊人數）後立刻依序遞補 */
export async function updateCapacity(eventId: number, capacity: number) {
  const pushes = await db.transaction(async (tx) => {
    const event = await lockEvent(tx, eventId);
    if (event.rosterBuiltAt) throw badRequest('賽事已開始，無法調整名額');
    await assertSeatsFit(tx, eventId, { ...event, capacity });
    const [updated] = await tx.update(events).set({ capacity }).where(eq(events.id, eventId)).returning();
    return applyPromotions(tx, updated!);
  });
  await sendPush(pushes);
}
