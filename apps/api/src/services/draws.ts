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

/**
 * 本次參賽人員：開賽前是已報到或保留席位的正取，開賽後是排入賽程的正取。
 * 同一人報名多次（買命）只算一次；名字用第一筆報名的，不帶「第 N 命」。
 */
async function candidates(ex: Executor, eventId: number, started: boolean): Promise<Candidate[]> {
  const rows = await eventEntries(eventId, ex);
  const seen = new Map<number, Candidate>();
  for (const r of rows) {
    if (r.entry.status !== 'confirmed') continue;
    if (!started && !r.entry.checkedInAt && !r.entry.reserved) continue;
    if (!seen.has(r.entry.userId)) seen.set(r.entry.userId, { userId: r.entry.userId, name: r.name, memberNo: r.memberNo, teamName: r.teamName });
  }
  return [...seen.values()];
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
export async function createDraw(eventId: number, staff: StaffUser, count: number, excludeWon: boolean) {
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
    const rest = [...available];
    const winners: Candidate[] = [];
    for (let i = 0; i < Math.min(count, available.length); i++) winners.push(rest.splice(randomInt(rest.length), 1)[0]!);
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
      payload: { drawId: row!.id, poolSize: available.length, excludeWon, winners: winners.map((w) => ({ userId: w.userId, name: w.name })) },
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
