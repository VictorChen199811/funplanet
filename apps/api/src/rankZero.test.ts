import { randomUUID } from 'node:crypto';
import { inArray } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createApp } from './app.js';
import { hashPassword } from './auth/crypto.js';
import { db, pool } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { seasons, seasonPointAdjustments, staffAccounts, users } from './db/schema.js';

const app = createApp();
const prefix = `rankzero-${randomUUID().slice(0, 8)}`;
const password = 'rank-zero-test-password';
const seasonIds: number[] = [];
const userIds: number[] = [];
const staffIds: number[] = [];

beforeAll(async () => { await runMigrations(db); });
afterAll(async () => {
  if (seasonIds.length) await db.delete(seasons).where(inArray(seasons.id, seasonIds));
  if (userIds.length) await db.delete(users).where(inArray(users.id, userIds));
  if (staffIds.length) await db.delete(staffAccounts).where(inArray(staffAccounts.id, staffIds));
  await pool.end();
});

it('管理員可按賽季指定、替換及取消第 0 名，展示選手不參與個人排名與晉級，其他選手重新排名', async () => {
  const staff = await db.insert(staffAccounts).values(await Promise.all((['admin', 'staff'] as const).map(async (role) => ({
    username: `${prefix}-${role}`, displayName: role, role,
    passwordHash: await hashPassword(password), mustChangePassword: false,
  })))).returning();
  staffIds.push(...staff.map((row) => row.id));
  const admin = request.agent(app);
  const desk = request.agent(app);
  await admin.post('/api/staff/auth/login').send({ username: `${prefix}-admin`, password }).expect(200);
  await desk.post('/api/staff/auth/login').send({ username: `${prefix}-staff`, password }).expect(200);
  const people = await db.insert(users).values([0, 1, 2].map((i) => ({ memberNo: `${prefix}-${i}`, displayName: `玩家${i}` }))).returning();
  userIds.push(...people.map((row) => row.id));
  const rows = await db.insert(seasons).values([0, 1].map((i) => ({ name: `${prefix}-${i}`, startsAt: new Date(Date.now() - i * 60000), endsAt: new Date(Date.now() + 86400000), qualifiers: { individual: 1, team: 0 } }))).returning();
  seasonIds.push(...rows.map((row) => row.id));
  const seasonId = rows[0]!.id;
  const base = `/api/staff/seasons/${seasonId}/rank-zero`;
  await db.insert(seasonPointAdjustments).values([10, 5].map((delta, i) => ({ seasonId, userId: people[i]!.id, delta, reason: 'test', createdByStaffId: staff[0]!.id })));
  const rankings = async (id = seasonId) => (await request(app).get(`/api/dojo/rankings?season=${id}`).expect(200)).body;
  const activity = async () => (await request(app).get(`/api/dojo/activities?season=${seasonId}`).expect(200)).body.individual.qualified;
  const original = await rankings();
  const qualified = await activity();
  await request(app).put(base).send({ userId: people[1]!.id }).expect(401);
  await desk.put(base).send({ userId: people[1]!.id }).expect(403);
  for (const userId of [0, -1, 1.5, '1']) await admin.put(base).send({ userId }).expect(400);
  await admin.put(base).send({ userId: 2147483647 }).expect(404);
  await admin.put('/api/staff/seasons/2147483647/rank-zero').send({ userId: null }).expect(404);
  await admin.put(base).send({ userId: people[1]!.id }).expect(200);
  expect((await desk.get(base).expect(200)).body.player.id).toBe(people[1]!.id);
  expect(await rankings()).toEqual([{ ...original[1], rank: 0 }, original[0]]);
  expect(await activity()).toEqual(qualified);
  expect(await rankings(rows[1]!.id)).toEqual([]);
  // Excluding the leader promotes the next player to first place and the qualifying slot.
  await admin.put(base).send({ userId: people[0]!.id }).expect(200);
  expect(await rankings()).toEqual([{ ...original[0], rank: 0 }, { ...original[1], rank: 1 }]);
  expect(await activity()).toEqual([{ ...original[1], rank: 1 }]);
  await admin.put(base).send({ userId: people[2]!.id }).expect(200);
  const noPoints = await rankings();
  expect(noPoints[0]).toMatchObject({ userId: people[2]!.id, rank: 0, points: 0, records: [] });
  expect(noPoints.slice(1)).toEqual(original);
  // 還沒有積分的展示選手，簡介裡也有本賽季的第 0 名，卡片才能標示特別展示
  const profile = (await request(app).get(`/api/dojo/players/${people[2]!.id}`).expect(200)).body;
  expect(profile.currentSeasonId).toBe(seasonId);
  expect(profile.seasonRecords).toEqual([expect.objectContaining({ seasonId, game: 'beyblade', rank: 0, points: 0, events: 0 })]);
  expect(await activity()).toEqual(qualified);
  await admin.put(base).send({ userId: null }).expect(200);
  expect(await rankings()).toEqual(original);
  expect((await request(app).get(`/api/dojo/players/${people[2]!.id}`).expect(200)).body.seasonRecords).toEqual([]);
  expect((await admin.get(base).expect(200)).body.player).toBeNull();
});
