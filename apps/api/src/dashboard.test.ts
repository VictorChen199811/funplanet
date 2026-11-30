import type { Dashboard } from '@funplanet/shared';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { hashPassword } from './auth/crypto.js';
import { db, pool } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { periodRange } from './services/dashboard.js';
import { entries, events, ichibanDraws, pointLedger, productCategories, products, redemptions, seasons, staffAccounts, users, venues } from './db/schema.js';

const app = createApp();
const PASSWORD = 'dashboard-test-password';
const HOUR = 60 * 60 * 1000;

beforeAll(async () => {
  await runMigrations(db);
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await db.execute(
    sql`truncate ichiban_draws, seasons, point_ledger, redemptions, products, product_categories, scores, matches, entries, events, sessions, users, staff_accounts, venues restart identity cascade`,
  );
  await db.insert(venues).values({ id: 'taipei', name: '台北' });
  const passwordHash = await hashPassword(PASSWORD);
  await db.insert(staffAccounts).values([
    { username: 'admin', displayName: '站長', role: 'admin', passwordHash, mustChangePassword: false },
    { username: 'boss2', displayName: '另一位管理員', role: 'admin', passwordHash, mustChangePassword: false },
    { username: 'desk', displayName: '櫃台', role: 'staff', passwordHash, mustChangePassword: false },
  ]);
});

// 「本月」的過去場次：月初幾小時內跑測試時，往前推幾小時會落到上個月，最早只算到本月月初
async function hoursAgoThisMonth(now: number, hours: number) {
  const { from } = await periodRange('month', new Date(now));
  return new Date(Math.max(now - hours * HOUR, from.getTime()));
}

async function staff(username: string) {
  const agent = request.agent(app);
  await agent.post('/api/staff/auth/login').send({ username, password: PASSWORD }).expect(200);
  return agent;
}

describe('儀表板', () => {
  it('只有 admin 帳號看得到，其他管理員與工作人員都被擋下', async () => {
    await (await staff('admin')).get('/api/staff/dashboard').expect(200);
    await (await staff('boss2')).get('/api/staff/dashboard').expect(403);
    await (await staff('desk')).get('/api/staff/dashboard').expect(403);
    await request(app).get('/api/staff/dashboard').expect(401);
  });

  it('統計本月完賽場次、報到率、會員與待處理事項', async () => {
    const now = Date.now();
    const people = await db
      .insert(users)
      .values([0, 1, 2].map((i) => ({ memberNo: `M${i}`, displayName: `選手${i}` })))
      .returning();
    const [done, unfinalized, draft, full] = await db
      .insert(events)
      .values([
        { name: '已結算', venueId: 'taipei', startsAt: await hoursAgoThisMonth(now, 1), state: 'finished', finalizedAt: new Date() },
        { name: '未結算', venueId: 'taipei', startsAt: await hoursAgoThisMonth(now, 2), state: 'finished' },
        { name: '草稿', venueId: 'taipei', startsAt: new Date(now + 24 * HOUR), state: 'draft' },
        { name: '快額滿', venueId: 'taipei', startsAt: new Date(now + 48 * HOUR), state: 'registration', capacity: 2 },
      ])
      .returning();
    await db.insert(entries).values([
      { eventId: done!.id, userId: people[0]!.id, status: 'confirmed', checkedInAt: new Date() },
      // 買命：同一人同一場的第二、三筆，人次各算一次，人數只算一次
      { eventId: done!.id, userId: people[0]!.id, life: 2, status: 'confirmed', checkedInAt: new Date() },
      { eventId: done!.id, userId: people[0]!.id, life: 3, status: 'no_show' },
      // 同一人參加另一場，人數另外算一次
      { eventId: unfinalized!.id, userId: people[0]!.id, status: 'confirmed', checkedInAt: new Date() },
      { eventId: done!.id, userId: people[1]!.id, status: 'no_show' },
      { eventId: done!.id, userId: people[2]!.id, status: 'cancelled' },
      { eventId: full!.id, userId: people[0]!.id, status: 'confirmed' },
      { eventId: full!.id, userId: people[1]!.id, status: 'confirmed' },
    ]);
    const [category] = await db.insert(productCategories).values({ name: '周邊' }).returning();
    await db.insert(products).values({ name: '貼紙', cost: 10, stock: 1, active: true, categoryId: category!.id });
    await db.insert(redemptions).values({ userId: people[0]!.id, productName: '貼紙', cost: 10 });

    const res = await (await staff('admin')).get('/api/staff/dashboard?period=month').expect(200);
    const d = res.body as Dashboard;
    expect(d.events).toEqual({ held: 2, registered: 5, checkedIn: 3, registeredPeople: 3, checkedInPeople: 2 });
    expect(d.members).toEqual({ total: 3, joined: 3, participants: 1, active30: 1 });
    expect(d.todo.pendingRedemptions).toBe(1);
    expect(d.todo.unfinalized.map((e) => e.id)).toEqual([unfinalized!.id]);
    expect(d.todo.draftsSoon.map((e) => e.id)).toEqual([draft!.id]);
    expect(d.todo.registration).toMatchObject([{ id: full!.id, confirmed: 2, capacity: 2 }]);
    expect(d.todo.lowStock).toMatchObject([{ name: '貼紙', stock: 1 }]);
    expect(d.ledger.ok).toBe(true);
  });

  it('收入依已報到的報名費與一番賞登記計算，不含未到、未報到的保留席位與未完賽場次', async () => {
    const now = Date.now();
    const [u, v] = await db
      .insert(users)
      .values([1, 2].map((i) => ({ memberNo: `M${i}`, displayName: `選手${i}` })))
      .returning();
    const startsAt = await hoursAgoThisMonth(now, 1);
    const [paid, free, cancelled, upcoming] = await db
      .insert(events)
      .values([
        { name: '收費', venueId: 'taipei', startsAt, state: 'finished', entryFee: 200 },
        { name: '免費', venueId: 'taipei', startsAt, state: 'finished' },
        { name: '取消', venueId: 'taipei', startsAt, state: 'cancelled', entryFee: 500 },
        { name: '報名中', venueId: 'taipei', startsAt, state: 'registration', entryFee: 500 },
      ])
      .returning();
    const checkedInAt = new Date();
    await db.insert(entries).values([
      { eventId: paid!.id, userId: u!.id, status: 'confirmed', checkedInAt },
      { eventId: paid!.id, userId: u!.id, life: 2, status: 'confirmed', checkedInAt },
      { eventId: paid!.id, userId: u!.id, life: 3, status: 'cancelled', checkedInAt },
      { eventId: paid!.id, userId: v!.id, status: 'no_show' },
      { eventId: paid!.id, userId: v!.id, life: 2, status: 'confirmed', reserved: true },
      { eventId: free!.id, userId: u!.id, status: 'confirmed', checkedInAt },
      { eventId: cancelled!.id, userId: u!.id, status: 'confirmed', checkedInAt },
      { eventId: upcoming!.id, userId: u!.id, status: 'confirmed', checkedInAt },
    ]);
    const [boss] = await db.select().from(staffAccounts).limit(1);
    const [season] = await db
      .insert(seasons)
      .values({ name: 'S1', startsAt: new Date(now - 200 * 24 * HOUR), endsAt: new Date(now + 24 * HOUR) })
      .returning();
    const draw = { seasonId: season!.id, userId: u!.id, createdByStaffId: boss!.id };
    await db.insert(ichibanDraws).values([
      { ...draw, draws: 3, amount: 900 },
      { ...draw, draws: 1, amount: 300, createdAt: new Date(now - 100 * 24 * HOUR) },
    ]);
    const agent = await staff('admin');
    const month = await agent.get('/api/staff/dashboard?period=month').expect(200);
    expect((month.body as Dashboard).income).toEqual({ entryFees: 400, paidEntries: 2, ichiban: 900, ichibanDraws: 3 });
    const all = await agent.get('/api/staff/dashboard?period=season').expect(200);
    expect((all.body as Dashboard).income).toEqual({ entryFees: 400, paidEntries: 2, ichiban: 1200, ichibanDraws: 4 });

    // 趨勢加總要等於上方欄位；賽季超過 62 天以週為單位
    const total = (d: Dashboard, key: 'income' | 'checkedIn' | 'joined') => d.trend.points.reduce((a, p) => a + p[key], 0);
    for (const d of [month.body, all.body] as Dashboard[]) {
      expect(total(d, 'income')).toBe(d.income.entryFees + d.income.ichiban);
      expect(total(d, 'checkedIn')).toBe(d.events.checkedIn);
      expect(total(d, 'joined')).toBe(d.members.joined);
    }
    expect((month.body as Dashboard).trend.unit).toBe('day');
    expect((all.body as Dashboard).trend.unit).toBe('week');
    const weeks = (all.body as Dashboard).trend.points;
    expect(weeks.slice(1).every((p) => new Date(`${p.date}T00:00:00Z`).getUTCDay() === 1)).toBe(true);
  });

  it('熱門商品依兌換次數排序，不含已取消與後台發送的兌換券', async () => {
    const [user] = await db.insert(users).values({ memberNo: 'M1', displayName: '選手' }).returning();
    const [boss] = await db.select().from(staffAccounts).limit(1);
    const [category] = await db.insert(productCategories).values({ name: '周邊' }).returning();
    const [a, b, c] = await db
      .insert(products)
      .values(['貼紙', '發射器', '帽子'].map((name) => ({ name, cost: 10, categoryId: category!.id })))
      .returning();
    const r = (p: { id: number; name: string }, extra = {}) => ({ userId: user!.id, productId: p.id, productName: p.name, cost: 10, ...extra });
    await db.insert(redemptions).values([
      r(a!),
      r(b!),
      r(b!, { status: 'fulfilled' as const }),
      r(a!, { status: 'cancelled' as const }),
      r(a!, { issuedByStaffId: boss!.id, cost: 0 }),
      r(c!, { issuedByStaffId: boss!.id, cost: 0 }),
      r(c!, { createdAt: new Date(Date.now() - 100 * 24 * HOUR) }),
    ]);
    const res = await (await staff('admin')).get('/api/staff/dashboard?period=month').expect(200);
    expect((res.body as Dashboard).points.topProducts).toEqual([
      { id: b!.id, name: '發射器', count: 2, points: 20 },
      { id: a!.id, name: '貼紙', count: 1, points: 10 },
    ]);
  });

  it('會員花費點數扣除退回、由多到少，不含發點、手動扣點與期間外，加總等於兌換點數', async () => {
    const [a, b, c, , e] = await db
      .insert(users)
      .values([1, 2, 3, 4, 5].map((i) => ({ memberNo: `M${i}`, displayName: `選手${i}` })))
      .returning();
    let n = 0;
    const row = (userId: number, delta: number, source: 'adjust' | 'redemption' | 'refund', extra = {}) => ({
      userId, delta, source, createdAt: new Date(), balanceAfter: 0, reason: '測試', refKey: `test:${++n}`, prevHash: '', hash: `h${n}`, ...extra,
    });
    await db.insert(pointLedger).values([
      row(a!.id, 100, 'adjust'),
      row(a!.id, -30, 'redemption'),
      row(a!.id, -20, 'redemption'),
      row(a!.id, 20, 'refund'),
      row(b!.id, -80, 'redemption'),
      row(b!.id, -15, 'adjust'),
      row(b!.id, -500, 'redemption', { createdAt: new Date(Date.now() - 100 * 24 * HOUR) }),
      // 同期兌換又取消，抵銷為 0 不列出
      row(c!.id, -10, 'redemption'),
      row(c!.id, 10, 'refund'),
      // 上期兌換、這期取消
      row(e!.id, 25, 'refund'),
    ]);
    const res = await (await staff('admin')).get('/api/staff/dashboard?period=month').expect(200);
    const { spenders, redeemed } = (res.body as Dashboard).points;
    expect(spenders).toEqual([
      { id: b!.id, memberNo: 'M2', name: '選手2', points: 80 },
      { id: a!.id, memberNo: 'M1', name: '選手1', points: 30 },
      { id: e!.id, memberNo: 'M5', name: '選手5', points: -25 },
    ]);
    expect(spenders.reduce((sum, m) => sum + m.points, 0)).toBe(redeemed);
  });

  it('本週從台北時間週一起算，過去七天含今天', async () => {
    // 台北 2026/11/23（週一）00:30，UTC 還是週日
    const now = new Date('2026-11-22T16:30:00Z');
    const at = (day: string) => new Date(`${day}T00:00:00+08:00`);
    expect(await periodRange('week', now)).toMatchObject({ from: at('2026-11-23'), to: at('2026-11-30') });
    expect(await periodRange('today', now)).toMatchObject({ from: at('2026-11-23'), to: at('2026-11-24') });
    expect(await periodRange('last_7_days', now)).toMatchObject({ from: at('2026-11-17'), to: at('2026-11-24') });
    const agent = await staff('admin');
    for (const period of ['today', 'week', 'last_7_days']) await agent.get(`/api/staff/dashboard?period=${period}`).expect(200);
  });

  it('上月沒有資料時數字都是 0', async () => {
    const res = await (await staff('admin')).get('/api/staff/dashboard?period=last_month').expect(200);
    expect(res.body.events).toEqual({ held: 0, registered: 0, checkedIn: 0, registeredPeople: 0, checkedInPeople: 0 });
    expect(new Date(res.body.from) < new Date(res.body.to)).toBe(true);
  });
});
