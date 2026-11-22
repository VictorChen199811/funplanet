import type { Dashboard, DashboardPeriod } from '@funplanet/shared';
import { and, asc, eq, gt, gte, inArray, isNotNull, isNull, lt, lte, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { entries, events, pointLedger, products, redemptions, users } from '../db/schema.js';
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

/** 台北時間某年某月一日零時；month 從 0 起算，可以超出範圍 */
function taipeiMonthStart(year: number, month: number) {
  const d = new Date(Date.UTC(year, month, 1));
  return new Date(`${d.toISOString().slice(0, 7)}-01T00:00:00+08:00`);
}

async function periodRange(period: DashboardPeriod, now: Date) {
  if (period === 'season') {
    const season = await currentSeason(db, now);
    if (!season) throw notFound('還沒有建立賽季');
    return { from: season.startsAt, to: season.endsAt, seasonName: season.name };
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
      confirmed: sql<number>`(select count(*)::int from ${entries} where ${entries.eventId} = ${events.id} and ${entries.status} = 'confirmed')`,
    })
    .from(events)
    .where(eq(events.state, 'registration'))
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
    })
    .from(entries)
    .innerJoin(events, eq(entries.eventId, events.id))
    .where(and(eq(events.state, 'finished'), inPeriod(events.startsAt), inArray(entries.status, ['confirmed', 'no_show'])));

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
      issued: sql<number>`coalesce(sum(${pointLedger.delta}) filter (where ${pointLedger.delta} > 0 and ${pointLedger.source} <> 'refund'), 0)::int`,
      redeemed: sql<number>`coalesce(-sum(${pointLedger.delta}) filter (where ${pointLedger.source} in ('redemption', 'refund')), 0)::int`,
    })
    .from(pointLedger)
    .where(and(gte(pointLedger.createdAt, from), lt(pointLedger.createdAt, to)));

  const ledger = await verifyLedger();

  return {
    period,
    from: from.toISOString(),
    to: to.toISOString(),
    seasonName,
    todo: await todo(now),
    events: { held: held?.count ?? 0, registered: attendance?.registered ?? 0, checkedIn: attendance?.checkedIn ?? 0 },
    members: { total: members?.total ?? 0, joined: members?.joined ?? 0, active30: active?.count ?? 0 },
    points: { outstanding: members?.outstanding ?? 0, issued: points?.issued ?? 0, redeemed: points?.redeemed ?? 0 },
    ledger: { ok: ledger.ok, problems: ledger.problems.length },
  };
}
