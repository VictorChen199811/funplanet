import type { FinalPairSetting } from '@funplanet/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../db/client.js';
import { entries, events } from '../db/schema.js';
import { badRequest } from '../http.js';
import { hasOpenPodium } from './bets.js';
import { getEventRow, lockEvent } from './events.js';

type EventRow = typeof events.$inferSelect;

const EDITABLE: EventRow['state'][] = ['draft', 'registration', 'check_in'];

/** 只有單淘汰個人賽才排得出「最快冠亞戰相遇」 */
const supports = (event: Pick<EventRow, 'format'>) => event.format === 'single_elimination';

export async function getFinalPair(eventId: number): Promise<FinalPairSetting> {
  const event = await getEventRow(eventId);
  return {
    userIds: event.finalPair ?? null,
    supported: supports(event),
    editable: supports(event) && EDITABLE.includes(event.state) && !event.rosterBuiltAt,
  };
}

/** 站長專屬功能，不留稽核紀錄 */
export async function setFinalPair(eventId: number, userIds: [number, number] | null): Promise<FinalPairSetting> {
  await db.transaction(async (tx) => {
    const event = await lockEvent(tx, eventId);
    if (!supports(event)) throw badRequest('只有單淘汰賽可以指定冠亞戰對手');
    if (!EDITABLE.includes(event.state) || event.rosterBuiltAt) throw badRequest('賽程已產生，無法再更改指定的冠亞戰對手');
    if (userIds) {
      if (event.bettingEnabled) throw badRequest('這場已開放猜誰贏，不能指定冠亞戰對手；請先關閉這場的猜誰贏');
      if (await hasOpenPodium(tx, eventId)) throw badRequest('這場已有人猜前三名，不能指定冠亞戰對手');
      if (userIds[0] === userIds[1]) throw badRequest('請選擇兩位不同的會員');
      const rows = await tx
        .select({ userId: entries.userId })
        .from(entries)
        .where(and(eq(entries.eventId, eventId), inArray(entries.userId, userIds), inArray(entries.status, ['confirmed', 'waitlisted'])));
      const found = new Set(rows.map((r) => r.userId));
      if (!userIds.every((id) => found.has(id))) throw badRequest('只能選擇有報名這場賽事的會員');
    }
    await tx.update(events).set({ finalPair: userIds }).where(eq(events.id, eventId));
  });
  return getFinalPair(eventId);
}

/**
 * 開賽時把指定的兩位會員換成上場的報名：每人取最早報名、且有上場的那一筆（買命時是第一條命）。
 * 任一人沒上場（未到、取消）就不指定。
 */
export function finalPairEntries(
  event: Pick<EventRow, 'format' | 'finalPair'>,
  participants: readonly number[],
  rows: readonly { id: number; userId: number }[],
): [number, number] | null {
  if (!supports(event) || !event.finalPair) return null;
  const playing = new Set(participants);
  const first = (userId: number) =>
    rows
      .filter((r) => r.userId === userId && playing.has(r.id))
      .map((r) => r.id)
      .sort((a, b) => a - b)[0];
  const [a, b] = event.finalPair.map(first);
  return a !== undefined && b !== undefined && a !== b ? [a, b] : null;
}
