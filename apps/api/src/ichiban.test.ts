import { DEFAULT_ICHIBAN_SETTINGS, type IchibanSettings } from '@funplanet/shared';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { createApp } from './app.js';
import { hashPassword } from './auth/crypto.js';
import { db, pool } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { seasons, staffAccounts } from './db/schema.js';
import { verifyLedger } from './services/rewards.js';
import { rankIchiban, tallyIchiban } from './services/ichiban.js';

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
    sql`truncate ichiban_draws, board_point_adjustments, site_notice, point_ledger, redemptions, products, missions, user_titles, audit_logs, team_point_adjustments, season_point_adjustments, notifications, push_subscriptions, scores, matches, entries, event_photos, events, sessions, oauth_accounts, users, teams, seasons, staff_accounts, venues restart identity cascade`,
  );
  await db.insert(staffAccounts).values([
    { username: 'boss', displayName: '店長', role: 'admin', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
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

const at = (minutes: number) => new Date(Date.UTC(2026, 0, 1, 0, minutes));

it('非洲榜可以算整季槓龜或連續槓龜，中大賞歸零', () => {
  const rows = [
    { id: 1, userId: 1, draws: 10, amount: 3000, hits: [], createdAt: at(1) },
    { id: 2, userId: 1, draws: 5, amount: 1500, hits: [{ key: 'a', label: 'A 賞', count: 1 }], createdAt: at(2) },
    { id: 3, userId: 1, draws: 4, amount: 1200, hits: [], createdAt: at(3) },
    // 已經從設定刪掉的賞，不算大賞
    { id: 4, userId: 2, draws: 20, amount: 6000, hits: [{ key: 'gone', label: '舊賞', count: 2 }], createdAt: at(4) },
  ];
  const [a, b] = tallyIchiban(rows, DEFAULT_ICHIBAN_SETTINGS);
  expect(a).toMatchObject({ draws: 19, hits: 1, hitPoints: 10, dryDraws: 14, streak: 4 });
  expect(b).toMatchObject({ draws: 20, hits: 0, hitPoints: 0, dryDraws: 20, streak: 20 });

  const streak: IchibanSettings = { ...DEFAULT_ICHIBAN_SETTINGS, africa: { enabled: true, metric: 'streak', minDraws: 0 } };
  expect(rankIchiban('africa', streak, [a!, b!]).map((r) => [r.userId, r.points, r.rank])).toEqual([
    [2, 20, 1],
    [1, 4, 2],
  ]);
  const rate: IchibanSettings = { ...DEFAULT_ICHIBAN_SETTINGS, euro: { enabled: true, metric: 'rate', minDraws: 0 } };
  expect(rankIchiban('euro', rate, [a!, b!])).toEqual([{ userId: 1, points: 5.3, draws: 19, hits: 1, rank: 1 }]);
});

it('登記抽賞後三個子榜單自動計算，設定、修改與刪除都會反映', async () => {
  const [season] = await db
    .insert(seasons)
    .values({ name: '一番賞賽季', startsAt: new Date(Date.now() - 86400000), endsAt: new Date(Date.now() + 86400000) })
    .returning();
  const id = season!.id;
  const lucky = await member('歐皇');
  const unlucky = await member('非酋');
  const clerk = await staff('clerk');
  const boss = await staff('boss');

  const settings = (await clerk.get(`/api/staff/seasons/${id}/ichiban/settings`).expect(200)).body as IchibanSettings;
  expect(settings).toEqual(DEFAULT_ICHIBAN_SETTINGS);
  // 店員不能改設定
  await clerk.put(`/api/staff/seasons/${id}/ichiban/settings`).send(settings).expect(403);

  const draw = (userId: number, draws: number, hits: { key: string; count: number }[] = [], points = 0) =>
    clerk.post(`/api/staff/seasons/${id}/ichiban/draws`).send({ userId, draws, amount: draws * 300, hits, points });

  await draw(lucky, 3, [{ key: 'a', count: 1 }, { key: 'last', count: 1 }], 20).expect(201);
  await draw(unlucky, 12).expect(201);
  const ledger = (await draw(unlucky, 8, [], 0).expect(201)).body;
  expect(ledger.totals).toMatchObject({ draws: 20, amount: 6000, hits: 0, dryDraws: 20 });
  expect((await draw(lucky, 1, [{ key: 'nope', count: 1 }])).status).toBe(400);
  expect((await draw(lucky, 1, [{ key: 'a', count: 9 }])).status).toBe(400);

  const board = async (list: string) => (await request(app).get(`/api/dojo/ichiban/${list}?season=${id}`).expect(200)).body;
  expect((await board('euro')).rows.map((r: { name: string; points: number }) => [r.name, r.points])).toEqual([['歐皇', 18]]);
  // 預設非洲榜要滿 10 抽
  expect((await board('africa')).rows.map((r: { name: string; points: number }) => [r.name, r.points])).toEqual([['非酋', 20]]);
  const whale = await board('whale');
  expect(whale.unit).toBe('抽');
  expect(whale.rows.map((r: { name: string; points: number; rank: number }) => [r.name, r.points, r.rank])).toEqual([
    ['非酋', 20, 1],
    ['歐皇', 3, 2],
  ]);

  // 改成依金額、關掉歐洲榜
  const next: IchibanSettings = { ...settings, euro: { ...settings.euro, enabled: false }, whale: { enabled: true, metric: 'amount' } };
  await boss.put(`/api/staff/seasons/${id}/ichiban/settings`).send(next).expect(200);
  expect((await board('whale')).rows[0]).toMatchObject({ name: '非酋', points: 6000 });
  expect((await board('whale')).unit).toBe('元');
  expect(await board('euro')).toMatchObject({ enabled: false, rows: [] });
  const config = (await request(app).get('/api/dojo/config').expect(200)).body;
  expect(config.seasons.find((s: { id: number }) => s.id === id).ichibanLists).toEqual(['africa', 'whale']);

  // 修改：把 8 抽改成 6 抽並補上 C 賞，非洲榜只剩前面 12 抽
  const target = ledger.records[0];
  expect(target.draws).toBe(8);
  const edited = (
    await clerk.patch(`/api/staff/seasons/${id}/ichiban/draws/${target.id}`).send({ draws: 6, amount: 1800, hits: [{ key: 'c', count: 1 }], note: '補登' }).expect(200)
  ).body;
  expect(edited.records[0]).toMatchObject({ id: target.id, draws: 6, amount: 1800, note: '補登', hits: [{ key: 'c', label: 'C 賞', count: 1 }] });
  expect((await board('africa')).rows[0]).toMatchObject({ name: '非酋', points: 12 });
  await clerk.patch(`/api/staff/seasons/${id}/ichiban/draws/${target.id}`).send({ draws: 1, amount: 0, hits: [{ key: 'c', count: 9 }] }).expect(400);

  // 刪除：歐皇的登記拿掉後課長榜只剩非酋，發過的點數還在
  const luckyRecord = (await clerk.get(`/api/staff/seasons/${id}/ichiban/players/${lucky}`).expect(200)).body.records[0];
  const afterDelete = (await clerk.delete(`/api/staff/seasons/${id}/ichiban/draws/${luckyRecord.id}`).expect(200)).body;
  expect(afterDelete.records).toEqual([]);
  expect(afterDelete.user.pointBalance).toBe(20);
  await clerk.delete(`/api/staff/seasons/${id}/ichiban/draws/${luckyRecord.id}`).expect(404);
  expect((await board('whale')).rows.map((r: { name: string }) => r.name)).toEqual(['非酋']);

  const recent = (await clerk.get(`/api/staff/seasons/${id}/ichiban/draws`).expect(200)).body;
  expect(recent).toHaveLength(2);

  expect((await verifyLedger()).ok).toBe(true);
  const audit = (await boss.get('/api/staff/audit-logs?category=board-points').expect(200)).body;
  expect(audit.items.map((r: { action: string }) => r.action).sort()).toEqual([
    'season.ichiban.delete',
    'season.ichiban.draw',
    'season.ichiban.draw',
    'season.ichiban.draw',
    'season.ichiban.edit',
    'season.ichiban.settings',
  ]);
});
