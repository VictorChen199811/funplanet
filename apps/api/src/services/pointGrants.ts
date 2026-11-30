import { pointGrantWindow, type GrantWindow } from '@funplanet/domain';
import type { PointGrantActivity, PointGrantBatch, PointGrantFilter, PointGrantPreview, PointGrantRecipient } from '@funplanet/shared';
import { POINT_GRANT_ACTIVITY_LABELS, POINT_GRANT_RANGE_LABELS } from '@funplanet/shared';
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, lt, ne, type SQL } from 'drizzle-orm';
import { db, type Executor } from '../db/client.js';
import { boardPointAdjustments, entries, events, ichibanDraws, pointGrants, staffAccounts, users } from '../db/schema.js';
import { badRequest } from '../http.js';
import { writeAudit } from './audit.js';
import { createNotifications, sendPush, type NotificationInput } from './notify.js';
import { applyPoints } from './rewards.js';

function windowOf(filter: PointGrantFilter, now: Date): GrantWindow {
  const window = pointGrantWindow(filter.range, filter.date, now);
  if (!window) throw badRequest('請選擇正確的日期');
  if (filter.range !== 'all' && filter.activities.length === 0) throw badRequest('請至少勾選一種活動');
  return window;
}

function within(column: Parameters<typeof gte>[0], w: GrantWindow): SQL[] {
  return [...(w.from ? [gte(column, w.from)] : []), ...(w.to ? [lt(column, w.to)] : [])];
}

/** 期間內有參與這項活動的人 */
async function participants(ex: Executor, activity: PointGrantActivity, w: GrantWindow): Promise<number[]> {
  switch (activity) {
    case 'event': {
      // 有報到才算，依賽事日期
      const rows = await ex
        .selectDistinct({ userId: entries.userId })
        .from(entries)
        .innerJoin(events, eq(entries.eventId, events.id))
        .where(and(isNotNull(entries.checkedInAt), ne(entries.status, 'cancelled'), ...within(events.startsAt, w)));
      return rows.map((r) => r.userId);
    }
    case 'ichiban': {
      const rows = await ex.selectDistinct({ userId: ichibanDraws.userId }).from(ichibanDraws).where(and(...within(ichibanDraws.createdAt, w)));
      return rows.map((r) => r.userId);
    }
    case 'claw': {
      // 扣分是更正，不算有玩
      const rows = await ex
        .selectDistinct({ userId: boardPointAdjustments.userId })
        .from(boardPointAdjustments)
        .where(and(eq(boardPointAdjustments.board, 'claw'), gt(boardPointAdjustments.delta, 0), ...within(boardPointAdjustments.createdAt, w)));
      return rows.map((r) => r.userId);
    }
  }
}

async function recipientsOf(ex: Executor, filter: PointGrantFilter, w: GrantWindow): Promise<PointGrantRecipient[]> {
  const columns = { userId: users.id, memberNo: users.memberNo, displayName: users.displayName };
  // 全部會員：填完選手資料的人（小孩帳號建立時就算填完）
  if (filter.range === 'all') return ex.select(columns).from(users).where(isNotNull(users.profileCompletedAt)).orderBy(asc(users.id));
  const ids = new Set<number>();
  for (const activity of new Set(filter.activities)) for (const id of await participants(ex, activity, w)) ids.add(id);
  if (ids.size === 0) return [];
  return ex.select(columns).from(users).where(inArray(users.id, [...ids])).orderBy(asc(users.id));
}

export async function previewPointGrant(filter: PointGrantFilter, now = new Date()): Promise<PointGrantPreview> {
  const w = windowOf(filter, now);
  return { from: w.from?.toISOString() ?? null, to: w.to?.toISOString() ?? null, recipients: await recipientsOf(db, filter, w) };
}

/** 一句話描述發給誰，用在稽核紀錄 */
export function describeFilter(filter: PointGrantFilter): string {
  if (filter.range === 'all') return POINT_GRANT_RANGE_LABELS.all;
  const when = filter.range === 'day' ? filter.date! : POINT_GRANT_RANGE_LABELS[filter.range];
  return `${when}有參與${filter.activities.map((a) => POINT_GRANT_ACTIVITY_LABELS[a]).join('、')}的人`;
}

export async function grantPoints(input: { staffId: number; filter: PointGrantFilter; points: number; reason: string }, now = new Date()) {
  const reason = input.reason.trim();
  if (!reason) throw badRequest('請填寫普發原因');
  if (!Number.isInteger(input.points) || input.points <= 0) throw badRequest('點數必須是正整數');
  const filter: PointGrantFilter = {
    range: input.filter.range,
    date: input.filter.range === 'day' ? input.filter.date : null,
    activities: input.filter.range === 'all' ? [] : [...new Set(input.filter.activities)],
  };
  const w = windowOf(filter, now);
  const { batch, notices } = await db.transaction(async (tx) => {
    const people = await recipientsOf(tx, filter, w);
    if (people.length === 0) throw badRequest('沒有符合條件的會員');
    const [batch] = await tx
      .insert(pointGrants)
      .values({ points: input.points, reason, filter, fromAt: w.from, toAt: w.to, createdByStaffId: input.staffId })
      .returning();
    const granted: number[] = [];
    for (const p of people) {
      const done = await applyPoints(tx, {
        userId: p.userId,
        delta: input.points,
        source: 'grant',
        refKey: `grant:${batch!.id}:user:${p.userId}`,
        reason,
        staffId: input.staffId,
      });
      if (done) granted.push(p.userId);
    }
    await tx.update(pointGrants).set({ recipients: granted.length }).where(eq(pointGrants.id, batch!.id));
    await writeAudit(tx, {
      staffId: input.staffId,
      action: 'points.grant',
      entityType: 'point_grant',
      entityId: String(batch!.id),
      summary: `普發 ${input.points} 點給${describeFilter(filter)}，共 ${granted.length} 人：${reason}`,
      payload: { filter, from: w.from?.toISOString() ?? null, to: w.to?.toISOString() ?? null, points: input.points, reason, userIds: granted },
    });
    const notices: NotificationInput[] = granted.map((userId) => ({
      userId,
      title: '獲得點數',
      body: `${reason}，送你 ${input.points} 點，可以到點數商城兌換商品。`,
      eventId: null,
      url: '/shop',
    }));
    await createNotifications(tx, notices);
    return { batch: { ...batch!, recipients: granted.length }, notices };
  });
  await sendPush(notices);
  return batch;
}

export async function listPointGrants(): Promise<PointGrantBatch[]> {
  const rows = await db
    .select({ grant: pointGrants, staffName: staffAccounts.displayName })
    .from(pointGrants)
    .innerJoin(staffAccounts, eq(pointGrants.createdByStaffId, staffAccounts.id))
    .orderBy(desc(pointGrants.id))
    .limit(50);
  return rows.map(({ grant: g, staffName }) => ({
    id: g.id,
    points: g.points,
    reason: g.reason,
    filter: g.filter,
    from: g.fromAt?.toISOString() ?? null,
    to: g.toAt?.toISOString() ?? null,
    recipients: g.recipients,
    staffName,
    createdAt: g.createdAt.toISOString(),
  }));
}
