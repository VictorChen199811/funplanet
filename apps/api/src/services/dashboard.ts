import type { Dashboard, DashboardPeriod, DashboardTrend, DashboardTrendPoint } from '@funplanet/shared';
import { taipeiWeekStart } from '@funplanet/domain';
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, ne, notInArray, sql, type AnyColumn } from 'drizzle-orm';
import { db } from '../db/client.js';
import { entries, events, ichibanDraws, pointLedger, products, redemptions, users } from '../db/schema.js';
import { notFound } from '../http.js';
import { currentSeason } from './config.js';
import { verifyLedger } from './rewards.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** 幾天內開賽還是草稿就提醒 */
const DRAFT_WARN_DAYS = 3;
/** 報名人數達名額幾成就提醒 */
const FULL_RATIO = 0.8;
/** 報名截止前幾小時提醒 */
const CLOSING_WARN_HOURS = 24;
/** 庫存剩幾件以下提醒 */
const LOW_STOCK = 3;
const ACTIVE_DAYS = 30;
/** 期間超過幾天，趨勢圖改以週為單位 */
const TREND_DAILY_MAX = 62;
/** 熱門商品列出幾項 */
const TOP_PRODUCTS = 5;

/** 台北時間某年某月一日零時；month 從 0 起算，可以超出範圍 */
function taipeiMonthStart(year: number, month: number) {
  const d = new Date(Date.UTC(year, month, 1));
  return new Date(`${d.toISOString().slice(0, 7)}-01T00:00:00+08:00`);
}

/** 台北時間今天零時 */
function taipeiDayStart(now: Date) {
  return new Date(`${taipeiDate(now)}T00:00:00+08:00`);
}

export async function periodRange(period: DashboardPeriod, now: Date) {
  if (period === 'season') {
    const season = await currentSeason(db, now);
    if (!season) throw notFound('還沒有建立賽季');
    return { from: season.startsAt, to: season.endsAt, seasonName: season.name };
  }
  if (period === 'week') {
    const from = taipeiWeekStart(now);
    return { from, to: new Date(from.getTime() + 7 * DAY_MS), seasonName: null };
  }
  if (period === 'today') {
    const from = taipeiDayStart(now);
    return { from, to: new Date(from.getTime() + DAY_MS), seasonName: null };
  }
  if (period === 'last_7_days') {
    // 含今天共七天
    const to = new Date(taipeiDayStart(now).getTime() + DAY_MS);
    return { from: new Date(to.getTime() - 7 * DAY_MS), to, seasonName: null };
  }
  const [y, m] = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit' })
    .format(now)
    .split('-')
    .map(Number) as [number, number];
  const offset = period === 'month' ? 0 : -1;
  return { from: taipeiMonthStart(y, m - 1 + offset), to: taipeiMonthStart(y, m + offset), seasonName: null };
}

const ref = (e: { id: number; name: string; startsAt: Date }) => ({ id: e.id, name: e.name, startsAt: e.startsAt.toISOString() });

async function todo(now: Date): Promise<Dashboard['todo']> {
  const [pending] = await db
    .select({ count: sql<number>`count(*)::int`, oldest: sql<Date | null>`min(${redemptions.createdAt})` })
    .from(redemptions)
    .where(eq(redemptions.status, 'pending'));

  const unfinalized = await db
    .select({ id: events.id, name: events.name, startsAt: events.startsAt })
    .from(events)
    .where(and(eq(events.state, 'finished'), isNull(events.finalizedAt)))
    .orderBy(asc(events.startsAt));

  const draftsSoon = await db
    .select({ id: events.id, name: events.name, startsAt: events.startsAt })
    .from(events)
    .where(and(eq(events.state, 'draft'), gte(events.startsAt, now), lt(events.startsAt, new Date(now.getTime() + DRAFT_WARN_DAYS * DAY_MS))))
    .orderBy(asc(events.startsAt));

  const open = await db
    .select({
      id: events.id,
      name: events.name,
      startsAt: events.startsAt,
      capacity: events.capacity,
      registrationClosesAt: events.registrationClosesAt,
      confirmed: sql<number>`count(${entries.id})::int`,
    })
    .from(events)
    .leftJoin(entries, and(eq(entries.eventId, events.id), eq(entries.status, 'confirmed')))
    .where(eq(events.state, 'registration'))
    .groupBy(events.id)
    .orderBy(asc(events.startsAt));
  const closingBy = now.getTime() + CLOSING_WARN_HOURS * 60 * 60 * 1000;
  const registration = open
    .filter((e) => {
      const closing = e.registrationClosesAt && e.registrationClosesAt.getTime() > now.getTime() && e.registrationClosesAt.getTime() <= closingBy;
      return e.confirmed >= e.capacity * FULL_RATIO || closing;
    })
    .map((e) => ({ ...ref(e), confirmed: e.confirmed, capacity: e.capacity, registrationClosesAt: e.registrationClosesAt?.toISOString() ?? null }));

  const lowStock = await db
    .select({ id: products.id, name: products.name, stock: products.stock })
    .from(products)
    .where(and(eq(products.active, true), isNotNull(products.stock), lte(products.stock, LOW_STOCK)))
    .orderBy(asc(products.stock), asc(products.sort));

  return {
    pendingRedemptions: pending?.count ?? 0,
    oldestPendingRedemptionAt: pending?.oldest ? new Date(pending.oldest).toISOString() : null,
    unfinalized: unfinalized.map(ref),
    draftsSoon: draftsSoon.map(ref),
    registration,
    lowStock: lowStock.map((p) => ({ id: p.id, name: p.name, stock: p.stock ?? 0 })),
  };
}

/** 台北時間的 YYYY-MM-DD */
const taipeiDate = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(d);
const dayOf = (col: AnyColumn) => sql<string>`to_char(${col} at time zone 'Asia/Taipei', 'YYYY-MM-DD')`;

/** 每日（或每週）的收入、報到、新會員與發出點數；算法和上方各欄位相同，加總會相等 */
async function trend(from: Date, to: Date): Promise<DashboardTrend> {
  const unit = (to.getTime() - from.getTime()) / DAY_MS > TREND_DAILY_MAX ? 'week' : 'day';
  const points: DashboardTrendPoint[] = [];
  const byDay = new Map<string, DashboardTrendPoint>();
  for (let t = taipeiDayStart(from).getTime(); t < to.getTime(); t += DAY_MS) {
    const day = new Date(t);
    const date = taipeiDate(day);
    const monday = taipeiWeekStart(day).getTime() === t;
    if (points.length === 0 || unit === 'day' || monday) {
      points.push({ date, endDate: date, income: 0, checkedIn: 0, joined: 0, pointsIssued: 0 });
    }
    const point = points[points.length - 1]!;
    point.endDate = date;
    byDay.set(date, point);
  }
  const add = (key: 'income' | 'checkedIn' | 'joined' | 'pointsIssued', rows: { day: string; value: number }[]) => {
    for (const r of rows) {
      const point = byDay.get(r.day);
      if (point) point[key] += r.value;
    }
  };

  const attended = await db
    .select({ day: dayOf(events.startsAt), checkedIn: sql<number>`count(*)::int`, fees: sql<number>`sum(${events.entryFee})::int` })
    .from(entries)
    .innerJoin(events, eq(entries.eventId, events.id))
    .where(
      and(
        eq(events.state, 'finished'),
        gte(events.startsAt, from),
        lt(events.startsAt, to),
        inArray(entries.status, ['confirmed', 'no_show']),
        isNotNull(entries.checkedInAt),
      ),
    )
    .groupBy(dayOf(events.startsAt));
  add('checkedIn', attended.map((r) => ({ day: r.day, value: r.checkedIn })));
  add('income', attended.map((r) => ({ day: r.day, value: r.fees })));
  add(
    'income',
    await db
      .select({ day: dayOf(ichibanDraws.createdAt), value: sql<number>`sum(${ichibanDraws.amount})::int` })
      .from(ichibanDraws)
      .where(and(gte(ichibanDraws.createdAt, from), lt(ichibanDraws.createdAt, to)))
      .groupBy(dayOf(ichibanDraws.createdAt)),
  );
  add(
    'joined',
    await db
      .select({ day: dayOf(users.createdAt), value: sql<number>`count(*)::int` })
      .from(users)
      .where(and(gte(users.createdAt, from), lt(users.createdAt, to)))
      .groupBy(dayOf(users.createdAt)),
  );
  add(
    'pointsIssued',
    await db
      .select({ day: dayOf(pointLedger.createdAt), value: sql<number>`sum(${pointLedger.delta})::int` })
      .from(pointLedger)
      .where(and(gt(pointLedger.delta, 0), notInArray(pointLedger.source, ['refund', 'bet_payout', 'bet_refund']), gte(pointLedger.createdAt, from), lt(pointLedger.createdAt, to)))
      .groupBy(dayOf(pointLedger.createdAt)),
  );
  return { unit, points };
}

/** 只有站長帳號看得到的經營概況 */
export async function dashboard(period: DashboardPeriod, now = new Date()): Promise<Dashboard> {
  const { from, to, seasonName } = await periodRange(period, now);
  const inPeriod = (col: typeof events.startsAt) => and(gte(col, from), lt(col, to));

  const [held] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(events)
    .where(and(eq(events.state, 'finished'), inPeriod(events.startsAt)));
  const [attendance] = await db
    .select({
      registered: sql<number>`count(*)::int`,
      checkedIn: sql<number>`count(${entries.checkedInAt})::int`,
      // 買命會讓同一人在同一場有多筆報名，人數以每場每人算一次
      // 開賽時沒到的會改成未到，完賽後還是正取的就是真的有上場
      participants: sql<number>`(count(distinct ${entries.userId}) filter (where ${entries.status} = 'confirmed'))::int`,
      registeredPeople: sql<number>`count(distinct (${entries.eventId}, ${entries.userId}))::int`,
      // 報到時在櫃台付報名費，所以報到一筆就是收一份
      entryFees: sql<number>`(coalesce(sum(${events.entryFee}) filter (where ${entries.checkedInAt} is not null), 0))::int`,
      paidEntries: sql<number>`(count(*) filter (where ${entries.checkedInAt} is not null and ${events.entryFee} > 0))::int`,
      checkedInPeople: sql<number>`(count(distinct (${entries.eventId}, ${entries.userId})) filter (where ${entries.checkedInAt} is not null))::int`,
    })
    .from(entries)
    .innerJoin(events, eq(entries.eventId, events.id))
    .where(and(eq(events.state, 'finished'), inPeriod(events.startsAt), inArray(entries.status, ['confirmed', 'no_show'])));

  const [ichiban] = await db
    .select({
      amount: sql<number>`coalesce(sum(${ichibanDraws.amount}), 0)::int`,
      draws: sql<number>`coalesce(sum(${ichibanDraws.draws}), 0)::int`,
    })
    .from(ichibanDraws)
    .where(and(gte(ichibanDraws.createdAt, from), lt(ichibanDraws.createdAt, to)));

  const [members] = await db
    .select({
      total: sql<number>`count(*)::int`,
      joined: sql<number>`(count(*) filter (where ${users.createdAt} >= ${from} and ${users.createdAt} < ${to}))::int`,
      outstanding: sql<number>`coalesce(sum(${users.pointBalance}), 0)::int`,
    })
    .from(users);
  const [active] = await db
    .select({ count: sql<number>`count(distinct ${entries.userId})::int` })
    .from(entries)
    .where(and(isNotNull(entries.checkedInAt), gt(entries.checkedInAt, new Date(now.getTime() - ACTIVE_DAYS * DAY_MS))));

  const [points] = await db
    .select({
      // 退款是把兌換掉的點數還回去，不算新發出的點數
      issued: sql<number>`coalesce(sum(${pointLedger.delta}) filter (where ${pointLedger.delta} > 0 and ${pointLedger.source} not in ('refund', 'bet_payout', 'bet_refund')), 0)::int`,
      redeemed: sql<number>`coalesce(-sum(${pointLedger.delta}) filter (where ${pointLedger.source} in ('redemption', 'refund')), 0)::int`,
    })
    .from(pointLedger)
    .where(and(gte(pointLedger.createdAt, from), lt(pointLedger.createdAt, to)));

  const productCount = sql<number>`count(*)::int`;
  const productPoints = sql<number>`sum(${redemptions.cost})::int`;
  const topProducts = await db
    .select({ id: products.id, name: products.name, count: productCount, points: productPoints })
    .from(redemptions)
    .innerJoin(products, eq(redemptions.productId, products.id))
    .where(
      and(
        ne(redemptions.status, 'cancelled'),
        isNull(redemptions.issuedByStaffId),
        gte(redemptions.createdAt, from),
        lt(redemptions.createdAt, to),
      ),
    )
    .groupBy(products.id)
    .orderBy(desc(productCount), desc(productPoints), asc(products.id))
    .limit(TOP_PRODUCTS);

  // 與上面的 redeemed 同一套算法，只是拆到每位會員
  const spent = sql<number>`(-sum(${pointLedger.delta}))::int`;
  const spenders = await db
    .select({ id: users.id, memberNo: users.memberNo, name: users.displayName, points: spent })
    .from(pointLedger)
    .innerJoin(users, eq(pointLedger.userId, users.id))
    .where(and(inArray(pointLedger.source, ['redemption', 'refund']), gte(pointLedger.createdAt, from), lt(pointLedger.createdAt, to)))
    .groupBy(users.id)
    .having(ne(spent, 0))
    .orderBy(desc(spent), asc(users.id));

  const ledger = await verifyLedger();

  return {
    period,
    from: from.toISOString(),
    to: to.toISOString(),
    seasonName,
    todo: await todo(now),
    events: {
      held: held?.count ?? 0,
      registered: attendance?.registered ?? 0,
      checkedIn: attendance?.checkedIn ?? 0,
      registeredPeople: attendance?.registeredPeople ?? 0,
      checkedInPeople: attendance?.checkedInPeople ?? 0,
    },
    income: {
      entryFees: attendance?.entryFees ?? 0,
      paidEntries: attendance?.paidEntries ?? 0,
      ichiban: ichiban?.amount ?? 0,
      ichibanDraws: ichiban?.draws ?? 0,
    },
    members: { total: members?.total ?? 0, joined: members?.joined ?? 0, participants: attendance?.participants ?? 0, active30: active?.count ?? 0 },
    points: { outstanding: members?.outstanding ?? 0, issued: points?.issued ?? 0, redeemed: points?.redeemed ?? 0, topProducts, spenders },
    trend: await trend(from, to),
    ledger: { ok: ledger.ok, problems: ledger.problems.length },
  };
}
