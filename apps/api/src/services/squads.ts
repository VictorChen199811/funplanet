import { randomInt } from 'node:crypto';
import { seatStatusForNewEntry } from '@funplanet/domain';
import { isTeamFormat, DEFAULT_TEAM_SIZE, lifeName, SQUAD_CODE_ALPHABET, SQUAD_CODE_LENGTH, type EventSquad } from '@funplanet/shared';
import { and, asc, eq, inArray, isNotNull, or } from 'drizzle-orm';
import { db, type Executor, type Tx } from '../db/client.js';
import { entries, events, eventSquads, users } from '../db/schema.js';
import { badRequest, conflict, forbidden, notFound } from '../http.js';
import { claimLife } from './entries.js';
import { eventSeats, isRegistrationOpen, lockEvent } from './events.js';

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
      originSquadId: s.originSquadId,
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

/** 同一隊歷次報名的隊伍（第一次報名的隊伍，加上整隊再報名建出的隊伍） */
async function lineageOf(tx: Tx, squad: SquadRow): Promise<SquadRow[]> {
  const originId = squad.originSquadId ?? squad.id;
  return tx
    .select()
    .from(eventSquads)
    .where(and(eq(eventSquads.eventId, squad.eventId), or(eq(eventSquads.id, originId), eq(eventSquads.originSquadId, originId))))
    .orderBy(asc(eventSquads.id));
}

/**
 * 買命：整隊再報名一次。每位隊員各多一筆報名，組成一支新隊伍（隊名加上第幾次），隊長不變。
 * 隊伍要剛好滿員；同一隊最多報名 maxEntries 次，每位隊員的報名次數也不能超過上限。
 */
async function rebuySquadIn(tx: Tx, event: EventRow, squad: SquadRow): Promise<SquadRow> {
  const max = event.formatOptions.maxEntries;
  if (max <= 1) throw badRequest('這場沒有開放買命');
  const size = teamSize(event);
  const memberIds = await activeMemberIds(tx, squad.id);
  if (memberIds.length !== size) throw badRequest(`隊伍要滿 ${size} 人才能整隊再報名`);
  const lineage = await lineageOf(tx, squad);
  if (lineage.length >= max) throw conflict(`這隊已經報名 ${max} 次，達到上限`);

  const rows = await tx.select().from(entries).where(eq(entries.eventId, event.id));
  const people = await tx
    .select({ entryId: entries.id, userId: users.id, teamId: users.teamId, name: users.displayName })
    .from(entries)
    .innerJoin(users, eq(entries.userId, users.id))
    .where(inArray(entries.id, memberIds));
  const captain = effectiveCaptain(squad, memberIds);
  let confirmed = rows.filter((r) => r.status === 'confirmed').length;
  const seats = eventSeats(event);
  const added: { from: number; id: number }[] = [];
  for (const entryId of memberIds) {
    const person = people.find((p) => p.entryId === entryId)!;
    const life = await claimLife(tx, event, rows, person.userId);
    if (life === null) throw conflict(`${person.name} 已經報名 ${max} 次，達到上限`);
    const status = seatStatusForNewEntry(confirmed, seats);
    if (status === 'confirmed') confirmed++;
    const [row] = await tx
      .insert(entries)
      .values({ eventId: event.id, userId: person.userId, teamId: person.teamId, life, status })
      .returning({ id: entries.id });
    added.push({ from: entryId, id: row!.id });
  }

  const origin = lineage[0]!;
  const taken = new Set((await tx.select({ name: eventSquads.name }).from(eventSquads).where(eq(eventSquads.eventId, event.id))).map((r) => r.name));
  let n = lineage.length + 1;
  while (taken.has(lifeName(origin.name, n))) n++;
  const [created] = await tx
    .insert(eventSquads)
    .values({
      eventId: event.id,
      name: lifeName(origin.name, n),
      captainEntryId: added.find((a) => a.from === captain)?.id ?? null,
      joinCode: await uniqueCode(tx, event.id),
      originSquadId: origin.id,
    })
    .returning();
  await tx
    .update(entries)
    .set({ squadId: created!.id })
    .where(inArray(entries.id, added.map((a) => a.id)));
  return created!;
}

/* ---------- 工作人員：開賽前現場調整 ---------- */

async function lockForStaff(tx: Tx, eventId: number): Promise<EventRow> {
  const event = await lockEvent(tx, eventId);
  if (!isTeamFormat(event.format)) throw badRequest('這場不是團體賽');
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

/** 工作人員替一支隊伍整隊再報名（買命） */
export async function staffRebuySquad(eventId: number, squadId: number) {
  await db.transaction(async (tx) => {
    const event = await lockForStaff(tx, eventId);
    await rebuySquadIn(tx, event, await requireSquad(tx, eventId, squadId));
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
  if (!isTeamFormat(event.format)) throw badRequest('這場不是團體賽');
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

/** 隊長替全隊再報名一次（買命）；報名期間才可以 */
export async function memberRebuySquad(eventId: number, userId: number) {
  await db.transaction(async (tx) => {
    const ctx = await lockForMember(tx, eventId, userId);
    if (!isRegistrationOpen(ctx.event)) throw badRequest('這場賽事目前不開放報名');
    const { squad } = await requireCaptain(tx, ctx);
    await rebuySquadIn(tx, ctx.event, squad);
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
 * owners 是代表報名屬於哪一隊（買命整隊再報名的隊伍算同一隊），讓首輪不打自己。
 */
export async function lockSquadsForStart(
  tx: Tx,
  event: EventRow,
  participants: readonly number[],
): Promise<{ anchors: number[]; owners: Map<number, number> }> {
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
  const owners = new Map<number, number>();
  const short: string[] = [];
  for (const squad of squads) {
    const members = rows.filter((r) => r.squadId === squad.id).map((r) => r.id).sort((a, b) => a - b);
    if (members.length === 0) continue;
    if (members.length !== size) short.push(`${squad.name}（${members.length} 人）`);
    anchors.push(members[0]!);
    owners.set(members[0]!, squad.originSquadId ?? squad.id);
    await tx.update(eventSquads).set({ anchorEntryId: members[0]! }).where(eq(eventSquads.id, squad.id));
  }
  if (short.length) throw badRequest(`每隊要剛好 ${size} 位已報到的選手：${short.join('、')}`);
  if (anchors.length < 2) throw badRequest('至少需要 2 支隊伍才能開賽');
  return { anchors, owners };
}

export async function clearSquadAnchors(tx: Tx, eventId: number) {
  await tx.update(eventSquads).set({ anchorEntryId: null }).where(eq(eventSquads.eventId, eventId));
}

export interface SquadSide {
  squadId: number;
  /** 第一次報名的那隊；買命整隊再報名的隊伍與原隊相同 */
  lineage: number;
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
        lineage: s.originSquadId ?? s.id,
        name: s.name,
        members: members.filter((m) => m.squadId === s.id).map((m) => ({ entryId: m.id, userId: m.userId, name: lifeName(m.name, m.life) })),
      },
    ]),
  );
}
