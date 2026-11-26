import { randomInt } from 'node:crypto';
import type { EventDraw, StaffEventDraw } from '@funplanet/shared';
import { desc, eq } from 'drizzle-orm';
import { db, type Executor } from '../db/client.js';
import { eventDraws, staffAccounts } from '../db/schema.js';
import type { StaffUser } from '../auth/session.js';
import { badRequest } from '../http.js';
import { writeAudit } from './audit.js';
import { eventEntries, getEventRow, lockEvent } from './events.js';

/** 一次最多抽幾位，避免手滑輸入過大的數字 */
export const MAX_DRAW_COUNT = 50;

type Candidate = { userId: number; name: string; memberNo: string; teamName: string | null };
/** 參賽人員與他符合資格的報名筆數（買命多次就有多筆） */
type Entrant = Candidate & { entries: number };

/**
 * 本次參賽人員：開賽前是已報到或保留席位的正取，開賽後是排入賽程的正取。
 * 同一人報名多次（買命）合併成一位並記下筆數；名字用第一筆報名的，不帶「第 N 命」。
 */
async function candidates(ex: Executor, eventId: number, started: boolean): Promise<Entrant[]> {
  const rows = await eventEntries(eventId, ex);
  const seen = new Map<number, Entrant>();
  for (const r of rows) {
    if (r.entry.status !== 'confirmed') continue;
    if (!started && !r.entry.checkedInAt && !r.entry.reserved) continue;
    const found = seen.get(r.entry.userId);
    if (found) found.entries += 1;
    else seen.set(r.entry.userId, { userId: r.entry.userId, name: r.name, memberNo: r.memberNo, teamName: r.teamName, entries: 1 });
  }
  return [...seen.values()];
}

/**
 * 不重複抽出 count 位。perEntry 時每筆報名是一張籤，買命的人中獎機會依報名筆數增加；
 * 否則每人一張籤。同一人在一次抽獎中最多中一次。
 */
export function pick(available: Entrant[], count: number, perEntry: boolean): Candidate[] {
  const rest = [...available];
  const winners: Candidate[] = [];
  while (winners.length < count && rest.length > 0) {
    const weight = (c: Entrant) => (perEntry ? c.entries : 1);
    let ticket = randomInt(rest.reduce((sum, c) => sum + weight(c), 0));
    const i = rest.findIndex((c) => (ticket -= weight(c)) < 0);
    const [{ entries: _entries, ...winner }] = rest.splice(i, 1) as [Entrant];
    winners.push(winner);
  }
  return winners;
}

export async function listStaffDraws(eventId: number): Promise<StaffEventDraw[]> {
  const rows = await db
    .select({ draw: eventDraws, staffName: staffAccounts.displayName })
    .from(eventDraws)
    .leftJoin(staffAccounts, eq(eventDraws.staffId, staffAccounts.id))
    .where(eq(eventDraws.eventId, eventId))
    .orderBy(desc(eventDraws.id));
  return rows.map(({ draw, staffName }) => ({
    id: draw.id,
    createdAt: draw.createdAt.toISOString(),
    winners: draw.winners,
    poolSize: draw.pool.length,
    staffName,
  }));
}

/** 前台：只給名字與戰隊，不帶選手編號 */
export async function listPublicDraws(eventId: number): Promise<EventDraw[]> {
  const rows = await db.select().from(eventDraws).where(eq(eventDraws.eventId, eventId)).orderBy(desc(eventDraws.id));
  return rows.map((d) => ({
    id: d.id,
    createdAt: d.createdAt.toISOString(),
    winners: d.winners.map((w) => ({ name: w.name, teamName: w.teamName })),
    pool: d.pool,
  }));
}

/** 由伺服器抽出得獎者並存檔，前台輪詢到新的一筆就播放動畫 */
export async function createDraw(eventId: number, staff: StaffUser, count: number, excludeWon: boolean, perEntry: boolean) {
  await db.transaction(async (tx) => {
    // 鎖住賽事，兩位工作人員同時按抽獎時依序處理，「已中獎不再抽」才不會重複
    const event = await lockEvent(tx, eventId);
    if (!['registration', 'check_in', 'running', 'finished'].includes(event.state)) throw badRequest('這場賽事目前不能抽獎');
    const pool = await candidates(tx, eventId, event.state === 'running' || event.state === 'finished');
    if (pool.length === 0) throw badRequest('還沒有可以抽的參賽人員');
    let available = pool;
    if (excludeWon) {
      const past = await tx.select({ winners: eventDraws.winners }).from(eventDraws).where(eq(eventDraws.eventId, eventId));
      const won = new Set(past.flatMap((d) => d.winners.map((w) => w.userId)));
      available = pool.filter((c) => !won.has(c.userId));
      if (available.length === 0) throw badRequest('所有參賽人員都已中獎');
    }
    const winners = pick(available, count, perEntry);
    const [row] = await tx
      .insert(eventDraws)
      .values({ eventId, winners, pool: available.map((c) => c.name), staffId: staff.id })
      .returning({ id: eventDraws.id });
    await writeAudit(tx, {
      staffId: staff.id,
      action: 'event.draw',
      entityType: 'event',
      entityId: String(eventId),
      summary: `${event.name}：${winners.map((w) => w.name).join('、')}`,
      payload: { drawId: row!.id, poolSize: available.length, excludeWon, perEntry, winners: winners.map((w) => ({ userId: w.userId, name: w.name })) },
    });
  });
}

export async function clearDraws(eventId: number, staff: StaffUser) {
  await db.transaction(async (tx) => {
    const event = await getEventRow(eventId, tx);
    const removed = await tx.delete(eventDraws).where(eq(eventDraws.eventId, eventId)).returning({ id: eventDraws.id });
    if (removed.length === 0) return;
    await writeAudit(tx, {
      staffId: staff.id,
      action: 'event.draw.clear',
      entityType: 'event',
      entityId: String(eventId),
      summary: `${event.name}：清除 ${removed.length} 次抽獎結果`,
    });
  });
}
