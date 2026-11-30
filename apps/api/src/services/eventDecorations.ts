import type { DecorationKind, EventDecoration } from '@funplanet/shared';
import { DECORATION_KIND_LABELS } from '@funplanet/shared';
import { and, eq, inArray } from 'drizzle-orm';
import { db, type Executor, type Tx } from '../db/client.js';
import { avatarFrames, customTitles, events, rankingBars, userAvatarFrames, userCustomTitles, userRankingBars } from '../db/schema.js';
import { badRequest } from '../http.js';
import type { NotificationInput } from './notify.js';

type EventRow = typeof events.$inferSelect;
export type DecorationColumns = Pick<EventRow, 'avatarFrameId' | 'customTitleId' | 'rankingBarId'>;

function pick(row: DecorationColumns): { kind: DecorationKind; id: string } | null {
  if (row.avatarFrameId) return { kind: 'avatarFrame', id: row.avatarFrameId };
  if (row.customTitleId) return { kind: 'customTitle', id: row.customTitleId };
  if (row.rankingBarId) return { kind: 'rankingBar', id: row.rankingBarId };
  return null;
}

/** 讀出這個裝飾目前的名稱與圖片；已停用或不存在時回傳 null */
export async function loadDecoration(ex: Executor, kind: DecorationKind, id: string): Promise<EventDecoration | null> {
  if (kind === 'avatarFrame') {
    const [row] = await ex.select().from(avatarFrames).where(eq(avatarFrames.id, id));
    if (!row?.enabled || !row.name || !row.staticPath) return null;
    return { kind, id, name: row.name, staticUrl: `/uploads/${row.staticPath}` };
  }
  const table = kind === 'customTitle' ? customTitles : rankingBars;
  const [row] = await ex.select().from(table).where(eq(table.id, id));
  if (!row?.enabled) return null;
  return { kind, id, name: row.name, staticUrl: `/uploads/${row.staticPath}` };
}

export async function eventDecoration(row: DecorationColumns, ex: Executor = db): Promise<EventDecoration | null> {
  const chosen = pick(row);
  return chosen ? loadDecoration(ex, chosen.kind, chosen.id) : null;
}

/** 後台設定時檢查：最多一個，而且必須是已啟用的自訂裝飾 */
export async function assertEventDecoration(ex: Executor, row: Partial<DecorationColumns>) {
  const set = [row.avatarFrameId, row.customTitleId, row.rankingBarId].filter(Boolean);
  if (set.length > 1) throw badRequest('每場比賽只能設定一個參賽裝飾');
  const chosen = pick({ avatarFrameId: row.avatarFrameId ?? null, customTitleId: row.customTitleId ?? null, rankingBarId: row.rankingBarId ?? null });
  if (chosen && !(await loadDecoration(ex, chosen.kind, chosen.id))) throw badRequest('請選擇已啟用的自訂裝飾');
}

export interface DecorationGrant {
  userId: number;
  decoration: EventDecoration;
}

/** 發裝飾給還沒有的人，回傳這次真的拿到的人；不會自動換上，選手自己到稱號頁套用 */
export async function giveDecoration(tx: Tx, decoration: EventDecoration, userIds: number[]): Promise<number[]> {
  const people = [...new Set(userIds)].sort((a, b) => a - b);
  if (people.length === 0) return [];
  const granted: { userId: number }[] =
    decoration.kind === 'avatarFrame'
      ? await tx
          .insert(userAvatarFrames)
          .values(people.map((userId) => ({ userId, frameId: decoration.id })))
          .onConflictDoNothing()
          .returning({ userId: userAvatarFrames.userId })
      : decoration.kind === 'customTitle'
        ? await tx
            .insert(userCustomTitles)
            .values(people.map((userId) => ({ userId, titleId: decoration.id })))
            .onConflictDoNothing()
            .returning({ userId: userCustomTitles.userId })
        : await tx
            .insert(userRankingBars)
            .values(people.map((userId) => ({ userId, barId: decoration.id })))
            .onConflictDoNothing()
            .returning({ userId: userRankingBars.userId });
  return granted.map(({ userId }) => userId);
}

/** 誰已經有這個裝飾 */
export async function decorationOwners(ex: Executor, decoration: { kind: DecorationKind; id: string }, userIds: number[]): Promise<Set<number>> {
  if (userIds.length === 0) return new Set();
  const rows =
    decoration.kind === 'avatarFrame'
      ? await ex.select({ userId: userAvatarFrames.userId }).from(userAvatarFrames).where(and(eq(userAvatarFrames.frameId, decoration.id), inArray(userAvatarFrames.userId, userIds)))
      : decoration.kind === 'customTitle'
        ? await ex.select({ userId: userCustomTitles.userId }).from(userCustomTitles).where(and(eq(userCustomTitles.titleId, decoration.id), inArray(userCustomTitles.userId, userIds)))
        : await ex.select({ userId: userRankingBars.userId }).from(userRankingBars).where(and(eq(userRankingBars.barId, decoration.id), inArray(userRankingBars.userId, userIds)));
  return new Set(rows.map((r) => r.userId));
}

/** 完賽結算時呼叫：發給還沒有這個裝飾的參賽選手 */
export async function grantEventDecoration(tx: Tx, event: EventRow, userIds: number[]): Promise<DecorationGrant[]> {
  const decoration = await eventDecoration(event, tx);
  if (!decoration) return [];
  return (await giveDecoration(tx, decoration, userIds)).map((userId) => ({ userId, decoration }));
}

export function decorationNotices(event: { name: string }, grants: DecorationGrant[]): NotificationInput[] {
  return grants.map(({ userId, decoration }) => ({
    userId,
    title: '獲得裝飾',
    body: `參加「${event.name}」，獲得${DECORATION_KIND_LABELS[decoration.kind]}「${decoration.name}」，可以到「稱號」頁套用。`,
    eventId: null,
    url: '/titles',
  }));
}
