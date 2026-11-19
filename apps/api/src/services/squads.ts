import { randomInt } from 'node:crypto';
import { DEFAULT_TEAM_SIZE, lifeName, SQUAD_CODE_ALPHABET, SQUAD_CODE_LENGTH, type EventSquad } from '@funplanet/shared';
import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';
import { db, type Executor, type Tx } from '../db/client.js';
import { entries, events, eventSquads, users } from '../db/schema.js';
import { badRequest, conflict, forbidden, notFound } from '../http.js';
import { lockEvent } from './events.js';

type EventRow = typeof events.$inferSelect;
type SquadRow = typeof eventSquads.$inferSelect;

const ACTIVE = ['confirmed', 'waitlisted'] as const;

export function teamSize(event: Pick<EventRow, 'formatOptions'>): number {
  return event.formatOptions.teamSize ?? DEFAULT_TEAM_SIZE;
}

function newCode(): string {
  return Array.from({ length: SQUAD_CODE_LENGTH }, () => SQUAD_CODE_ALPHABET[randomInt(SQUAD_CODE_ALPHABET.length)]).join('');
}

async function uniqueCode(tx: Tx, eventId: number): Promise<string> {
  for (;;) {
    const code = newCode();
    const [taken] = await tx
      .select({ id: eventSquads.id })
      .from(eventSquads)
      .where(and(eq(eventSquads.eventId, eventId), eq(eventSquads.joinCode, code)));
    if (!taken) return code;
  }
}

/** 輸入時不分大小寫，忽略空白與連字號 */
export function normalizeCode(raw: string): string {
  return raw.toUpperCase().replace(/[\s-]/g, '');
}

/** 隊長：建隊的選手還在隊上就是他，否則由最早加入的隊員接任 */
function effectiveCaptain(squad: Pick<SquadRow, 'captainEntryId'>, memberIds: number[]): number | null {
  if (squad.captainEntryId !== null && memberIds.includes(squad.captainEntryId)) return squad.captainEntryId;
  return memberIds[0] ?? null;
}

/** 這場的隊伍與隊員（不含已取消、未到的報名），依建立順序；withCodes 時附上加入代碼 */
export async function listSquads(eventId: number, ex: Executor = db, options: { withCodes?: boolean } = {}): Promise<EventSquad[]> {
  const squads = await ex.select().from(eventSquads).where(eq(eventSquads.eventId, eventId)).orderBy(asc(eventSquads.id));
  if (squads.length === 0) return [];
  const members = await ex
    .select({ id: entries.id, squadId: entries.squadId, status: entries.status, life: entries.life, name: users.displayName })
    .from(entries)
    .innerJoin(users, eq(entries.userId, users.id))
    .where(and(eq(entries.eventId, eventId), isNotNull(entries.squadId), inArray(entries.status, [...ACTIVE])))
    .orderBy(asc(entries.id));
  return squads.map((s) => {
    const list = members.filter((m) => m.squadId === s.id).map((m) => ({ entryId: m.id, name: lifeName(m.name, m.life) }));
    return {
      id: s.id,
      name: s.name,
      captainEntryId: effectiveCaptain(s, list.map((m) => m.entryId)),
      members: list,
      ...(options.withCodes ? { joinCode: s.joinCode } : {}),
    };
  });
}

/** 每支隊伍的加入代碼；只用在算觀眾自己的隊伍，不會直接公開 */
export async function squadCodes(eventId: number, ex: Executor = db): Promise<Map<number, string>> {
  const rows = await ex.select({ id: eventSquads.id, code: eventSquads.joinCode }).from(eventSquads).where(eq(eventSquads.eventId, eventId));
  return new Map(rows.map((r) => [r.id, r.code] as const));
}

function cleanName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw badRequest('請輸入隊名');
  if (trimmed.length > 30) throw badRequest('隊名最多 30 個字');
  return trimmed;
}

async function requireUniqueName(tx: Tx, eventId: number, name: string, exceptId?: number) {
  const [same] = await tx
    .select({ id: eventSquads.id })
    .from(eventSquads)
    .where(and(eq(eventSquads.eventId, eventId), eq(eventSquads.name, name)));
  if (same && same.id !== exceptId) throw conflict('這場已經有同名的隊伍');
}

async function requireSquad(tx: Tx, eventId: number, squadId: number): Promise<SquadRow> {
  const [squad] = await tx.select().from(eventSquads).where(and(eq(eventSquads.id, squadId), eq(eventSquads.eventId, eventId)));
  if (!squad) throw notFound('找不到這支隊伍');
  return squad;
}

async function activeMemberIds(tx: Tx, squadId: number): Promise<number[]> {
  const rows = await tx
    .select({ id: entries.id })
    .from(entries)
    .where(and(eq(entries.squadId, squadId), inArray(entries.status, [...ACTIVE])))
    .orderBy(asc(entries.id));
  return rows.map((r) => r.id);
}

async function requireRoom(tx: Tx, event: EventRow, squadId: number, entryId: number) {
  const size = teamSize(event);
  if ((await activeMemberIds(tx, squadId)).filter((id) => id !== entryId).length >= size) throw badRequest(`每隊最多 ${size} 人，這隊已經滿了`);
}

async function createSquadRow(tx: Tx, eventId: number, rawName: string, captainEntryId: number | null): Promise<SquadRow> {
  const name = cleanName(rawName);
  await requireUniqueName(tx, eventId, name);
  const [row] = await tx.insert(eventSquads).values({ eventId, name, captainEntryId, joinCode: await uniqueCode(tx, eventId) }).returning();
  return row!;
}

/* ---------- 工作人員：開賽前現場調整 ---------- */

async function lockForStaff(tx: Tx, eventId: number): Promise<EventRow> {
  const event = await lockEvent(tx, eventId);
  if (event.format !== 'team') throw badRequest('這場不是團體賽');
  if (event.rosterBuiltAt || event.state === 'finished' || event.state === 'cancelled') throw badRequest('已開賽，不能再調整隊伍');
  return event;
}

export async function createSquad(eventId: number, rawName: string) {
  return db.transaction(async (tx) => {
    await lockForStaff(tx, eventId);
    return createSquadRow(tx, eventId, rawName, null);
  });
}

export async function renameSquad(eventId: number, squadId: number, rawName: string) {
  await db.transaction(async (tx) => {
    await lockForStaff(tx, eventId);
    await requireSquad(tx, eventId, squadId);
    const name = cleanName(rawName);
    await requireUniqueName(tx, eventId, name, squadId);
    await tx.update(eventSquads).set({ name }).where(eq(eventSquads.id, squadId));
  });
}

/** 刪除隊伍；隊員回到未分隊 */
export async function deleteSquad(eventId: number, squadId: number) {
  await db.transaction(async (tx) => {
    await lockForStaff(tx, eventId);
    await requireSquad(tx, eventId, squadId);
    await tx.update(entries).set({ squadId: null }).where(eq(entries.squadId, squadId));
    await tx.delete(eventSquads).where(eq(eventSquads.id, squadId));
  });
}

/** 把報名放進隊伍；squadId 為 null 時移出隊伍 */
export async function assignSquad(eventId: number, entryId: number, squadId: number | null) {
  await db.transaction(async (tx) => {
    const event = await lockForStaff(tx, eventId);
    const [entry] = await tx.select().from(entries).where(and(eq(entries.id, entryId), eq(entries.eventId, eventId)));
    if (!entry) throw notFound('找不到這筆報名');
    if (squadId !== null) {
      if (entry.status !== 'confirmed' && entry.status !== 'waitlisted') throw badRequest('這筆報名已取消，不能加入隊伍');
      await requireSquad(tx, eventId, squadId);
      await requireRoom(tx, event, squadId, entryId);
    }
    await tx.update(entries).set({ squadId }).where(eq(entries.id, entryId));
  });
}

/* ---------- 選手：報名後自己組隊，到開賽前 ---------- */

interface MemberContext {
  event: EventRow;
  entry: typeof entries.$inferSelect;
}

async function lockForMember(tx: Tx, eventId: number, userId: number): Promise<MemberContext> {
  const event = await lockEvent(tx, eventId);
  if (event.format !== 'team') throw badRequest('這場不是團體賽');
  if (event.rosterBuiltAt || (event.state !== 'registration' && event.state !== 'check_in')) throw badRequest('賽事已開始，隊伍不能再更動');
  const [entry] = await tx
    .select()
    .from(entries)
    .where(and(eq(entries.eventId, eventId), eq(entries.userId, userId), inArray(entries.status, [...ACTIVE])))
    .orderBy(asc(entries.id))
    .limit(1);
  if (!entry) throw badRequest('請先報名這場賽事');
  return { event, entry };
}

async function requireMySquad(tx: Tx, ctx: MemberContext): Promise<{ squad: SquadRow; members: number[]; captain: number | null }> {
  if (ctx.entry.squadId === null) throw badRequest('你還沒有隊伍');
  const squad = await requireSquad(tx, ctx.event.id, ctx.entry.squadId);
  const members = await activeMemberIds(tx, squad.id);
  return { squad, members, captain: effectiveCaptain(squad, members) };
}

/** 選手建立隊伍並成為隊長 */
export async function memberCreateSquad(eventId: number, userId: number, rawName: string) {
  await db.transaction(async (tx) => {
    const ctx = await lockForMember(tx, eventId, userId);
    if (ctx.entry.squadId !== null) throw badRequest('你已經有隊伍了，請先退出再建立新隊伍');
    const squad = await createSquadRow(tx, eventId, rawName, ctx.entry.id);
    await tx.update(entries).set({ squadId: squad.id }).where(eq(entries.id, ctx.entry.id));
  });
}

/** 輸入隊伍代碼加入 */
export async function memberJoinSquad(eventId: number, userId: number, rawCode: string) {
  await db.transaction(async (tx) => {
    const ctx = await lockForMember(tx, eventId, userId);
    if (ctx.entry.squadId !== null) throw badRequest('你已經有隊伍了，請先退出再加入其他隊伍');
    const code = normalizeCode(rawCode);
    const [squad] = await tx.select().from(eventSquads).where(and(eq(eventSquads.eventId, eventId), eq(eventSquads.joinCode, code)));
    if (!squad) throw notFound('找不到這組隊伍代碼，請向隊長確認');
    await requireRoom(tx, ctx.event, squad.id, ctx.entry.id);
    await tx.update(entries).set({ squadId: squad.id }).where(eq(entries.id, ctx.entry.id));
  });
}

/** 自己退出；隊長退出時由最早加入的隊員接任，最後一人退出時隊伍解散 */
export async function memberLeaveSquad(eventId: number, userId: number) {
  await db.transaction(async (tx) => {
    const ctx = await lockForMember(tx, eventId, userId);
    const { squad, members } = await requireMySquad(tx, ctx);
    await tx.update(entries).set({ squadId: null }).where(eq(entries.id, ctx.entry.id));
    if (squad.captainEntryId === ctx.entry.id) await tx.update(eventSquads).set({ captainEntryId: null }).where(eq(eventSquads.id, squad.id));
    if (members.every((id) => id === ctx.entry.id)) {
      await tx.update(entries).set({ squadId: null }).where(eq(entries.squadId, squad.id));
      await tx.delete(eventSquads).where(eq(eventSquads.id, squad.id));
    }
  });
}

async function requireCaptain(tx: Tx, ctx: MemberContext) {
  const mine = await requireMySquad(tx, ctx);
  if (mine.captain !== ctx.entry.id) throw forbidden('只有隊長可以這麼做');
  return mine;
}

/** 隊長移出隊員 */
export async function memberRemoveFromSquad(eventId: number, userId: number, entryId: number) {
  await db.transaction(async (tx) => {
    const ctx = await lockForMember(tx, eventId, userId);
    const { members } = await requireCaptain(tx, ctx);
    if (entryId === ctx.entry.id) throw badRequest('隊長請用「退出隊伍」離開');
    if (!members.includes(entryId)) throw notFound('這位選手不在你的隊伍');
    await tx.update(entries).set({ squadId: null }).where(eq(entries.id, entryId));
  });
}

/** 隊長換一組代碼；舊代碼立即失效，已加入的隊員不受影響 */
export async function memberRegenerateCode(eventId: number, userId: number) {
  await db.transaction(async (tx) => {
    const ctx = await lockForMember(tx, eventId, userId);
    const { squad } = await requireCaptain(tx, ctx);
    await tx.update(eventSquads).set({ joinCode: await uniqueCode(tx, eventId) }).where(eq(eventSquads.id, squad.id));
  });
}

/* ---------- 開賽與賽程 ---------- */

/**
 * 開賽：每位上場選手都要在隊伍裡，每支有人上場的隊伍都要剛好 teamSize 人。
 * 回傳各隊代表報名（隊員中最早的報名），依隊伍建立順序；並記到隊伍上。
 */
export async function lockSquadsForStart(tx: Tx, event: EventRow, participants: readonly number[]): Promise<number[]> {
  const playing = new Set(participants);
  const rows = await tx
    .select({ id: entries.id, squadId: entries.squadId, name: users.displayName, life: entries.life })
    .from(entries)
    .innerJoin(users, eq(entries.userId, users.id))
    .where(inArray(entries.id, [...playing]));
  const unassigned = rows.filter((r) => r.squadId === null);
  if (unassigned.length) {
    throw badRequest(`還有選手沒有分隊：${unassigned.map((r) => lifeName(r.name, r.life)).join('、')}`);
  }
  const size = teamSize(event);
  const squads = await tx.select().from(eventSquads).where(eq(eventSquads.eventId, event.id)).orderBy(asc(eventSquads.id));
  const anchors: number[] = [];
  const short: string[] = [];
  for (const squad of squads) {
    const members = rows.filter((r) => r.squadId === squad.id).map((r) => r.id).sort((a, b) => a - b);
    if (members.length === 0) continue;
    if (members.length !== size) short.push(`${squad.name}（${members.length} 人）`);
    anchors.push(members[0]!);
    await tx.update(eventSquads).set({ anchorEntryId: members[0]! }).where(eq(eventSquads.id, squad.id));
  }
  if (short.length) throw badRequest(`每隊要剛好 ${size} 位已報到的選手：${short.join('、')}`);
  if (anchors.length < 2) throw badRequest('至少需要 2 支隊伍才能開賽');
  return anchors;
}

export async function clearSquadAnchors(tx: Tx, eventId: number) {
  await tx.update(eventSquads).set({ anchorEntryId: null }).where(eq(eventSquads.eventId, eventId));
}

export interface SquadSide {
  squadId: number;
  name: string;
  members: { entryId: number; userId: number; name: string }[];
}

/** 已開賽的團體賽：代表報名 → 隊伍與上場隊員 */
export async function squadsByAnchor(eventId: number, ex: Executor = db): Promise<Map<number, SquadSide>> {
  const squads = await ex
    .select()
    .from(eventSquads)
    .where(and(eq(eventSquads.eventId, eventId), isNotNull(eventSquads.anchorEntryId)));
  if (squads.length === 0) return new Map();
  const members = await ex
    .select({ id: entries.id, userId: entries.userId, squadId: entries.squadId, life: entries.life, name: users.displayName })
    .from(entries)
    .innerJoin(users, eq(entries.userId, users.id))
    .where(and(eq(entries.eventId, eventId), inArray(entries.squadId, squads.map((s) => s.id)), eq(entries.status, 'confirmed')))
    .orderBy(asc(entries.id));
  return new Map(
    squads.map((s) => [
      s.anchorEntryId!,
      {
        squadId: s.id,
        name: s.name,
        members: members.filter((m) => m.squadId === s.id).map((m) => ({ entryId: m.id, userId: m.userId, name: lifeName(m.name, m.life) })),
      },
    ]),
  );
}
