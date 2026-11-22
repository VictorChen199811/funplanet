import type { Dashboard } from '@funplanet/shared';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { hashPassword } from './auth/crypto.js';
import { db, pool } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { entries, events, productCategories, products, redemptions, staffAccounts, users, venues } from './db/schema.js';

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
    sql`truncate point_ledger, redemptions, products, product_categories, scores, matches, entries, events, sessions, users, staff_accounts, venues restart identity cascade`,
  );
  await db.insert(venues).values({ id: 'taipei', name: '台北' });
  const passwordHash = await hashPassword(PASSWORD);
  await db.insert(staffAccounts).values([
    { username: 'admin', displayName: '站長', role: 'admin', passwordHash, mustChangePassword: false },
    { username: 'boss2', displayName: '另一位管理員', role: 'admin', passwordHash, mustChangePassword: false },
    { username: 'desk', displayName: '櫃台', role: 'staff', passwordHash, mustChangePassword: false },
  ]);
});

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
        { name: '已結算', venueId: 'taipei', startsAt: new Date(now - HOUR), state: 'finished', finalizedAt: new Date() },
        { name: '未結算', venueId: 'taipei', startsAt: new Date(now - 2 * HOUR), state: 'finished' },
        { name: '草稿', venueId: 'taipei', startsAt: new Date(now + 24 * HOUR), state: 'draft' },
        { name: '快額滿', venueId: 'taipei', startsAt: new Date(now + 48 * HOUR), state: 'registration', capacity: 2 },
      ])
      .returning();
    await db.insert(entries).values([
      { eventId: done!.id, userId: people[0]!.id, status: 'confirmed', checkedInAt: new Date() },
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
    expect(d.events).toEqual({ held: 2, registered: 2, checkedIn: 1 });
    expect(d.members).toEqual({ total: 3, joined: 3, active30: 1 });
    expect(d.todo.pendingRedemptions).toBe(1);
    expect(d.todo.unfinalized.map((e) => e.id)).toEqual([unfinalized!.id]);
    expect(d.todo.draftsSoon.map((e) => e.id)).toEqual([draft!.id]);
    expect(d.todo.registration).toMatchObject([{ id: full!.id, confirmed: 2, capacity: 2 }]);
    expect(d.todo.lowStock).toMatchObject([{ name: '貼紙', stock: 1 }]);
    expect(d.ledger.ok).toBe(true);
  });

  it('上月沒有資料時數字都是 0', async () => {
    const res = await (await staff('admin')).get('/api/staff/dashboard?period=last_month').expect(200);
    expect(res.body.events).toEqual({ held: 0, registered: 0, checkedIn: 0 });
    expect(new Date(res.body.from) < new Date(res.body.to)).toBe(true);
  });
});
