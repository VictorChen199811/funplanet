import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { createApp } from './app.js';
import { hashPassword } from './auth/crypto.js';
import { db, pool } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { seasons, staffAccounts } from './db/schema.js';

const app = createApp();
const PASSWORD = 'test-password-123';

beforeAll(async () => {
  await runMigrations(db);
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await db.execute(
    sql`truncate board_point_adjustments, site_notice, point_ledger, redemptions, products, missions, user_titles, audit_logs, team_point_adjustments, season_point_adjustments, notifications, push_subscriptions, scores, matches, entries, event_photos, events, sessions, oauth_accounts, users, teams, seasons, staff_accounts, venues restart identity cascade`,
  );
  await db.insert(staffAccounts).values([
    { username: 'boss', displayName: '站長', role: 'admin', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
    { username: 'clerk', displayName: '店員', role: 'staff', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
  ]);
});

async function member(name: string) {
  const agent = request.agent(app);
  await agent.post('/api/members/dev-login').send({ name }).expect(200);
  return (await agent.patch('/api/members/me').send({ displayName: name }).expect(200)).body.id as number;
}

async function staff(username: string) {
  const agent = request.agent(app);
  await agent.post('/api/staff/auth/login').send({ username, password: PASSWORD }).expect(200);
  return agent;
}

async function seed() {
  const [season] = await db
    .insert(seasons)
    .values({ name: '測試賽季', startsAt: new Date(Date.now() - 86400000), endsAt: new Date(Date.now() + 86400000) })
    .returning();
  const seasonId = season!.id;
  const userId = await member('阿光');
  const boss = await staff('boss');
  const clerk = await staff('clerk');
  for (let i = 1; i <= 6; i++) {
    await boss.post(`/api/staff/seasons/${seasonId}/points`).send({ userId, delta: 1, reason: `補分第${i}次`, applyToTeam: false }).expect(201);
    await clerk.post(`/api/staff/seasons/${seasonId}/boards/claw/points`).send({ userId, delta: 1, reason: `夾娃娃第${i}次` }).expect(201);
  }
  await boss.post('/api/staff/points/adjust').send({ userId, delta: 5, reason: '=補發點數' }).expect(201);
  return { seasonId, boss, clerk };
}

it('稽核報表彙整所有分類，可以依分類、人員、賽季、關鍵字篩選', async () => {
  const { seasonId, boss, clerk } = await seed();

  const all = await boss.get('/api/staff/audit-logs').expect(200);
  expect(all.body).toMatchObject({ total: 13, page: 1, pageSize: 50 });
  expect(all.body.items[0]).toMatchObject({ action: 'points.adjust', category: 'shop-points', staffName: '站長' });
  expect(new Set(all.body.items.map((r: { category: string }) => r.category))).toEqual(new Set(['season-points', 'board-points', 'shop-points']));

  const boards = await boss.get('/api/staff/audit-logs?category=board-points').expect(200);
  expect(boards.body.total).toBe(6);
  expect(boards.body.items.every((r: { staffName: string }) => r.staffName === '店員')).toBe(true);

  const staffRows = await boss.get('/api/staff/audit-logs/staff').expect(200);
  const clerkId = staffRows.body.find((s: { displayName: string }) => s.displayName === '店員').id;
  expect((await boss.get(`/api/staff/audit-logs?staffId=${clerkId}`).expect(200)).body.total).toBe(6);

  expect((await boss.get(`/api/staff/audit-logs?seasonId=${seasonId}`).expect(200)).body.total).toBe(12);
  const keyword = await boss.get(`/api/staff/audit-logs?q=${encodeURIComponent('第3次')}`).expect(200);
  expect(keyword.body.total).toBe(2);
  expect((await boss.get(`/api/staff/audit-logs?to=${encodeURIComponent(new Date(Date.now() - 60000).toISOString())}`)).body.total).toBe(0);

  await boss.get('/api/staff/audit-logs?category=nope').expect(400);
  await clerk.get('/api/staff/audit-logs').expect(403);
  await clerk.get('/api/staff/audit-logs/export').expect(403);
});

it('稽核報表可以匯出 CSV，公式開頭的內容會被跳脫', async () => {
  const { boss } = await seed();
  const res = await boss.get('/api/staff/audit-logs/export?category=shop-points').expect(200);
  expect(res.headers['content-type']).toContain('text/csv');
  expect(res.headers['content-disposition']).toContain('audit-logs.csv');
  const lines = res.text.replace(/^﻿/, '').trim().split('\r\n');
  expect(lines[0]).toBe('編號,時間（台北）,分類,動作,對象,內容,操作人員');
  expect(lines).toHaveLength(2);
  expect(lines[1]).toContain('商城點數,調整商城點數');
  expect(lines[1]).not.toMatch(/,=/);
});

it('原本的位置只列最近 5 筆', async () => {
  const { seasonId, boss, clerk } = await seed();
  const season = await boss.get(`/api/staff/seasons/${seasonId}/audit-logs?pageSize=5`).expect(200);
  expect(season.body).toMatchObject({ total: 6, pageSize: 5 });
  expect(season.body.items).toHaveLength(5);
  expect(season.body.items[0].summary).toContain('補分第6次');

  const boards = await clerk.get(`/api/staff/seasons/${seasonId}/boards/claw/adjustments`).expect(200);
  expect(boards.body).toHaveLength(5);
  expect(boards.body[0].reason).toBe('夾娃娃第6次');
});
