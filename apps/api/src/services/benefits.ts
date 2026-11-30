import { benefitWindow, type BenefitWindow } from '@funplanet/domain';
import type { BenefitActivity, BenefitDecorationRef, BenefitFilter, BenefitGrant, BenefitPreview, EventDecoration } from '@funplanet/shared';
import { BENEFIT_ACTIVITY_LABELS, BENEFIT_RANGE_LABELS, DECORATION_KIND_LABELS } from '@funplanet/shared';
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, lt, ne, type SQL } from 'drizzle-orm';
import { db, type Executor } from '../db/client.js';
import { benefitGrants, boardPointAdjustments, entries, events, ichibanDraws, staffAccounts, users } from '../db/schema.js';
import { badRequest } from '../http.js';
import { writeAudit } from './audit.js';
import { decorationOwners, giveDecoration, loadDecoration } from './eventDecorations.js';
import { createNotifications, sendPush, type NotificationInput } from './notify.js';
import { applyPoints } from './rewards.js';

function windowOf(filter: BenefitFilter, now: Date): BenefitWindow {
  const window = benefitWindow(filter.range, filter.date, now);
  if (!window) throw badRequest('請選擇正確的日期');
  if (filter.range !== 'all' && filter.activities.length === 0) throw badRequest('請至少勾選一種活動');
  return window;
}

function within(column: Parameters<typeof gte>[0], w: BenefitWindow): SQL[] {
  return [...(w.from ? [gte(column, w.from)] : []), ...(w.to ? [lt(column, w.to)] : [])];
}

/** 期間內有參與這項活動的人 */
async function participants(ex: Executor, activity: BenefitActivity, w: BenefitWindow): Promise<number[]> {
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

interface Person {
  userId: number;
  memberNo: string;
  displayName: string;
}

async function peopleOf(ex: Executor, filter: BenefitFilter, w: BenefitWindow): Promise<Person[]> {
  const columns = { userId: users.id, memberNo: users.memberNo, displayName: users.displayName };
  // 全部會員：填完選手資料的人（小孩帳號建立時就算填完）
  if (filter.range === 'all') return ex.select(columns).from(users).where(isNotNull(users.profileCompletedAt)).orderBy(asc(users.id));
  const ids = new Set<number>();
  for (const activity of new Set(filter.activities)) for (const id of await participants(ex, activity, w)) ids.add(id);
  if (ids.size === 0) return [];
  return ex.select(columns).from(users).where(inArray(users.id, [...ids])).orderBy(asc(users.id));
}

async function enabledDecoration(ex: Executor, ref: BenefitDecorationRef | null): Promise<EventDecoration | null> {
  if (!ref) return null;
  const decoration = await loadDecoration(ex, ref.kind, ref.id);
  if (!decoration) throw badRequest('請選擇已啟用的裝飾');
  return decoration;
}

export async function previewBenefit(filter: BenefitFilter, decorationRef: BenefitDecorationRef | null, now = new Date()): Promise<BenefitPreview> {
  const w = windowOf(filter, now);
  const decoration = await enabledDecoration(db, decorationRef);
  const people = await peopleOf(db, filter, w);
  const owners = decoration ? await decorationOwners(db, decoration, people.map((p) => p.userId)) : new Set<number>();
  return {
    from: w.from?.toISOString() ?? null,
    to: w.to?.toISOString() ?? null,
    recipients: people.map((p) => ({ ...p, ownsDecoration: owners.has(p.userId) })),
  };
}

/** 一句話描述發給誰，用在稽核紀錄 */
export function describeFilter(filter: BenefitFilter): string {
  if (filter.range === 'all') return BENEFIT_RANGE_LABELS.all;
  const when = filter.range === 'day' ? filter.date! : BENEFIT_RANGE_LABELS[filter.range];
  return `${when}有參與${filter.activities.map((a) => BENEFIT_ACTIVITY_LABELS[a]).join('、')}的人`;
}

function noticeFor(userId: number, reason: string, points: number, decoration: EventDecoration | null): NotificationInput {
  const item = decoration ? `${DECORATION_KIND_LABELS[decoration.kind]}「${decoration.name}」` : '';
  const body =
    points > 0 && decoration
      ? `${reason}，送你 ${points} 點和${item}。點數可以到點數商城兌換商品，裝飾可以到「稱號」頁套用。`
      : decoration
        ? `${reason}，送你${item}，可以到「稱號」頁套用。`
        : `${reason}，送你 ${points} 點，可以到點數商城兌換商品。`;
  return { userId, title: '獲得福利', body, eventId: null, url: decoration ? '/titles' : '/shop' };
}

export interface BenefitInput {
  staffId: number;
  filter: BenefitFilter;
  points: number;
  decoration: BenefitDecorationRef | null;
  reason: string;
}

export async function grantBenefit(input: BenefitInput, now = new Date()) {
  const reason = input.reason.trim();
  if (!reason) throw badRequest('請填寫發放原因');
  if (!Number.isInteger(input.points) || input.points < 0) throw badRequest('點數必須是 0 以上的整數');
  if (input.points === 0 && !input.decoration) throw badRequest('請填寫點數或選擇裝飾');
  const filter: BenefitFilter = {
    range: input.filter.range,
    date: input.filter.range === 'day' ? input.filter.date : null,
    activities: input.filter.range === 'all' ? [] : [...new Set(input.filter.activities)],
  };
  const w = windowOf(filter, now);
  const { grant, notices } = await db.transaction(async (tx) => {
    const decoration = await enabledDecoration(tx, input.decoration);
    const people = await peopleOf(tx, filter, w);
    if (people.length === 0) throw badRequest('沒有符合條件的會員');
    const [grant] = await tx
      .insert(benefitGrants)
      .values({
        points: input.points,
        decorationKind: decoration?.kind ?? null,
        decorationId: decoration?.id ?? null,
        decorationName: decoration?.name ?? null,
        reason,
        filter,
        fromAt: w.from,
        toAt: w.to,
        createdByStaffId: input.staffId,
      })
      .returning();
    const pointed = new Set<number>();
    if (input.points > 0) {
      for (const p of people) {
        const done = await applyPoints(tx, {
          userId: p.userId,
          delta: input.points,
          source: 'benefit',
          refKey: `benefit:${grant!.id}:user:${p.userId}`,
          reason,
          staffId: input.staffId,
        });
        if (done) pointed.add(p.userId);
      }
    }
    const decorated = new Set(decoration ? await giveDecoration(tx, decoration, people.map((p) => p.userId)) : []);
    const got = people.map((p) => p.userId).filter((id) => pointed.has(id) || decorated.has(id));
    if (got.length === 0) throw badRequest('名單上的會員都已經有這個裝飾，沒有人會拿到東西');
    await tx.update(benefitGrants).set({ recipients: got.length, decorationRecipients: decorated.size }).where(eq(benefitGrants.id, grant!.id));

    const parts = [
      ...(input.points > 0 ? [`每人 ${input.points} 點`] : []),
      ...(decoration ? [`${DECORATION_KIND_LABELS[decoration.kind]}「${decoration.name}」${decorated.size < people.length ? `（${people.length - decorated.size} 人已有）` : ''}`] : []),
    ];
    await writeAudit(tx, {
      staffId: input.staffId,
      action: 'benefit.grant',
      entityType: 'benefit_grant',
      entityId: String(grant!.id),
      summary: `發放福利給${describeFilter(filter)}，共 ${got.length} 人：${parts.join('、')}。原因：${reason}`,
      payload: {
        filter,
        from: w.from?.toISOString() ?? null,
        to: w.to?.toISOString() ?? null,
        points: input.points,
        decoration,
        reason,
        pointUserIds: [...pointed],
        decorationUserIds: [...decorated],
      },
    });
    const notices = got.map((userId) => noticeFor(userId, reason, pointed.has(userId) ? input.points : 0, decorated.has(userId) ? decoration : null));
    await createNotifications(tx, notices);
    return { grant: { ...grant!, recipients: got.length, decorationRecipients: decorated.size }, notices };
  });
  await sendPush(notices);
  return grant;
}

export async function listBenefits(): Promise<BenefitGrant[]> {
  const rows = await db
    .select({ grant: benefitGrants, staffName: staffAccounts.displayName })
    .from(benefitGrants)
    .innerJoin(staffAccounts, eq(benefitGrants.createdByStaffId, staffAccounts.id))
    .orderBy(desc(benefitGrants.id))
    .limit(50);
  return rows.map(({ grant: g, staffName }) => ({
    id: g.id,
    points: g.points,
    decoration: g.decorationKind && g.decorationId ? { kind: g.decorationKind, id: g.decorationId, name: g.decorationName ?? g.decorationId } : null,
    reason: g.reason,
    filter: g.filter,
    from: g.fromAt?.toISOString() ?? null,
    to: g.toAt?.toISOString() ?? null,
    recipients: g.recipients,
    decorationRecipients: g.decorationRecipients,
    staffName,
    createdAt: g.createdAt.toISOString(),
  }));
}
