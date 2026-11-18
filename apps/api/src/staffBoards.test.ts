import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { createApp } from './app.js';
import { checkInCode, hashPassword } from './auth/crypto.js';
import { db, pool } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { pointLedger, seasons, staffAccounts, users } from './db/schema.js';
import { eq } from 'drizzle-orm';
import { verifyLedger } from './services/rewards.js';
import { rankBoardTotals } from './services/staffBoards.js';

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
    { username: 'clerk', displayName: '店員', role: 'staff', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
    { username: 'ref', displayName: '裁判', role: 'referee', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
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

it('同分同名次，0 分不上榜', () => {
  expect(rankBoardTotals([{ userId: 1, points: 5 }, { userId: 2, points: 9 }, { userId: 3, points: 5 }, { userId: 4, points: 0 }])).toEqual([
    { userId: 2, points: 9, rank: 1 },
    { userId: 1, points: 5, rank: 2 },
    { userId: 3, points: 5, rank: 2 },
  ]);
});

it('工作人員可以替選手加減夾娃娃、一番賞積分，兩個榜互不影響', async () => {
  const [season] = await db
    .insert(seasons)
    .values({ name: '測試賽季', startsAt: new Date(Date.now() - 86400000), endsAt: new Date(Date.now() + 86400000) })
    .returning();
  const a = await member('阿光');
  const b = await member('小美');
  const clerk = await staff('clerk');
  const send = (board: string, userId: number, delta: number) =>
    clerk.post(`/api/staff/seasons/${season!.id}/boards/${board}/points`).send({ userId, delta, reason: '登記' });

  expect((await send('claw', a, 3)).body).toMatchObject({ total: 3 });
  await send('claw', b, 5).expect(201);
  await send('ichiban', a, 7).expect(201);
  expect((await send('claw', a, -1)).body.total).toBe(2);
  const over = await send('claw', a, -10);
  expect(over.status).toBe(400);
  expect(over.body.error).toBe('積分不足，目前只有 2 分');
  await send('nope', a, 1).expect(400);

  const claw = await request(app).get(`/api/dojo/boards/claw?season=${season!.id}`).expect(200);
  expect(claw.body.map((r: { name: string; rank: number; points: number }) => [r.name, r.rank, r.points])).toEqual([
    ['小美', 1, 5],
    ['阿光', 2, 2],
  ]);
  const ichiban = await request(app).get(`/api/dojo/boards/ichiban?season=${season!.id}`).expect(200);
  expect(ichiban.body).toHaveLength(1);
  expect(ichiban.body[0]).toMatchObject({ name: '阿光', points: 7, rank: 1 });

  // 不會影響原本的個人積分排行
  expect((await request(app).get(`/api/dojo/rankings?season=${season!.id}`).expect(200)).body).toEqual([]);

  const recent = await clerk.get(`/api/staff/seasons/${season!.id}/boards/claw/adjustments`).expect(200);
  expect(recent.body).toHaveLength(3);
  expect(recent.body[0]).toMatchObject({ userName: '阿光', delta: -1, staffName: '店員' });

  const ref = await staff('ref');
  await ref.post(`/api/staff/seasons/${season!.id}/boards/claw/points`).send({ userId: a, delta: 1, reason: '偷加' }).expect(403);
});

it('掃會員碼找選手，加分時可以另外同步發點數', async () => {
  const [season] = await db
    .insert(seasons)
    .values({ name: '點數賽季', startsAt: new Date(Date.now() - 86400000), endsAt: new Date(Date.now() + 86400000) })
    .returning();
  const a = await member('阿光');
  const clerk = await staff('clerk');

  const found = await clerk.post('/api/staff/players/lookup').send({ code: checkInCode(a) }).expect(200);
  expect(found.body).toMatchObject({ id: a, displayName: '阿光' });
  const bad = await clerk.post('/api/staff/players/lookup').send({ code: `FP1.${a}.forged` });
  expect(bad.status).toBe(400);
  await (await staff('ref')).post('/api/staff/players/lookup').send({ code: checkInCode(a) }).expect(403);

  const url = `/api/staff/seasons/${season!.id}/boards/claw/points`;
  const withPoints = await clerk.post(url).send({ userId: a, delta: 3, reason: '夾到 3 隻', points: 15 }).expect(201);
  expect(withPoints.body).toMatchObject({ total: 3, user: { pointBalance: 15 } });
  expect(withPoints.body.adjustments[0]).toMatchObject({ delta: 3, points: 15 });
  const scoreOnly = await clerk.post(url).send({ userId: a, delta: 2, reason: '夾到 2 隻' }).expect(201);
  expect(scoreOnly.body).toMatchObject({ total: 5, user: { pointBalance: 15 } });
  expect(scoreOnly.body.adjustments[0]).toMatchObject({ delta: 2, points: null });
  await clerk.post(url).send({ userId: a, delta: 1, reason: 'x', points: -5 }).expect(400);
  await clerk.post(url).send({ userId: a, delta: 1, reason: 'x', points: 5000 }).expect(400);

  // 扣分失敗時點數也不會發出去
  await clerk.post(url).send({ userId: a, delta: -99, reason: '扣太多', points: 10 }).expect(400);
  const [person] = await db.select({ balance: users.pointBalance }).from(users).where(eq(users.id, a));
  expect(person!.balance).toBe(15);

  const ledger = await db.select().from(pointLedger).where(eq(pointLedger.userId, a));
  expect(ledger).toHaveLength(1);
  expect(ledger[0]).toMatchObject({ delta: 15, source: 'adjust', reason: '夾娃娃高手：夾到 3 隻' });
  expect((await verifyLedger()).ok).toBe(true);

  const recent = await clerk.get(`/api/staff/seasons/${season!.id}/boards/claw/adjustments`).expect(200);
  expect(recent.body.map((r: { points: number | null }) => r.points)).toEqual([null, 15]);
});
