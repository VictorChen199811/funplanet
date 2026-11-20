import {
  ICHIBAN_LISTS,
  ichibanNote,
  normalizeIchibanSettings,
  type IchibanBoard,
  type IchibanHit,
  type IchibanList,
  type IchibanSettings,
} from '@funplanet/shared';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db, type Tx } from '../db/client.js';
import { ichibanDraws, pointLedger, seasons, staffAccounts, teams, users } from '../db/schema.js';
import { badRequest, notFound } from '../http.js';
import { writeAudit } from './audit.js';
import { applyPoints } from './rewards.js';
import { withPeople } from './staffBoards.js';

/** 這筆登記同步發出的點數（帳本 ref_key 是 ichiban:<id>） */
const grantedPoints = eq(pointLedger.refKey, sql`'ichiban:' || ${ichibanDraws.id}`);

export function enabledIchibanLists(settings: IchibanSettings): IchibanList[] {
  return ICHIBAN_LISTS.filter((list) => settings[list].enabled);
}

export async function seasonIchibanSettings(seasonId: number): Promise<IchibanSettings> {
  const [season] = await db.select({ settings: seasons.ichibanSettings }).from(seasons).where(eq(seasons.id, seasonId));
  if (!season) throw notFound('找不到這個賽季');
  return normalizeIchibanSettings(season.settings);
}

export async function updateIchibanSettings(seasonId: number, input: IchibanSettings, staffId: number): Promise<IchibanSettings> {
  const settings = normalizeIchibanSettings(input);
  const keys = settings.grades.map((g) => g.key);
  if (new Set(keys).size !== keys.length) throw badRequest('大賞代號重複了');
  if (new Set(settings.grades.map((g) => g.label)).size !== keys.length) throw badRequest('大賞名稱重複了');
  await db.transaction(async (tx) => {
    const [season] = await tx.update(seasons).set({ ichibanSettings: settings }).where(eq(seasons.id, seasonId)).returning({ name: seasons.name });
    if (!season) throw notFound('找不到這個賽季');
    await writeAudit(tx, {
      staffId,
      action: 'season.ichiban.settings',
      entityType: 'season',
      entityId: String(seasonId),
      summary: `${season.name}｜一番賞榜單設定：${settings.grades.map((g) => `${g.label} ${g.points} 分`).join('、') || '沒有大賞'}`,
      payload: { settings },
    });
  });
  return settings;
}

interface DrawRow {
  id: number;
  userId: number;
  draws: number;
  amount: number;
  hits: IchibanHit[];
  createdAt: Date;
}

interface Tally {
  userId: number;
  draws: number;
  amount: number;
  /** 依目前設定仍算大賞的中獎數 */
  hits: number;
  hitPoints: number;
  /** 沒中大賞的那幾次登記，抽數合計 */
  dryDraws: number;
  /** 最後一次中大賞之後的抽數 */
  streak: number;
}

/** 依選手合計抽數、金額、大賞；已刪除的大賞不再計分，也不算中獎 */
export function tallyIchiban(rows: DrawRow[], settings: IchibanSettings): Tally[] {
  const points = new Map(settings.grades.map((g) => [g.key, g.points] as const));
  const sorted = [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id);
  const byUser = new Map<number, Tally>();
  for (const row of sorted) {
    const t = byUser.get(row.userId) ?? { userId: row.userId, draws: 0, amount: 0, hits: 0, hitPoints: 0, dryDraws: 0, streak: 0 };
    const counted = row.hits.filter((h) => points.has(h.key) && h.count > 0);
    const hitCount = counted.reduce((sum, h) => sum + h.count, 0);
    t.draws += row.draws;
    t.amount += row.amount;
    t.hits += hitCount;
    t.hitPoints += counted.reduce((sum, h) => sum + h.count * points.get(h.key)!, 0);
    if (hitCount === 0) {
      t.dryDraws += row.draws;
      t.streak += row.draws;
    } else {
      t.streak = 0;
    }
    byUser.set(row.userId, t);
  }
  return [...byUser.values()];
}

/** 每個子榜單的數值、單位與門檻 */
function listValue(list: IchibanList, settings: IchibanSettings) {
  switch (list) {
    case 'euro':
      return settings.euro.metric === 'rate'
        ? { unit: '分/10抽', minDraws: settings.euro.minDraws, value: (t: Tally) => (t.draws > 0 ? Math.round((t.hitPoints * 100) / t.draws) / 10 : 0) }
        : { unit: '分', minDraws: settings.euro.minDraws, value: (t: Tally) => t.hitPoints };
    case 'africa':
      return { unit: '抽', minDraws: settings.africa.minDraws, value: (t: Tally) => (settings.africa.metric === 'streak' ? t.streak : t.dryDraws) };
    case 'whale':
      return settings.whale.metric === 'amount'
        ? { unit: '元', minDraws: 0, value: (t: Tally) => t.amount }
        : { unit: '抽', minDraws: 0, value: (t: Tally) => t.draws };
  }
}

/** 數值大的在前，同數值同名次（1、1、3）；歐洲榜同分時抽得少的排前面顯示 */
export function rankIchiban(list: IchibanList, settings: IchibanSettings, tallies: Tally[]) {
  const { value, minDraws } = listValue(list, settings);
  const rows = tallies
    .map((t) => ({ userId: t.userId, points: value(t), draws: t.draws, hits: t.hits }))
    .filter((r) => r.points > 0 && r.draws >= minDraws)
    .sort((a, b) => b.points - a.points || (list === 'euro' ? a.draws - b.draws : b.draws - a.draws) || a.userId - b.userId);
  let rank = 0;
  return rows.map((row, i) => {
    if (i === 0 || rows[i - 1]!.points !== row.points) rank = i + 1;
    return { ...row, rank };
  });
}

async function liveDraws(seasonId: number): Promise<DrawRow[]> {
  return db
    .select({
      id: ichibanDraws.id,
      userId: ichibanDraws.userId,
      draws: ichibanDraws.draws,
      amount: ichibanDraws.amount,
      hits: ichibanDraws.hits,
      createdAt: ichibanDraws.createdAt,
    })
    .from(ichibanDraws)
    .where(eq(ichibanDraws.seasonId, seasonId));
}

export async function ichibanBoard(seasonId: number, list: IchibanList): Promise<IchibanBoard> {
  const settings = await seasonIchibanSettings(seasonId);
  const enabled = settings[list].enabled;
  const { unit } = listValue(list, settings);
  const note = ichibanNote(list, settings);
  if (!enabled) return { list, enabled, unit, note, rows: [] };
  const rows = await withPeople(rankIchiban(list, settings, tallyIchiban(await liveDraws(seasonId), settings)));
  return { list, enabled, unit, note, rows };
}

const recordColumns = {
  id: ichibanDraws.id,
  userId: ichibanDraws.userId,
  draws: ichibanDraws.draws,
  amount: ichibanDraws.amount,
  hits: ichibanDraws.hits,
  note: ichibanDraws.note,
  staffName: staffAccounts.displayName,
  createdAt: ichibanDraws.createdAt,
  points: pointLedger.delta,
};

function serialize<T extends { createdAt: Date }>(r: T) {
  return { ...r, createdAt: r.createdAt.toISOString() };
}

/** 工作人員打開選手時看到的：本季合計、三個榜上的數值與每筆登記 */
export async function ichibanLedger(seasonId: number, userId: number) {
  const settings = await seasonIchibanSettings(seasonId);
  const [person] = await db
    .select({ id: users.id, memberNo: users.memberNo, displayName: users.displayName, teamName: teams.name, pointBalance: users.pointBalance })
    .from(users)
    .leftJoin(teams, eq(users.teamId, teams.id))
    .where(eq(users.id, userId));
  if (!person) throw notFound('找不到這位選手');
  const records = await db
    .select(recordColumns)
    .from(ichibanDraws)
    .innerJoin(staffAccounts, eq(ichibanDraws.createdByStaffId, staffAccounts.id))
    .leftJoin(pointLedger, grantedPoints)
    .where(and(eq(ichibanDraws.seasonId, seasonId), eq(ichibanDraws.userId, userId)))
    .orderBy(desc(ichibanDraws.createdAt), desc(ichibanDraws.id));
  const tally = tallyIchiban(records, settings)[0] ?? { userId, draws: 0, amount: 0, hits: 0, hitPoints: 0, dryDraws: 0, streak: 0 };
  return {
    user: person,
    totals: { draws: tally.draws, amount: tally.amount, hits: tally.hits, hitPoints: tally.hitPoints, dryDraws: tally.dryDraws, streak: tally.streak },
    records: records.map(serialize),
  };
}

/** 只收目前設定裡的大賞；修改舊紀錄時，原本就有、後來被刪掉的大賞也可以保留 */
function checkHits(settings: IchibanSettings, input: { key: string; count: number }[], draws: number, previous: IchibanHit[] = []): IchibanHit[] {
  const labels = new Map(previous.map((h) => [h.key, h.label] as const));
  for (const g of settings.grades) labels.set(g.key, g.label);
  const hits: IchibanHit[] = [];
  for (const h of input) {
    if (h.count === 0) continue;
    const label = labels.get(h.key);
    if (!label) throw badRequest('這個大賞已經不在設定裡，請重新整理');
    hits.push({ key: h.key, label, count: h.count });
  }
  // 最後賞這類是額外拿到的，允許多 1～2 個，但不能明顯超過抽數
  if (hits.reduce((sum, h) => sum + h.count, 0) > draws + 2) throw badRequest('抽中的大賞比抽數還多，請檢查一下');
  return hits;
}

const prizeText = (hits: IchibanHit[]) => (hits.length > 0 ? hits.map((h) => `${h.label}×${h.count}`).join('、') : '沒中大賞');

export async function recordIchibanDraw(input: {
  seasonId: number;
  userId: number;
  draws: number;
  amount: number;
  hits: { key: string; count: number }[];
  note: string;
  points: number;
  staffId: number;
}) {
  const settings = await seasonIchibanSettings(input.seasonId);
  const hits = checkHits(settings, input.hits, input.draws);
  const note = input.note.trim();

  await db.transaction(async (tx) => {
    const [season] = await tx.select({ id: seasons.id }).from(seasons).where(eq(seasons.id, input.seasonId));
    if (!season) throw notFound('找不到這個賽季');
    const [person] = await tx.select({ id: users.id, name: users.displayName }).from(users).where(eq(users.id, input.userId));
    if (!person) throw notFound('找不到這位選手');
    const [row] = await tx
      .insert(ichibanDraws)
      .values({ seasonId: input.seasonId, userId: input.userId, draws: input.draws, amount: input.amount, hits, note, createdByStaffId: input.staffId })
      .returning();
    if (input.points > 0) {
      await applyPoints(tx, {
        userId: input.userId,
        delta: input.points,
        source: 'adjust',
        refKey: `ichiban:${row!.id}`,
        reason: `一番賞 ${input.draws} 抽：${prizeText(hits)}`,
        staffId: input.staffId,
      });
    }
    await writeAudit(tx, {
      staffId: input.staffId,
      action: 'season.ichiban.draw',
      entityType: 'season',
      entityId: String(input.seasonId),
      summary: `一番賞｜${person.name} ${input.draws} 抽 ${input.amount} 元：${prizeText(hits)}${input.points > 0 ? `，點數 +${input.points}` : ''}${note ? `（${note}）` : ''}`,
      payload: { userId: person.id, drawId: row!.id, draws: input.draws, amount: input.amount, hits, note, points: input.points },
    });
  });
}

async function lockDraw(tx: Tx, seasonId: number, drawId: number) {
  const [row] = await tx
    .select({ draw: ichibanDraws, name: users.displayName })
    .from(ichibanDraws)
    .innerJoin(users, eq(ichibanDraws.userId, users.id))
    .where(and(eq(ichibanDraws.id, drawId), eq(ichibanDraws.seasonId, seasonId)))
    .for('update', { of: ichibanDraws });
  if (!row) throw notFound('找不到這筆登記');
  return row;
}

const drawText = (d: { draws: number; amount: number; hits: IchibanHit[]; note: string }) =>
  `${d.draws} 抽 ${d.amount} 元：${prizeText(d.hits)}${d.note ? `（${d.note}）` : ''}`;

/** 修改登記的抽數、金額、大賞與備註；當時同步發的點數不會跟著變 */
export async function updateIchibanDraw(input: {
  seasonId: number;
  drawId: number;
  draws: number;
  amount: number;
  hits: { key: string; count: number }[];
  note: string;
  staffId: number;
}) {
  const settings = await seasonIchibanSettings(input.seasonId);
  return db.transaction(async (tx) => {
    const { draw, name } = await lockDraw(tx, input.seasonId, input.drawId);
    const next = { draws: input.draws, amount: input.amount, hits: checkHits(settings, input.hits, input.draws, draw.hits), note: input.note.trim() };
    await tx.update(ichibanDraws).set(next).where(eq(ichibanDraws.id, draw.id));
    await writeAudit(tx, {
      staffId: input.staffId,
      action: 'season.ichiban.edit',
      entityType: 'season',
      entityId: String(input.seasonId),
      summary: `一番賞｜修改 ${name} 的登記：${drawText(draw)} → ${drawText(next)}`,
      payload: { userId: draw.userId, drawId: draw.id, before: { draws: draw.draws, amount: draw.amount, hits: draw.hits, note: draw.note }, after: next },
    });
    return draw.userId;
  });
}

/** 刪除登記：三個榜都會扣掉；當時同步發的點數留在點數帳本，不會自動收回 */
export async function deleteIchibanDraw(seasonId: number, drawId: number, staffId: number) {
  return db.transaction(async (tx) => {
    const { draw, name } = await lockDraw(tx, seasonId, drawId);
    await tx.delete(ichibanDraws).where(eq(ichibanDraws.id, draw.id));
    await writeAudit(tx, {
      staffId,
      action: 'season.ichiban.delete',
      entityType: 'season',
      entityId: String(seasonId),
      summary: `一番賞｜刪除 ${name} 的登記：${drawText(draw)}`,
      payload: { userId: draw.userId, drawId: draw.id, deleted: { draws: draw.draws, amount: draw.amount, hits: draw.hits, note: draw.note, createdAt: draw.createdAt.toISOString() } },
    });
    return draw.userId;
  });
}

export const RECENT_ICHIBAN_DRAWS = 5;

export async function recentIchibanDraws(seasonId: number) {
  const rows = await db
    .select({ ...recordColumns, userName: users.displayName })
    .from(ichibanDraws)
    .innerJoin(users, eq(ichibanDraws.userId, users.id))
    .innerJoin(staffAccounts, eq(ichibanDraws.createdByStaffId, staffAccounts.id))
    .leftJoin(pointLedger, grantedPoints)
    .where(eq(ichibanDraws.seasonId, seasonId))
    .orderBy(desc(ichibanDraws.createdAt), desc(ichibanDraws.id))
    .limit(RECENT_ICHIBAN_DRAWS);
  return rows.map(serialize);
}

