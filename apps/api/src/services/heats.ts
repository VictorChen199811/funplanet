import { decideLock, heatPlan, type HeatResult, type HeatSeat } from '@funplanet/domain';
import { DEFAULT_HEAT_ADVANCE, DEFAULT_HEAT_SIZE, heatLabel, type HeatDetail, type HeatView, type MatchStatus } from '@funplanet/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { StaffUser } from '../auth/session.js';
import { db, type Executor, type Tx } from '../db/client.js';
import { entries, events, heatLanes, heats, users } from '../db/schema.js';
import { badRequest, conflict, forbidden, notFound } from '../http.js';
import { playerViews, requireRunning, staffNames } from './matches.js';
import { createNotifications, sendPush, type NotificationInput } from './notify.js';

type EventRow = typeof events.$inferSelect;
type HeatRow = typeof heats.$inferSelect;
type LaneRow = typeof heatLanes.$inferSelect;
export interface LoadedHeat extends HeatRow {
  lanes: LaneRow[];
}

const sourceOf = (seat: HeatSeat) => ('place' in seat ? seat : null);

function heatStatus(h: Pick<HeatRow, 'lockedByStaffId' | 'completedAt'>, lanes: LaneRow[]): MatchStatus {
  if (h.completedAt !== null) return 'done';
  if (h.lockedByStaffId !== null) return 'live';
  return lanes.every((l) => l.entryId !== null) ? 'ready' : 'pending';
}

/** 開賽：依設定排出整棵晉級樹，第 1 輪直接放入選手 */
export async function createHeats(tx: Tx, event: EventRow, participants: number[]) {
  const opts = event.formatOptions;
  const plan = heatPlan(participants, {
    size: opts.heatSize ?? DEFAULT_HEAT_SIZE,
    advance: opts.heatAdvance ?? DEFAULT_HEAT_ADVANCE,
    seeding: opts.seeding,
  });
  for (const h of plan) {
    const filled = h.seats.every((s) => 'entryId' in s);
    const [row] = await tx
      .insert(heats)
      .values({ eventId: event.id, round: h.round, slot: h.slot, final: h.final, advance: h.advance, seats: h.seats, status: filled ? 'ready' : 'pending' })
      .returning({ id: heats.id });
    await tx.insert(heatLanes).values(h.seats.map((s, i) => ({ heatId: row!.id, lane: i + 1, entryId: 'entryId' in s ? s.entryId : null })));
  }
}

export async function loadHeats(ex: Executor, eventId: number): Promise<LoadedHeat[]> {
  const rows = await ex.select().from(heats).where(eq(heats.eventId, eventId)).orderBy(asc(heats.round), asc(heats.slot));
  if (rows.length === 0) return [];
  const lanes = await ex
    .select()
    .from(heatLanes)
    .where(inArray(heatLanes.heatId, rows.map((h) => h.id)))
    .orderBy(asc(heatLanes.lane));
  return rows.map((h) => ({ ...h, lanes: lanes.filter((l) => l.heatId === h.id) }));
}

/** 依來源組的結果重新填入後續各組的選手；來源還沒完賽的位置清空 */
async function refillDownstream(tx: Tx, eventId: number) {
  const all = await loadHeats(tx, eventId);
  const at = (round: number, slot: number) => all.find((h) => h.round === round && h.slot === slot);
  for (const h of all) {
    if (h.round === 1 || h.completedAt !== null) continue;
    const lanes = h.lanes.map((lane) => {
      const src = sourceOf(h.seats[lane.lane - 1]!);
      const from = src && at(src.round, src.slot);
      const entryId = from && from.completedAt !== null ? (from.lanes.find((l) => l.place === src.place)?.entryId ?? null) : null;
      return { ...lane, entryId };
    });
    for (const lane of lanes) {
      const before = h.lanes.find((l) => l.id === lane.id)!;
      if (before.entryId !== lane.entryId) await tx.update(heatLanes).set({ entryId: lane.entryId }).where(eq(heatLanes.id, lane.id));
    }
    const status = heatStatus(h, lanes);
    if (status !== h.status) await tx.update(heats).set({ status, updatedAt: new Date() }).where(eq(heats.id, h.id));
  }
}

function downstreamStarted(all: LoadedHeat[], h: HeatRow): boolean {
  return all.some(
    (d) => d.seats.some((s) => 'place' in s && s.round === h.round && s.slot === h.slot) && (d.lockedByStaffId !== null || d.completedAt !== null),
  );
}

function canCorrect(all: LoadedHeat[], h: HeatRow, staff: StaffUser): boolean {
  if (h.completedAt === null) return false;
  if (downstreamStarted(all, h)) return false;
  return staff.role === 'admin' || h.judgedByStaffId === staff.id;
}

export async function heatViews(rows: LoadedHeat[]): Promise<HeatView[]> {
  const [player, referees] = await Promise.all([
    playerViews(rows.flatMap((h) => h.lanes.map((l) => l.entryId))),
    staffNames(rows.flatMap((h) => [h.lockedByStaffId, h.judgedByStaffId])),
  ]);
  const at = (round: number, slot: number) => rows.find((h) => h.round === round && h.slot === slot);
  return rows.map((h) => ({
    id: h.id,
    round: h.round,
    slot: h.slot,
    final: h.final,
    advance: h.advance,
    status: h.status,
    refereeName: referees.get(h.lockedByStaffId ?? h.judgedByStaffId ?? -1) ?? null,
    lanes: h.lanes.map((l) => {
      const src = sourceOf(h.seats[l.lane - 1]!);
      const from = src && at(src.round, src.slot);
      return {
        lane: l.lane,
        player: player(l.entryId),
        source: src && from ? `${heatLabel(from)} 第 ${src.place} 名` : null,
        place: l.place,
        advanced: !h.final && l.place !== null && l.place <= h.advance,
      };
    }),
  }));
}

/** 結算用：各組依名次排好的選手 */
export function heatResults(rows: LoadedHeat[]): HeatResult[] {
  return rows.map((h) => ({
    round: h.round,
    final: h.final,
    advance: h.advance,
    order: [...h.lanes].filter((l) => l.place !== null && l.entryId !== null).sort((a, b) => a.place! - b.place!).map((l) => l.entryId!),
  }));
}

export function heatParticipants(rows: LoadedHeat[]): number[] {
  return rows
    .filter((h) => h.round === 1)
    .flatMap((h) => h.lanes.map((l) => l.entryId))
    .filter((id): id is number => id !== null)
    .sort((a, b) => a - b);
}

async function lockForJudging(tx: Tx, heatId: number) {
  const [peek] = await tx.select({ eventId: heats.eventId }).from(heats).where(eq(heats.id, heatId));
  if (!peek) throw notFound('找不到這一組');
  const event = await requireRunning(tx, peek.eventId);
  const [h] = await tx.select().from(heats).where(eq(heats.id, heatId)).for('update');
  if (!h) throw notFound('找不到這一組');
  const lanes = await tx.select().from(heatLanes).where(eq(heatLanes.heatId, heatId)).orderBy(asc(heatLanes.lane));
  return { event, h, lanes };
}

export async function getHeatDetail(heatId: number, staff: StaffUser): Promise<HeatDetail> {
  const [h] = await db.select().from(heats).where(eq(heats.id, heatId));
  if (!h) throw notFound('找不到這一組');
  const [event] = await db.select().from(events).where(eq(events.id, h.eventId));
  const all = await loadHeats(db, h.eventId);
  const views = await heatViews(all);
  const names = await staffNames([h.lockedByStaffId]);
  return {
    ...views.find((v) => v.id === heatId)!,
    eventId: h.eventId,
    eventName: event!.name,
    lockedByStaffId: h.lockedByStaffId,
    lockedByName: h.lockedByStaffId ? (names.get(h.lockedByStaffId) ?? null) : null,
    canCorrect: event!.state === 'running' && canCorrect(all, h, staff),
  };
}

export async function takeHeat(heatId: number, staff: StaffUser) {
  const pushes = await db.transaction(async (tx) => {
    const { event, h, lanes } = await lockForJudging(tx, heatId);
    if (h.completedAt !== null) throw badRequest('這一組已完賽');
    if (lanes.some((l) => l.entryId === null)) throw badRequest('這一組的選手尚未確定');
    const starting = h.lockedByStaffId === null;
    const decision = decideLock({ lockedBy: h.lockedByStaffId, lockedAt: h.lockedAt }, staff.id, staff.role, new Date());
    if (decision === 'held_by_other') {
      const names = await staffNames([h.lockedByStaffId]);
      throw conflict(`${names.get(h.lockedByStaffId!) ?? '其他裁判'} 正在記錄這一組`);
    }
    await tx.update(heats).set({ lockedByStaffId: staff.id, lockedAt: new Date(), status: 'live', updatedAt: new Date() }).where(eq(heats.id, heatId));
    if (!starting) return [];
    const players = await tx
      .select({ userId: entries.userId })
      .from(entries)
      .innerJoin(users, eq(entries.userId, users.id))
      .where(inArray(entries.id, lanes.map((l) => l.entryId!)));
    const items: NotificationInput[] = [...new Set(players.map((p) => p.userId))].map((userId) => ({
      userId,
      title: '開始比賽',
      body: `「${event.name}」${heatLabel(h)}開始了，請到賽道準備。`,
      eventId: event.id,
    }));
    await createNotifications(tx, items);
    return items;
  });
  await sendPush(pushes);
}

export async function releaseHeat(heatId: number, staff: StaffUser) {
  await db.transaction(async (tx) => {
    const { h, lanes } = await lockForJudging(tx, heatId);
    if (h.completedAt !== null) throw badRequest('這一組已完賽');
    if (h.lockedByStaffId !== staff.id && staff.role !== 'admin') throw forbidden('只有記錄中的裁判或管理員可以解除');
    const patch = { lockedByStaffId: null, lockedAt: null };
    await tx.update(heats).set({ ...patch, status: heatStatus({ ...h, ...patch }, lanes), updatedAt: new Date() }).where(eq(heats.id, heatId));
  });
}

/** 送出這一組的名次（依抵達順序排好的選手），前幾名填入下一輪 */
export async function submitHeat(heatId: number, staff: StaffUser, order: number[]) {
  await db.transaction(async (tx) => {
    const { event, h, lanes } = await lockForJudging(tx, heatId);
    if (h.lockedByStaffId !== staff.id) throw conflict('請先接手這一組再記錄名次');
    if (h.completedAt !== null) throw badRequest('這一組已完賽');
    const ids = lanes.map((l) => l.entryId);
    const valid = order.length === ids.length && new Set(order).size === order.length && order.every((id) => ids.includes(id));
    if (!valid) throw badRequest('請為這一組的每位選手排好名次');
    for (const lane of lanes) {
      await tx.update(heatLanes).set({ place: order.indexOf(lane.entryId!) + 1 }).where(eq(heatLanes.id, lane.id));
    }
    await tx
      .update(heats)
      .set({ status: 'done', judgedByStaffId: staff.id, completedAt: new Date(), lockedByStaffId: null, lockedAt: null, updatedAt: new Date() })
      .where(eq(heats.id, heatId));
    await refillDownstream(tx, event.id);
  });
}

/** 修正名次：退回記錄中並清掉名次；後續組已開跑時不能自行修正 */
export async function reopenHeat(heatId: number, staff: StaffUser) {
  await db.transaction(async (tx) => {
    const { event, h } = await lockForJudging(tx, heatId);
    if (!canCorrect(await loadHeats(tx, event.id), h, staff)) {
      throw forbidden('這一組已無法自行修正：後續組已開跑，請洽管理員');
    }
    await tx.update(heatLanes).set({ place: null }).where(eq(heatLanes.heatId, heatId));
    await tx
      .update(heats)
      .set({ status: 'live', lockedByStaffId: staff.id, lockedAt: new Date(), completedAt: null, updatedAt: new Date() })
      .where(eq(heats.id, heatId));
    await refillDownstream(tx, event.id);
  });
}

/** 已經有組開始記錄就不能撤回賽程 */
export async function heatsStarted(ex: Executor, eventId: number): Promise<boolean> {
  const rows = await ex.select({ locked: heats.lockedByStaffId, done: heats.completedAt }).from(heats).where(eq(heats.eventId, eventId));
  return rows.some((r) => r.locked !== null || r.done !== null);
}

export async function deleteHeats(tx: Tx, eventId: number) {
  await tx.delete(heats).where(and(eq(heats.eventId, eventId)));
}
