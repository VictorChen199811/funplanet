import { shiftStampMonth, stampActiveWindow, stampClaimDeadline, stampDate, stampMonth, stampMonthWindow, stampStarted, tiersForMonth, type StampMonthWindow } from '@funplanet/domain';
import {
  DECORATION_KIND_LABELS,
  STAMP_ACTIVITIES,
  STAMP_CLAIM_GRACE_DAYS,
  STAMP_DAYS_MAX,
  describeStampReward,
  type StaffStampCard,
  type StaffStampTier,
  type StampActivity,
  type StampCard,
  type StampClaimResult,
  type StampDay,
  type StampTierInput,
} from '@funplanet/shared';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { db, type Executor, type Tx } from '../db/client.js';
import { boardPointAdjustments, challengeAttempts, entries, events, ichibanDraws, products, redemptions, stampCardSettings, stampClaims, stampTiers } from '../db/schema.js';
import { badRequest, conflict, notFound } from '../http.js';
import { writeAudit } from './audit.js';
import { giveDecoration, loadDecoration } from './eventDecorations.js';
import { applyPoints } from './rewards.js';

type TierRow = typeof stampTiers.$inferSelect;

/* ---------- 簽到：從既有的消費紀錄算出 ---------- */

/**
 * 期間內每人每天每種消費各一列。簽到不另外存表：
 * 比賽要有報到，依賽事日期；一番賞、夾娃娃機、館主挑戰依工作人員登記的時間。
 * 夾娃娃機的扣分是更正，不算；刪除的挑戰紀錄不算。
 */
function stampRows(w: StampMonthWindow, userId: number | null) {
  const from = sql`${w.from.toISOString()}::timestamptz`;
  const to = sql`${w.to.toISOString()}::timestamptz`;
  const day = (column: unknown) => sql`(${column} at time zone 'Asia/Taipei')::date`;
  const mine = (column: unknown) => (userId === null ? sql`` : sql` and ${column} = ${userId}`);
  return sql`
    select ${entries.userId} as user_id, ${day(events.startsAt)} as day, 'event' as activity
      from ${entries} inner join ${events} on ${entries.eventId} = ${events.id}
      where ${entries.checkedInAt} is not null and ${entries.status} <> 'cancelled'
        and ${events.startsAt} >= ${from} and ${events.startsAt} < ${to}${mine(entries.userId)}
    union
    select ${ichibanDraws.userId}, ${day(ichibanDraws.createdAt)}, 'ichiban'
      from ${ichibanDraws}
      where ${ichibanDraws.createdAt} >= ${from} and ${ichibanDraws.createdAt} < ${to}${mine(ichibanDraws.userId)}
    union
    select ${boardPointAdjustments.userId}, ${day(boardPointAdjustments.createdAt)}, 'claw'
      from ${boardPointAdjustments}
      where ${boardPointAdjustments.board} = 'claw' and ${boardPointAdjustments.delta} > 0
        and ${boardPointAdjustments.createdAt} >= ${from} and ${boardPointAdjustments.createdAt} < ${to}${mine(boardPointAdjustments.userId)}
    union
    select ${challengeAttempts.userId}, ${day(challengeAttempts.createdAt)}, 'challenge'
      from ${challengeAttempts}
      where ${challengeAttempts.deletedAt} is null
        and ${challengeAttempts.createdAt} >= ${from} and ${challengeAttempts.createdAt} < ${to}${mine(challengeAttempts.userId)}`;
}

/** 這位選手這個月有蓋章的日子，由早到晚；w 是 null（整個月在開始日期之前）時沒有 */
async function stampDays(ex: Executor, userId: number, w: StampMonthWindow | null): Promise<StampDay[]> {
  if (!w) return [];
  const result = await ex.execute<{ day: string; activity: StampActivity }>(sql`select to_char(s.day, 'YYYY-MM-DD') as day, s.activity from (${stampRows(w, userId)}) s order by s.day`);
  const byDay = new Map<string, Set<StampActivity>>();
  for (const r of result.rows) byDay.set(r.day, (byDay.get(r.day) ?? new Set()).add(r.activity));
  return [...byDay].map(([date, set]) => ({ date, activities: STAMP_ACTIVITIES.filter((a) => set.has(a)) }));
}

/* ---------- 開始日期 ---------- */

/** 簽到表開始的日期（台北時間 YYYY-MM-DD）；沒設定時是 null，代表不限 */
async function stampStartsOn(ex: Executor): Promise<string | null> {
  const [row] = await ex.select({ startsOn: stampCardSettings.startsOn }).from(stampCardSettings);
  return row?.startsOn ?? null;
}

/** 設定或清除開始日期；獎勵門檻可以在開始前先設好 */
export async function setStampCardStart(staffId: number, startsOn: string | null) {
  await db.transaction(async (tx) => {
    await tx.insert(stampCardSettings).values({ id: 1 }).onConflictDoNothing();
    const [before] = await tx.select().from(stampCardSettings).for('update');
    await tx.update(stampCardSettings).set({ startsOn, updatedAt: new Date() }).where(eq(stampCardSettings.id, 1));
    await writeAudit(tx, {
      staffId,
      action: 'stamp.settings.update',
      entityType: 'stamp_card_settings',
      entityId: '1',
      summary: startsOn ? `簽到表開始日期設為 ${startsOn}` : '取消簽到表開始日期',
      payload: { before: before?.startsOn ?? null, after: startsOn },
    });
  });
}

/* ---------- 門檻 ---------- */

interface TierView extends StaffStampTier {
  createdAt: Date;
  createdByStaffId: number;
}

/** 補上裝飾目前的名稱與圖片、商品名稱；統計欄位先填 0 */
async function tierViews(ex: Executor, rows: TierRow[]): Promise<TierView[]> {
  if (rows.length === 0) return [];
  const productIds = [...new Set(rows.map((t) => t.productId).filter((id): id is number => id !== null))];
  const items = productIds.length ? await ex.select({ id: products.id, name: products.name }).from(products).where(inArray(products.id, productIds)) : [];
  const names = new Map(items.map((p) => [p.id, p.name] as const));
  const decorations = new Map<string, Awaited<ReturnType<typeof loadDecoration>>>();
  for (const t of rows) {
    if (!t.decorationKind || !t.decorationId) continue;
    const key = `${t.decorationKind}:${t.decorationId}`;
    if (!decorations.has(key)) decorations.set(key, await loadDecoration(ex, t.decorationKind, t.decorationId));
  }
  return rows
    .map((t) => {
      const d = t.decorationKind && t.decorationId ? decorations.get(`${t.decorationKind}:${t.decorationId}`) : undefined;
      return {
        id: t.id,
        days: t.days,
        points: t.points,
        decoration:
          t.decorationKind && t.decorationId
            ? { kind: t.decorationKind, id: t.decorationId, name: d?.name ?? t.decorationName ?? t.decorationId, staticUrl: d?.staticUrl ?? null }
            : null,
        product: t.productId !== null ? { id: t.productId, name: names.get(t.productId) ?? '' } : null,
        disabled: t.disabled,
        holders: 0,
        reached: 0,
        claimed: 0,
        createdAt: t.createdAt,
        createdByStaffId: t.createdByStaffId,
      };
    })
    .sort((a, b) => a.days - b.days || a.id - b.id);
}

const rewardOf = (t: TierView) => ({ id: t.id, days: t.days, points: t.points, decoration: t.decoration, product: t.product });

/* ---------- 選手端 ---------- */

function windowOf(month: string, now: Date): StampMonthWindow {
  const w = stampMonthWindow(month);
  if (!w) throw badRequest('月份格式不正確');
  if (w.from > now) throw badRequest('這個月份還沒到');
  return w;
}

async function claimsOf(ex: Executor, userId: number, month: string) {
  return ex.select().from(stampClaims).where(and(eq(stampClaims.userId, userId), eq(stampClaims.month, month)));
}

/** 這個月達標、還沒領、而且還能領的門檻數 */
async function unclaimedIn(ex: Executor, userId: number, month: string, now: Date, all: TierView[], startsOn: string | null): Promise<number> {
  const month0 = stampMonthWindow(month);
  const w = month0 && stampActiveWindow(month0, startsOn);
  if (!w || !stampClaimDeadline(month, now, STAMP_CLAIM_GRACE_DAYS)) return 0;
  const tiers = tiersForMonth(all, month);
  if (tiers.length === 0) return 0;
  const [days, claims] = await Promise.all([stampDays(ex, userId, w), claimsOf(ex, userId, month)]);
  const done = new Set(claims.map((c) => c.tierId));
  return tiers.filter((t) => t.days <= days.length && !done.has(t.id)).length;
}

export async function stampCard(userId: number, monthInput: string | null, now = new Date(), ex: Executor = db): Promise<StampCard> {
  const thisMonth = stampMonth(now);
  const month = monthInput ?? thisMonth;
  const startsOn = await stampStartsOn(ex);
  const w = stampActiveWindow(windowOf(month, now), startsOn);
  const [days, claims, rows] = await Promise.all([stampDays(ex, userId, w), claimsOf(ex, userId, month), ex.select().from(stampTiers)]);
  const all = await tierViews(ex, rows);
  const done = new Set(claims.map((c) => c.tierId));
  // 開始日期之前的月份沒有獎勵可領，但門檻照樣列出來讓選手先看到
  const until = w ? stampClaimDeadline(month, now, STAMP_CLAIM_GRACE_DAYS) : null;
  // 停用的門檻不再開放，但這個月已經領過的仍然列出來
  const shown = new Set([...tiersForMonth(all, month).map((t) => t.id), ...done]);
  return {
    month,
    today: stampDate(now),
    current: month === thisMonth,
    days,
    count: days.length,
    tiers: all
      .filter((t) => shown.has(t.id))
      .map((t) => ({ ...rewardOf(t), claimed: done.has(t.id), claimable: until !== null && !t.disabled && !done.has(t.id) && t.days <= days.length })),
    claimUntil: until?.toISOString() ?? null,
    previousUnclaimed: month === thisMonth ? await unclaimedIn(ex, userId, shiftStampMonth(month, -1), now, all, startsOn) : 0,
    startsOn,
    started: stampStarted(now, startsOn),
  };
}

/** 選手自己領一個門檻的獎勵；每人每月每個門檻只領一次 */
export async function claimStampTier(userId: number, month: string, tierId: number, now = new Date()): Promise<StampClaimResult> {
  const startsOn = await stampStartsOn(db);
  const w = stampActiveWindow(windowOf(month, now), startsOn);
  if (!w) throw badRequest(`簽到表從 ${startsOn} 開始，這個月份沒有獎勵`);
  if (!stampClaimDeadline(month, now, STAMP_CLAIM_GRACE_DAYS)) throw badRequest('這個月份的獎勵已經過了領取期限');
  const granted = await db.transaction(async (tx) => {
    const [row] = await tx.select().from(stampTiers).where(eq(stampTiers.id, tierId)).for('share');
    if (!row) throw notFound('找不到這個獎勵');
    const [tier] = tiersForMonth(await tierViews(tx, [row]), month);
    if (!tier) throw badRequest('這個獎勵目前沒有開放');
    const days = await stampDays(tx, userId, w);
    if (days.length < tier.days) throw badRequest(`這個月累計簽到 ${days.length} 天，還差 ${tier.days - days.length} 天才能領`);
    const label = describeStampReward(tier, DECORATION_KIND_LABELS);
    const [claim] = await tx.insert(stampClaims).values({ userId, month, tierId: tier.id, days: days.length, label }).onConflictDoNothing().returning();
    if (!claim) throw conflict('這個獎勵已經領過了');
    const reason = `簽到表 ${month} 累計 ${tier.days} 天獎勵`;
    let points = 0;
    if (tier.points > 0) {
      const done = await applyPoints(tx, { userId, delta: tier.points, source: 'stamp', refKey: `stamp:${month}:${tier.id}:user:${userId}`, reason });
      if (done) points = tier.points;
    }
    let decoration = false;
    if (tier.decoration) {
      const d = await loadDecoration(tx, tier.decoration.kind, tier.decoration.id);
      // 裝飾在設定後被停用時就不發，其他獎勵照發
      if (d) decoration = (await giveDecoration(tx, d, [userId])).length > 0;
    }
    let redemptionId: number | null = null;
    if (tier.product) {
      const [p] = await tx.select().from(products).where(eq(products.id, tier.product.id)).for('update');
      if (p) {
        // 已經達標了，庫存不足也照發，只是不再往下扣
        if (p.stock !== null && p.stock > 0) await tx.update(products).set({ stock: p.stock - 1 }).where(eq(products.id, p.id));
        // 記在設定這個獎勵的工作人員名下，和選手用點數兌換的分開，不佔每人限購數量
        const [r] = await tx
          .insert(redemptions)
          .values({ userId, productId: p.id, productName: p.name, cost: 0, status: 'pending', issuedByStaffId: tier.createdByStaffId, issueNote: reason })
          .returning();
        redemptionId = r!.id;
      }
    }
    await tx.update(stampClaims).set({ points, decorationGranted: decoration, redemptionId }).where(eq(stampClaims.id, claim.id));
    return { label, points, decoration, voucher: redemptionId !== null };
  });
  return { card: await stampCard(userId, month, now), ...granted };
}

/* ---------- 工作台 ---------- */

export async function staffStampCard(now = new Date(), ex: Executor = db): Promise<StaffStampCard> {
  const month = stampMonth(now);
  const startsOn = await stampStartsOn(ex);
  const w = stampActiveWindow(stampMonthWindow(month)!, startsOn);
  const [rows, counts, holders, claimed] = await Promise.all([
    ex.select().from(stampTiers),
    w
      ? ex.execute<{ days: number; people: number }>(
          sql`select t.days::int as days, count(*)::int as people from (select s.user_id, count(distinct s.day) as days from (${stampRows(w, null)}) s group by s.user_id) t group by t.days`,
        )
      : { rows: [] as { days: number; people: number }[] },
    ex
      .select({ tierId: stampClaims.tierId, n: sql<number>`count(*)::int` })
      .from(stampClaims)
      .groupBy(stampClaims.tierId),
    ex
      .select({ tierId: stampClaims.tierId, n: sql<number>`count(*)::int` })
      .from(stampClaims)
      .where(eq(stampClaims.month, month))
      .groupBy(stampClaims.tierId),
  ]);
  const held = new Map(holders.map((h) => [h.tierId, h.n] as const));
  const done = new Map(claimed.map((h) => [h.tierId, h.n] as const));
  const spread = counts.rows;
  const tiers = (await tierViews(ex, rows)).map(({ createdAt: _createdAt, createdByStaffId: _staff, ...t }) => ({
    ...t,
    holders: held.get(t.id) ?? 0,
    reached: spread.filter((s) => s.days >= t.days).reduce((sum, s) => sum + s.people, 0),
    claimed: done.get(t.id) ?? 0,
  }));
  return {
    month,
    participants: spread.reduce((sum, s) => sum + s.people, 0),
    stamps: spread.reduce((sum, s) => sum + s.days * s.people, 0),
    tiers,
    startsOn,
    started: stampStarted(now, startsOn),
  };
}

/** 檢查獎勵設定，回傳要寫進資料表的欄位 */
async function rewardColumns(ex: Executor, input: StampTierInput) {
  if (!Number.isInteger(input.days) || input.days < 1 || input.days > STAMP_DAYS_MAX) throw badRequest(`天數門檻必須是 1 到 ${STAMP_DAYS_MAX}`);
  if (!Number.isInteger(input.points) || input.points < 0) throw badRequest('點數必須是 0 以上的整數');
  if (input.points === 0 && !input.decoration && input.productId === null) throw badRequest('請至少設定一項獎勵：點數、裝飾或實體兌換券');
  let decorationName: string | null = null;
  if (input.decoration) {
    const d = await loadDecoration(ex, input.decoration.kind, input.decoration.id);
    if (!d) throw badRequest('請選擇已啟用的裝飾');
    decorationName = d.name;
  }
  if (input.productId !== null) {
    const [p] = await ex.select().from(products).where(eq(products.id, input.productId));
    if (!p) throw badRequest('找不到這個商品');
    if (p.avatarFrameId || p.customTitleId || p.rankingBarId) throw badRequest('裝飾類商品不能當作實體兌換券，請改用「裝飾」欄位');
  }
  return {
    days: input.days,
    points: input.points,
    decorationKind: input.decoration?.kind ?? null,
    decorationId: input.decoration?.id ?? null,
    decorationName,
    productId: input.productId,
  };
}

function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } } | null;
  return e?.code === '23505' || e?.cause?.code === '23505';
}

const duplicateDays = (days: number) => conflict(`已經有 ${days} 天的獎勵；同一個天數只能有一個啟用中的獎勵`);

async function tierLabel(ex: Executor, row: TierRow): Promise<string> {
  const [view] = await tierViews(ex, [row]);
  return describeStampReward(view!, DECORATION_KIND_LABELS);
}

export async function createStampTier(staffId: number, input: StampTierInput) {
  await db
    .transaction(async (tx) => {
      const values = await rewardColumns(tx, input);
      const [row] = await tx
        .insert(stampTiers)
        .values({ ...values, createdByStaffId: staffId })
        .returning();
      await writeAudit(tx, {
        staffId,
        action: 'stamp.tier.create',
        entityType: 'stamp_tier',
        entityId: String(row!.id),
        summary: `新增簽到獎勵：累計 ${row!.days} 天得 ${await tierLabel(tx, row!)}`,
        payload: { tierId: row!.id, ...values },
      });
    })
    .catch((err) => {
      if (isUniqueViolation(err)) throw duplicateDays(input.days);
      throw err;
    });
}

async function lockTier(tx: Tx, tierId: number) {
  const [tier] = await tx.select().from(stampTiers).where(eq(stampTiers.id, tierId)).for('update');
  if (!tier) throw notFound('找不到這個獎勵');
  const [held] = await tx.select({ n: sql<number>`count(*)::int` }).from(stampClaims).where(eq(stampClaims.tierId, tier.id));
  return { tier, holders: held?.n ?? 0 };
}

/** 已經有人領過的獎勵只能停用或重新啟用，不能改天數和獎勵 */
export async function updateStampTier(staffId: number, tierId: number, input: Partial<StampTierInput> & { disabled?: boolean }) {
  const { disabled, ...reward } = input;
  let days = input.days ?? 0;
  await db
    .transaction(async (tx) => {
      const { tier, holders } = await lockTier(tx, tierId);
      days = input.days ?? tier.days;
      const changesReward = Object.keys(reward).length > 0;
      if (changesReward && holders > 0) throw badRequest(`已經有 ${holders} 人次領過這個獎勵，不能修改天數和獎勵，只能停用後另外新增`);
      const values = changesReward
        ? await rewardColumns(tx, {
            days: reward.days ?? tier.days,
            points: reward.points ?? tier.points,
            decoration: reward.decoration !== undefined ? reward.decoration : tier.decorationKind && tier.decorationId ? { kind: tier.decorationKind, id: tier.decorationId } : null,
            productId: reward.productId !== undefined ? reward.productId : tier.productId,
          })
        : {};
      const [row] = await tx
        .update(stampTiers)
        .set({ ...values, ...(disabled !== undefined ? { disabled } : {}), updatedAt: new Date() })
        .where(eq(stampTiers.id, tier.id))
        .returning();
      const toggled = disabled !== undefined && disabled !== tier.disabled;
      await writeAudit(tx, {
        staffId,
        action: 'stamp.tier.update',
        entityType: 'stamp_tier',
        entityId: String(tier.id),
        summary: toggled ? `${row!.disabled ? '停用' : '重新啟用'}累計 ${row!.days} 天的簽到獎勵` : `修改簽到獎勵：累計 ${row!.days} 天得 ${await tierLabel(tx, row!)}`,
        payload: { tierId: tier.id, before: tier, after: row! },
      });
    })
    .catch((err) => {
      if (isUniqueViolation(err)) throw duplicateDays(days);
      throw err;
    });
}

export async function deleteStampTier(staffId: number, tierId: number) {
  await db.transaction(async (tx) => {
    const { tier, holders } = await lockTier(tx, tierId);
    if (holders > 0) throw badRequest(`已經有 ${holders} 人次領過這個獎勵，不能刪除，只能停用`);
    await tx.delete(stampTiers).where(eq(stampTiers.id, tier.id));
    await writeAudit(tx, {
      staffId,
      action: 'stamp.tier.delete',
      entityType: 'stamp_tier',
      entityId: String(tier.id),
      summary: `刪除累計 ${tier.days} 天的簽到獎勵`,
      payload: { tierId: tier.id, before: tier },
    });
  });
}
