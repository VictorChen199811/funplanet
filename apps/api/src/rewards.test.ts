import type { MatchView } from '@funplanet/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import { checkInCode, hashPassword, missionCode, redemptionCode, singleUseMissionCode } from './auth/crypto.js';
import { db, pool } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { avatarFrames, customTitles, rankingBars, userAvatarFrames, userCustomTitles, userRankingBars, products, redemptions, events, missions, notifications, pointLedger, productCategories, staffAccounts, users, venues } from './db/schema.js';
import { resetClaimFailures } from './routes/members.js';
import { applyPoints, verifyLedger } from './services/rewards.js';

const app = createApp();
const PASSWORD = 'test-password-123';
/** 每個測試都有一個預設分類，上架商品時使用 */
let categoryId: number;

beforeAll(async () => {
  await runMigrations(db);
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  resetClaimFailures();
  await db.execute(
    sql`truncate site_notice, point_ledger, redemptions, products, product_categories, missions, user_titles, audit_logs, team_point_adjustments, season_point_adjustments, notifications, push_subscriptions, scores, matches, entries, event_photos, events, sessions, oauth_accounts, users, teams, seasons, staff_accounts, venues restart identity cascade`,
  );
  await db.insert(venues).values({ id: 'taipei', name: '台北' });
  await db.insert(staffAccounts).values([
    { username: 'admin', displayName: '站長', role: 'admin', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
    { username: 'desk', displayName: '櫃台', role: 'staff', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
  ]);
  categoryId = (await db.insert(productCategories).values({ name: '周邊' }).returning())[0]!.id;
});

async function member(name: string) {
  const agent = request.agent(app);
  await agent.post('/api/members/dev-login').send({ name }).expect(200);
  await agent.patch('/api/members/me').send({ displayName: name }).expect(200);
  return agent;
}

async function staff(username: string) {
  const agent = request.agent(app);
  await agent.post('/api/staff/auth/login').send({ username, password: PASSWORD }).expect(200);
  return agent;
}

type Agent = Awaited<ReturnType<typeof staff>>;

async function balance(agent: Agent) {
  return (await agent.get('/api/members/me').expect(200)).body.pointBalance as number;
}

async function qrMission(admin: Agent, values: Record<string, unknown> = {}) {
  const res = await admin
    .post('/api/staff/missions')
    .send({ kind: 'qr_scan', title: '來店打卡', points: 5, ...values })
    .expect(201);
  const url = (await admin.get(`/api/staff/missions/${res.body.id}/qr`).expect(200)).body.url as string;
  return { id: res.body.id as number, url };
}

async function product(admin: Agent, values: Record<string, unknown> = {}) {
  const res = await admin
    .post('/api/staff/products')
    .send({ name: '貼紙', cost: 5, active: true, categoryId, ...values })
    .expect(201);
  return res.body.id as number;
}

/** 4 人單淘汰，跑完並結算 */
async function playEvent(admin: Agent, players: Agent[], startsAt = new Date(), participationPoints = 0, extra: Partial<typeof events.$inferInsert> = {}) {
  const [event] = await db
    .insert(events)
    .values({
      name: '週末賽',
      venueId: 'taipei',
      startsAt,
      capacity: players.length,
      state: 'registration',
      participationPoints,
      ...extra,
      formatOptions: { seeding: 'registration', thirdPlaceMatch: false, swissRounds: 3, pointsToWin: 3, placings: null, playoffSize: null, maxEntries: 1 },
    })
    .returning();
  const eventId = event!.id;
  for (const p of players) {
    await p.post(`/api/members/events/${eventId}/entries`).expect(201);
    const me = await p.get('/api/members/me').expect(200);
    await admin.post(`/api/staff/events/${eventId}/check-in`).send({ code: checkInCode(me.body.id) }).expect(200);
  }
  await admin.post(`/api/staff/events/${eventId}/start`).expect(200);
  for (let guard = 0; guard < 50; guard++) {
    const board = await admin.get(`/api/staff/events/${eventId}/board`).expect(200);
    const ready = (board.body.matches as MatchView[]).find((m) => m.status === 'ready');
    if (!ready) break;
    const winner = Math.min(ready.player1!.entryId, ready.player2!.entryId);
    await admin.post(`/api/staff/matches/${ready.id}/take`).expect(200);
    await admin.post(`/api/staff/matches/${ready.id}/scores`).send({ entryId: winner, finish: 'xtreme' }).expect(201);
    await admin.post(`/api/staff/matches/${ready.id}/complete`).expect(200);
  }
  await admin.post(`/api/staff/events/${eventId}/finish`).expect(200);
  return eventId;
}

describe('刪除任務', () => {
  it('刪除後從後台與商城消失、QR 掃了拿不到點，已發出的點數保留', async () => {
    const admin = await staff('admin');
    const desk = await staff('desk');
    const player = await member('小明');
    const { id, url } = await qrMission(admin);
    await player.post('/api/members/missions/claim').send({ code: url }).expect(200);
    expect(await balance(player)).toBe(5);

    await desk.delete(`/api/staff/missions/${id}`).expect(403);
    await admin.delete(`/api/staff/missions/${id}`).expect(204);
    await admin.delete(`/api/staff/missions/${id}`).expect(404);
    await admin.patch(`/api/staff/missions/${id}`).send({ active: true }).expect(404);
    await admin.get(`/api/staff/missions/${id}/qr`).expect(404);
    expect((await admin.get('/api/staff/missions').expect(200)).body).toEqual([]);

    const other = await member('小華');
    await other.post('/api/members/missions/claim').send({ code: url }).expect(400);
    expect(await balance(player)).toBe(5);
    const [row] = await db.select().from(missions).where(eq(missions.id, id));
    expect(row).toMatchObject({ active: false });
    expect(row!.deletedAt).toBeTruthy();
  });
});

describe('QR 任務', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('每天一次的任務同一天只能領一次，隔天可以再領，商城只標今天已完成', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-20T23:30:00+08:00'));
    const admin = await staff('admin');
    const { id, url } = await qrMission(admin, { config: { repeat: 'daily' } });
    const p = await member('阿光');
    const completed = async () => ((await p.get('/api/members/shop').expect(200)).body.missions as { id: number; completed: boolean }[]).find((m) => m.id === id)!.completed;

    await p.post('/api/members/missions/claim').send({ code: url }).expect(200);
    const again = await p.post('/api/members/missions/claim').send({ code: url });
    expect(again.status).toBe(409);
    expect(again.body.error).toBe('你今日已經領過這個任務的點數');
    expect(await completed()).toBe(true);

    // 台北時間過午夜就是新的一天
    vi.setSystemTime(new Date('2026-11-21T00:30:00+08:00'));
    expect(await completed()).toBe(false);
    await p.post('/api/members/missions/claim').send({ code: url }).expect(200);
    expect(await balance(p)).toBe(10);
    const keys = (await db.select({ refKey: pointLedger.refKey }).from(pointLedger).where(eq(pointLedger.missionId, id))).map((r) => r.refKey).sort();
    expect(keys).toEqual([`mission:${id}:user:${(await p.get('/api/members/me')).body.id}:d:2026-11-20`, expect.stringMatching(/:d:2026-11-21$/)]);
  });

  it('每週一次的任務總領取上限算的是次數', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-20T12:00:00+08:00'));
    const admin = await staff('admin');
    const { url } = await qrMission(admin, { config: { repeat: 'weekly', totalLimit: 2 } });
    const p = await member('阿光');
    await p.post('/api/members/missions/claim').send({ code: url }).expect(200);
    expect((await p.post('/api/members/missions/claim').send({ code: url })).body.error).toBe('你本週已經領過這個任務的點數');
    vi.setSystemTime(new Date('2026-11-23T09:00:00+08:00'));
    await p.post('/api/members/missions/claim').send({ code: url }).expect(200);
    vi.setSystemTime(new Date('2026-11-30T09:00:00+08:00'));
    const full = await p.post('/api/members/missions/claim').send({ code: url });
    expect(full.status).toBe(400);
    expect(full.body.error).toBe('這個任務的名額已經領完了');
  });

  it('其他活動任務只顯示在列表，沒有 QR code，也不會標成完成', async () => {
    const admin = await staff('admin');
    const created = await admin.post('/api/staff/missions').send({ kind: 'manual', title: '夾娃娃達人', points: 10, config: { repeat: 'daily', totalLimit: 3 } }).expect(201);
    expect(created.body.config).toEqual({});
    expect((await admin.get(`/api/staff/missions/${created.body.id}/qr`)).status).toBe(400);
    const p = await member('阿光');
    const shown = ((await p.get('/api/members/shop').expect(200)).body.missions as { id: number; kind: string; completed: boolean }[]).find((m) => m.id === created.body.id);
    expect(shown).toMatchObject({ kind: 'manual', completed: false });
  });

  it('同一人重複掃只加一次；網址或代碼都能領', async () => {
    const admin = await staff('admin');
    const { url } = await qrMission(admin);
    const p = await member('阿光');
    const first = await p.post('/api/members/missions/claim').send({ code: url }).expect(200);
    expect(first.body).toMatchObject({ missionTitle: '來店打卡', points: 5, balance: 5 });
    const code = new URL(url).searchParams.get('c')!;
    const again = await p.post('/api/members/missions/claim').send({ code });
    expect(again.status).toBe(409);
    const both = await Promise.all([1, 2, 3].map(() => p.post('/api/members/missions/claim').send({ code })));
    expect(both.every((r) => r.status === 409)).toBe(true);
    expect(await balance(p)).toBe(5);
  });

  it('竄改簽章、重新產生後的舊碼、期限外、停用的任務都會被拒絕', async () => {
    const admin = await staff('admin');
    const { id, url } = await qrMission(admin);
    const p = await member('阿光');
    const code = new URL(url).searchParams.get('c')!;

    expect((await p.post('/api/members/missions/claim').send({ code: `${code.slice(0, -2)}xx` })).status).toBe(400);
    expect((await p.post('/api/members/missions/claim').send({ code: code.replace(`.${id}.`, `.${id + 1}.`) })).status).toBe(400);
    const [m] = await db.select().from(missions).where(eq(missions.id, id));
    expect((await p.post('/api/members/missions/claim').send({ code: missionCode(id, `${m!.qrSecret}x`) })).status).toBe(400);

    await admin.post(`/api/staff/missions/${id}/rotate-qr`).expect(200);
    expect((await p.post('/api/members/missions/claim').send({ code })).status).toBe(400);

    const expired = await qrMission(admin, { endsAt: new Date(Date.now() - 1000).toISOString() });
    expect((await p.post('/api/members/missions/claim').send({ code: expired.url })).status).toBe(400);

    const paused = await qrMission(admin, { active: false });
    expect((await p.post('/api/members/missions/claim').send({ code: paused.url })).status).toBe(400);
    expect(await balance(p)).toBe(0);
  });

  it('總領取上限額滿後其他人領不到', async () => {
    const admin = await staff('admin');
    const { url } = await qrMission(admin, { config: { totalLimit: 2 } });
    const players = await Promise.all(['甲', '乙', '丙', '丁'].map(member));
    const results = await Promise.all(players.map((p) => p.post('/api/members/missions/claim').send({ code: url })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(2);
  });

  it('可以上傳任務圖，商城會帶出圖片網址', async () => {
    const admin = await staff('admin');
    const desk = await staff('desk');
    const { id } = await qrMission(admin);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

    await desk.post(`/api/staff/missions/${id}/image`).attach('image', png, { filename: 'a.png', contentType: 'image/png' }).expect(403);
    await admin
      .post(`/api/staff/missions/${id}/image`)
      .attach('image', Buffer.from('GIF89a'), { filename: 'a.gif', contentType: 'image/gif' })
      .expect(400);

    const uploaded = await admin.post(`/api/staff/missions/${id}/image`).attach('image', png, { filename: 'a.png', contentType: 'image/png' }).expect(200);
    expect(uploaded.body.imageUrl).toMatch(/^\/uploads\/mission-.+\.png$/);

    const shop = await request(app).get('/api/members/shop').expect(200);
    expect(shop.body.missions.find((m: { id: number }) => m.id === id).imageUrl).toBe(uploaded.body.imageUrl);

    const replaced = await admin.post(`/api/staff/missions/${id}/image`).attach('image', png, { filename: 'b.jpg', contentType: 'image/jpeg' }).expect(200);
    expect(replaced.body.imageUrl).toMatch(/^\/uploads\/mission-.+\.jpg$/);
    expect(replaced.body.imageUrl).not.toBe(uploaded.body.imageUrl);
  });

  it('連續送錯碼會被暫時擋下', async () => {
    const p = await member('阿光');
    for (let i = 0; i < 10; i++) expect((await p.post('/api/members/missions/claim').send({ code: `FPM1.1.bad${i}` })).status).toBe(400);
    expect((await p.post('/api/members/missions/claim').send({ code: 'FPM1.1.bad' })).status).toBe(429);
  });
});

describe('一次性 QR 任務', () => {
  async function singleUse(admin: Agent, count: number, values: Record<string, unknown> = {}) {
    const res = await admin
      .post('/api/staff/missions')
      .send({ kind: 'qr_single_use', title: '集點卡', points: 3, config: { totalLimit: 1 }, ...values })
      .expect(201);
    expect(res.body.config).toEqual({});
    const made = await admin.post(`/api/staff/missions/${res.body.id}/codes`).send({ count }).expect(201);
    return { id: res.body.id as number, urls: (made.body.codes as { url: string }[]).map((c) => c.url), stats: made.body.stats };
  }

  it('每張掃一次就失效；同一人掃不同張可以重複領', async () => {
    const admin = await staff('admin');
    const { id, urls, stats } = await singleUse(admin, 3);
    expect(stats).toEqual({ total: 3, claimed: 0, unused: 3, voided: 0 });
    const a = await member('阿光');
    const b = await member('小美');

    await a.post('/api/members/missions/claim').send({ code: urls[0] }).expect(200);
    const second = await a.post('/api/members/missions/claim').send({ code: urls[1] }).expect(200);
    expect(second.body).toMatchObject({ missionTitle: '集點卡', points: 3, balance: 6 });

    const mine = await a.post('/api/members/missions/claim').send({ code: urls[0] });
    expect(mine.status).toBe(409);
    expect(mine.body.error ?? mine.body.message).toMatch(/你已經掃過/);
    const taken = await b.post('/api/members/missions/claim').send({ code: urls[1] });
    expect(taken.status).toBe(409);
    expect(taken.body.error ?? taken.body.message).toMatch(/已經被使用過/);

    const race = await Promise.all([a, b, a, b].map((p) => p.post('/api/members/missions/claim').send({ code: urls[2] })));
    expect(race.filter((r) => r.status === 200)).toHaveLength(1);

    expect(await balance(a)).toBeGreaterThanOrEqual(6);
    expect((await balance(a)) + (await balance(b))).toBe(9);
    expect((await admin.get(`/api/staff/missions/${id}/codes`).expect(200)).body).toEqual({ total: 3, claimed: 3, unused: 0, voided: 0 });
    expect((await admin.get('/api/staff/missions').expect(200)).body.find((m: { id: number }) => m.id === id)).toMatchObject({ claims: 3, pointsGranted: 9 });
  });

  it('竄改、別的任務的編號、作廢、停用或期限外的 QR 都領不到', async () => {
    const admin = await staff('admin');
    const { id, urls } = await singleUse(admin, 3);
    const other = await singleUse(admin, 1);
    const p = await member('阿光');
    const code = new URL(urls[0]!).searchParams.get('c')!;

    expect((await p.post('/api/members/missions/claim').send({ code: `${code.slice(0, -2)}xx` })).status).toBe(400);
    const otherCodeId = Number(new URL(other.urls[0]!).searchParams.get('c')!.split('.')[2]);
    expect((await p.post('/api/members/missions/claim').send({ code: singleUseMissionCode(id, otherCodeId) })).status).toBe(400);
    expect((await p.post('/api/members/missions/claim').send({ code: singleUseMissionCode(id, 99999) })).status).toBe(400);

    const printed = await admin.get(`/api/staff/missions/${id}/codes/print`).expect(200);
    expect(printed.body).toHaveLength(3);
    expect(printed.body[0].svg).toMatch(/^<svg/);

    await p.post('/api/members/missions/claim').send({ code: urls[0] }).expect(200);
    const voided = await admin.post(`/api/staff/missions/${id}/codes/void`).expect(200);
    expect(voided.body).toMatchObject({ voided: 2, stats: { total: 3, claimed: 1, unused: 0, voided: 2 } });
    expect((await p.post('/api/members/missions/claim').send({ code: urls[1] })).status).toBe(400);
    expect((await admin.get(`/api/staff/missions/${id}/codes/print`).expect(200)).body).toHaveLength(0);

    await admin.patch(`/api/staff/missions/${other.id}`).send({ active: false }).expect(200);
    expect((await p.post('/api/members/missions/claim').send({ code: other.urls[0] })).status).toBe(400);
    const expired = await singleUse(admin, 1, { endsAt: new Date(Date.now() - 1000).toISOString() });
    expect((await p.post('/api/members/missions/claim').send({ code: expired.urls[0] })).status).toBe(400);
    expect(await balance(p)).toBe(3);
  });

  it('工作人員可以查看與出示現有 QR，不能新增、修改、產生或作廢；裁判都不行', async () => {
    await db.insert(staffAccounts).values({ username: 'judge1', displayName: '裁判', role: 'referee', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false });
    const admin = await staff('admin');
    const desk = await staff('desk');
    const judge = await staff('judge1');
    const plain = await qrMission(admin);
    const single = await singleUse(admin, 2);
    const reads = ['', `/${plain.id}/qr`, `/${plain.id}/qr.svg`, `/${single.id}/codes`, `/${single.id}/codes/print`].map((p) => `/api/staff/missions${p}`);
    for (const url of reads) {
      await desk.get(url).expect(200);
      await judge.get(url).expect(403);
      await request(app).get(url).expect(401);
    }
    expect((await desk.get(`/api/staff/missions/${plain.id}/qr`)).body.url).toBe(plain.url);
    expect((await desk.get(`/api/staff/missions/${single.id}/codes/print`)).body.map((c: { url: string }) => c.url)).toEqual(single.urls);
    expect(JSON.stringify((await desk.get('/api/staff/missions')).body)).not.toContain('qrSecret');
    await desk.post('/api/staff/missions').send({ kind: 'manual', title: 'x', points: 1 }).expect(403);
    await desk.patch(`/api/staff/missions/${plain.id}`).send({ active: false }).expect(403);
    await desk.post(`/api/staff/missions/${plain.id}/rotate-qr`).expect(403);
    await desk.post(`/api/staff/missions/${single.id}/codes`).send({ count: 1 }).expect(403);
    await desk.post(`/api/staff/missions/${single.id}/codes/void`).expect(403);
  });

  it('只有管理員能產生；一般 QR 任務不能產生多張，一次性任務也沒有共用 QR', async () => {
    const admin = await staff('admin');
    const desk = await staff('desk');
    const { id } = await singleUse(admin, 1);
    await desk.post(`/api/staff/missions/${id}/codes`).send({ count: 1 }).expect(403);
    await admin.post(`/api/staff/missions/${id}/codes`).send({ count: 0 }).expect(400);
    await admin.post(`/api/staff/missions/${id}/codes`).send({ count: 201 }).expect(400);
    await admin.get(`/api/staff/missions/${id}/qr`).expect(400);
    const plain = await qrMission(admin);
    await admin.post(`/api/staff/missions/${plain.id}/codes`).send({ count: 1 }).expect(400);
    const shop = await request(app).get('/api/members/shop').expect(200);
    expect(shop.body.missions.map((m: { kind: string }) => m.kind)).toContain('qr_single_use');
  });

  it('設成不顯示的任務不出現在商城，但仍然可以掃碼完成', async () => {
    const admin = await staff('admin');
    const { id, urls } = await singleUse(admin, 1, { listed: false });
    const plain = await qrMission(admin, { listed: false });
    const shown = await qrMission(admin);
    const ids = async () => (await request(app).get('/api/members/shop').expect(200)).body.missions.map((m: { id: number }) => m.id);
    expect(await ids()).toEqual([shown.id]);
    const list = (await admin.get('/api/staff/missions').expect(200)).body as { id: number; listed: boolean }[];
    expect(list.find((m) => m.id === id)?.listed).toBe(false);

    const p = await member('阿光');
    await p.post('/api/members/missions/claim').send({ code: urls[0] }).expect(200);
    await p.post('/api/members/missions/claim').send({ code: plain.url }).expect(200);
    expect(await balance(p)).toBe(8);

    await admin.patch(`/api/staff/missions/${id}`).send({ listed: true }).expect(200);
    expect(await ids()).toContain(id);
  });

  it('每人一次的掃碼任務領過後標成已完成，可重複的任務不會', async () => {
    const admin = await staff('admin');
    const once = await qrMission(admin);
    const repeat = await singleUse(admin, 2);
    const p = await member('阿光');
    const other = await member('小明');
    const completed = async (agent: Agent) =>
      Object.fromEntries(((await agent.get('/api/members/shop').expect(200)).body.missions as { id: number; completed: boolean }[]).map((m) => [m.id, m.completed]));

    expect(await completed(p)).toMatchObject({ [once.id]: false, [repeat.id]: false });
    await p.post('/api/members/missions/claim').send({ code: once.url }).expect(200);
    await p.post('/api/members/missions/claim').send({ code: repeat.urls[0] }).expect(200);
    expect(await completed(p)).toMatchObject({ [once.id]: true, [repeat.id]: false });
    expect(await completed(other)).toMatchObject({ [once.id]: false });
    const guest = (await request(app).get('/api/members/shop').expect(200)).body.missions as { completed: boolean }[];
    expect(guest.every((m) => !m.completed)).toBe(true);
  });
});

describe('註冊任務', () => {
  async function signupMission(admin: Agent, values: Record<string, unknown> = {}) {
    const res = await admin.post('/api/staff/missions').send({ kind: 'signup', title: '註冊會員', points: 30, ...values }).expect(201);
    return res.body as { id: number; claims: number; pointsGranted: number };
  }

  async function notices(agent: Agent) {
    const id = (await agent.get('/api/members/me').expect(200)).body.id as number;
    return db.select({ title: notifications.title, body: notifications.body }).from(notifications).where(eq(notifications.userId, id));
  }

  it('第一次填完選手資料就自動發點並通知，再存一次不會重複發，商城標成已完成', async () => {
    const admin = await staff('admin');
    const { id } = await signupMission(admin);
    const p = await member('阿光');
    expect(await balance(p)).toBe(30);
    expect(await notices(p)).toEqual([{ title: '獲得點數', body: '「註冊會員」送你 30 點，可以到點數商城兌換商品。' }]);
    await p.patch('/api/members/me').send({ displayName: '阿光', bio: '改一下' }).expect(200);
    expect(await balance(p)).toBe(30);
    const shown = ((await p.get('/api/members/shop').expect(200)).body.missions as { id: number; completed: boolean }[]).find((m) => m.id === id);
    expect(shown).toMatchObject({ completed: true });
    // 只登入、還沒填資料的人不會拿到
    const fresh = request.agent(app);
    await fresh.post('/api/members/dev-login').send({ name: '路人' }).expect(200);
    expect(await balance(fresh)).toBe(0);
    // 前台用 signupReward 提醒填完資料可以拿幾點，填完就歸零
    expect((await fresh.get('/api/members/me').expect(200)).body.signupReward).toBe(30);
    expect((await p.get('/api/members/me').expect(200)).body.signupReward).toBe(0);
    await signupMission(admin, { title: '停用的', active: false });
    expect((await fresh.get('/api/members/me').expect(200)).body.signupReward).toBe(30);
    expect((await admin.get(`/api/staff/missions/${id}/qr`)).status).toBe(400);
  });

  it('建立小孩帳號時發點給小孩，家長自己的點數不變', async () => {
    const admin = await staff('admin');
    const { id } = await signupMission(admin);
    const p = await member('阿光');
    const created = await p.post('/api/members/me/children').send({ displayName: '小光' }).expect(201);
    const childId = created.body.childId as number;
    expect(await balance(p)).toBe(30);
    const [child] = await db.select({ pointBalance: users.pointBalance }).from(users).where(eq(users.id, childId));
    expect(child!.pointBalance).toBe(30);
    const rows = await db.select({ userId: pointLedger.userId }).from(pointLedger).where(eq(pointLedger.missionId, id));
    expect(rows.map((r) => r.userId).sort()).toContain(childId);
    expect(await db.select().from(notifications).where(eq(notifications.userId, childId))).toHaveLength(1);
  });

  it('新增註冊任務時補發給已填完資料的會員（含小孩帳號）；停用或還沒開始的任務不發', async () => {
    const admin = await staff('admin');
    const p = await member('阿光');
    await p.post('/api/members/me/children').send({ displayName: '小光' }).expect(201);
    const off = await signupMission(admin, { active: false });
    await signupMission(admin, { title: '下個月才開始', startsAt: new Date(Date.now() + 86_400_000).toISOString() });
    expect(await balance(p)).toBe(0);
    expect((await member('小明').then(balance))).toBe(0);

    await admin.patch(`/api/staff/missions/${off.id}`).send({ active: true }).expect(200);
    const rows = await db.select({ userId: pointLedger.userId }).from(pointLedger).where(eq(pointLedger.missionId, off.id));
    expect(rows).toHaveLength(3);
    expect(await balance(p)).toBe(30);
    expect(await notices(p)).toHaveLength(1);
    // 再存一次不會重複補發
    await admin.patch(`/api/staff/missions/${off.id}`).send({ title: '註冊會員送點' }).expect(200);
    expect(await db.select().from(pointLedger).where(eq(pointLedger.missionId, off.id))).toHaveLength(3);
  });

  it('掃碼任務可以改成註冊任務：掃過的人不重複拿、其他填完資料的人補發、舊 QR 失效、寫入稽核', async () => {
    const admin = await staff('admin');
    const { id, url } = await qrMission(admin, { title: '註冊會員', points: 30, config: { repeat: 'weekly' } });
    const scanned = await member('阿光');
    await scanned.post('/api/members/missions/claim').send({ code: url }).expect(200);
    const missed = await member('小明');
    const later = request.agent(app);
    await later.post('/api/members/dev-login').send({ name: '晚到' }).expect(200);

    const res = await admin.patch(`/api/staff/missions/${id}`).send({ kind: 'signup' }).expect(200);
    expect(res.body).toMatchObject({ kind: 'signup', config: {}, claims: 2, pointsGranted: 60 });
    expect(await balance(scanned)).toBe(30);
    expect(await balance(missed)).toBe(30);
    expect(await notices(missed)).toHaveLength(1);
    expect(await notices(scanned)).toHaveLength(0);
    expect(await balance(later)).toBe(0);
    expect((await later.get('/api/members/me').expect(200)).body.signupReward).toBe(30);
    await later.patch('/api/members/me').send({ displayName: '晚到' }).expect(200);
    expect(await balance(later)).toBe(30);

    expect((await scanned.post('/api/members/missions/claim').send({ code: url })).status).toBe(400);
    const audit = await db.execute<{ summary: string }>(sql`select summary from audit_logs where action = 'mission.update'`);
    expect(audit.rows[0]!.summary).toBe('修改任務「註冊會員」，改為註冊會員自動發放，補發給 1 位會員共 30 點');
  });

  it('其他類型不能互相轉換，註冊任務也不能改回掃碼任務', async () => {
    const admin = await staff('admin');
    const event = await admin.post('/api/staff/missions').send({ kind: 'event_participation', title: '參加比賽', points: 3 }).expect(201);
    expect((await admin.patch(`/api/staff/missions/${event.body.id}`).send({ kind: 'signup' })).status).toBe(400);
    const { id } = await signupMission(admin);
    expect((await admin.patch(`/api/staff/missions/${id}`).send({ kind: 'qr_scan' })).status).toBe(400);
  });
});

describe('參賽任務', () => {
  it('完賽結算時發給上場選手，同一週受上限限制', async () => {
    const admin = await staff('admin');
    await admin
      .post('/api/staff/missions')
      .send({ kind: 'event_participation', title: '參加比賽', points: 3, config: { weeklyCap: 5 } })
      .expect(201);
    const players = await Promise.all(['A', 'B', 'C', 'D'].map(member));
    await playEvent(admin, players);
    expect(await Promise.all(players.map(balance))).toEqual([3, 3, 3, 3]);
    await playEvent(admin, players);
    expect(await Promise.all(players.map(balance))).toEqual([5, 5, 5, 5]);
    await playEvent(admin, players);
    expect(await Promise.all(players.map(balance))).toEqual([5, 5, 5, 5]);

    const notes = await players[0]!.get('/api/members/notifications').expect(200);
    expect(notes.body.filter((n: { title: string }) => n.title === '獲得點數')).toHaveLength(2);
  });
});

describe('參賽點數', () => {
  it('完賽結算時每位選手各發一次，和參賽任務分開計算，並寫入帳本', async () => {
    const admin = await staff('admin');
    await admin
      .post('/api/staff/missions')
      .send({ kind: 'event_participation', title: '參加比賽', points: 3, config: { weeklyCap: null } })
      .expect(201);
    const players = await Promise.all(['A', 'B', 'C', 'D'].map(member));
    const eventId = await playEvent(admin, players, new Date(), 7);
    expect(await Promise.all(players.map(balance))).toEqual([10, 10, 10, 10]);

    const rows = await db.select().from(pointLedger).where(eq(pointLedger.source, 'event'));
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => r.delta === 7 && r.eventId === eventId)).toBe(true);
    const notes = await players[0]!.get('/api/members/notifications').expect(200);
    expect(notes.body.filter((n: { title: string }) => n.title === '獲得點數')).toHaveLength(2);

    const detail = await request(app).get(`/api/dojo/events/${eventId}`).expect(200);
    expect(detail.body.participationPoints).toBe(7);
  });

  it('後台建立、修改賽事時可以設定參賽點數，不能是負數', async () => {
    const admin = await staff('admin');
    const base = { name: '點數賽', venueId: 'taipei', seasonId: null, startsAt: new Date().toISOString(), capacity: 8, entryFee: 0, format: 'single_elimination', formatOptions: { seeding: 'random', thirdPlaceMatch: true, swissRounds: 4, pointsToWin: 4 } };
    const created = await admin.post('/api/staff/events').send({ ...base, participationPoints: 5 }).expect(201);
    expect(created.body.participationPoints).toBe(5);
    const fallback = await admin.post('/api/staff/events').send(base).expect(201);
    expect(fallback.body.participationPoints).toBe(0);
    await admin.post('/api/staff/events').send({ ...base, participationPoints: -1 }).expect(400);
    const updated = await admin.patch(`/api/staff/events/${created.body.id}`).send({ participationPoints: 12 }).expect(200);
    expect(updated.body.participationPoints).toBe(12);
  });
});

describe('參賽裝飾', () => {
  it('完賽結算時發給還沒有的選手，不自動套用，並發通知', async () => {
    const admin = await staff('admin');
    const barId = `event-bar-${Date.now()}`;
    await db.insert(rankingBars).values({ id: barId, name: '週末賽背景版', staticPath: 'event-bar.png' });
    const players = await Promise.all(['A', 'B', 'C', 'D'].map(member));
    const ids = await Promise.all(players.map(async (p) => (await p.get('/api/members/me').expect(200)).body.id as number));
    // A 已經有這條背景版，不會重複取得也不會收到通知
    await db.insert(userRankingBars).values({ userId: ids[0]!, barId });

    const eventId = await playEvent(admin, players, new Date(), 0, { rankingBarId: barId });
    const owners = await db.select().from(userRankingBars).where(eq(userRankingBars.barId, barId));
    expect(owners.map((o) => o.userId).sort((a, b) => a - b)).toEqual([...ids].sort((a, b) => a - b));
    const worn = await db.select({ bar: users.equippedRankingBarId }).from(users);
    expect(worn.every((u) => u.bar === null)).toBe(true);

    const noteTitles = async (p: Agent) => ((await p.get('/api/members/notifications').expect(200)).body as { title: string }[]).map((n) => n.title);
    expect(await noteTitles(players[0]!)).not.toContain('獲得裝飾');
    expect(await noteTitles(players[1]!)).toContain('獲得裝飾');

    const detail = await request(app).get(`/api/dojo/events/${eventId}`).expect(200);
    expect(detail.body.participationDecoration).toEqual({ kind: 'rankingBar', id: barId, name: '週末賽背景版', staticUrl: '/uploads/event-bar.png' });
  });

  it('後台只能設定一個已啟用的裝飾；裝飾停用後仍能修改其他欄位', async () => {
    const admin = await staff('admin');
    const titleId = `event-title-${Date.now()}`;
    const barId = `event-bar2-${Date.now()}`;
    await db.insert(customTitles).values({ id: titleId, name: '參賽稱號', staticPath: 'event-title.png' });
    await db.insert(rankingBars).values({ id: barId, name: '停用背景版', staticPath: 'off.png', enabled: false });
    const base = {
      name: '裝飾賽',
      venueId: 'taipei',
      seasonId: null,
      startsAt: new Date().toISOString(),
      capacity: 8,
      entryFee: 0,
      format: 'single_elimination',
      formatOptions: { seeding: 'random', thirdPlaceMatch: true, swissRounds: 4, pointsToWin: 4 },
    };
    await admin.post('/api/staff/events').send({ ...base, customTitleId: titleId, rankingBarId: barId }).expect(400);
    await admin.post('/api/staff/events').send({ ...base, rankingBarId: barId }).expect(400);
    const created = await admin.post('/api/staff/events').send({ ...base, customTitleId: titleId }).expect(201);
    expect(created.body).toMatchObject({ customTitleId: titleId, participationDecoration: { kind: 'customTitle', name: '參賽稱號' } });

    await db.update(customTitles).set({ enabled: false }).where(eq(customTitles.id, titleId));
    const renamed = await admin.patch(`/api/staff/events/${created.body.id}`).send({ name: '改名', customTitleId: titleId, avatarFrameId: null, rankingBarId: null }).expect(200);
    expect(renamed.body).toMatchObject({ name: '改名', customTitleId: titleId, participationDecoration: null });
    const cleared = await admin.patch(`/api/staff/events/${created.body.id}`).send({ customTitleId: null }).expect(200);
    expect(cleared.body.customTitleId).toBeNull();
  });
});

describe('兌換', () => {
  async function richPlayer(admin: Agent, points: number) {
    const p = await member('阿光');
    const me = await p.get('/api/members/me').expect(200);
    await admin.post('/api/staff/points/adjust').send({ userId: me.body.id, delta: points, reason: '測試' }).expect(201);
    return p;
  }

  it('avatar-frames 兌換立即套用、禁止重複扣點，移除商城綁定後才能刪除', async () => {
    const admin = await staff('admin');
    const player = await richPlayer(admin, 12);
    const userId = (await player.get('/api/members/me')).body.id as number;
    const id = `shop-${crypto.randomUUID()}`;
    await db.insert(avatarFrames).values({ id, staticPath: 'reward-test.png', name: '商城頭像框' });
    const productId = await product(admin, { avatarFrameId: id, cost: 5 });
    const staffProducts = (await admin.get('/api/staff/products').expect(200)).body;
    expect(staffProducts.find((p: { id: number }) => p.id === productId).imageUrl).toBe('/uploads/reward-test.png');
    // A previously uploaded product image must not override the decoration.
    await db.update(products).set({ imagePath: 'old-product.png' }).where(eq(products.id, productId));
    await db.update(avatarFrames).set({ animatedPath: 'decoration.gif' }).where(eq(avatarFrames.id, id));
    const animatedShop = (await player.get('/api/members/shop').expect(200)).body;
    expect(animatedShop.products.find((p: { id: number }) => p.id === productId).imageUrl).toBe('/uploads/decoration.gif');
    await db.update(avatarFrames).set({ animatedPath: 'updated-decoration.gif' }).where(eq(avatarFrames.id, id));
    const updatedShop = (await player.get('/api/members/shop').expect(200)).body;
    expect(updatedShop.products.find((p: { id: number }) => p.id === productId).imageUrl).toBe('/uploads/updated-decoration.gif');
    await db.update(avatarFrames).set({ animatedPath: null }).where(eq(avatarFrames.id, id));
    await db.update(avatarFrames).set({ staticPath: 'updated-decoration.png' }).where(eq(avatarFrames.id, id));
    const shop = (await player.get('/api/members/shop').expect(200)).body;
    expect(shop.products.find((p: { id: number }) => p.id === productId).imageUrl).toBe('/uploads/updated-decoration.png');
    const denied = await admin.delete(`/api/staff/avatar-frames/${id}`).expect(400);
    expect(JSON.stringify(denied.body)).toContain('此裝飾正在使用中，請先移除積分兌換');
    const results = await Promise.all([1, 2].map(() => player.post('/api/members/shop/redeem').send({ productId })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
    const redemption = results.find((r) => r.status === 201)!.body;
    expect(redemption.status).toBe('fulfilled');
    expect(redemption.fulfilledAt).toBeTruthy();
    expect(await balance(player)).toBe(7);
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    expect(user!.equippedFrameId).toBe(id);
    expect(await db.select().from(userAvatarFrames).where(eq(userAvatarFrames.userId, userId))).toHaveLength(1);
    await admin.post(`/api/staff/redemptions/${redemption.id}/cancel`).send({ reason: '測試' }).expect(400);
    await admin.patch(`/api/staff/products/${productId}`).send({ active: false }).expect(200);
    await admin.delete(`/api/staff/avatar-frames/${id}`).expect(400);
    await admin.patch(`/api/staff/products/${productId}`).send({ avatarFrameId: null }).expect(200);
    await admin.delete(`/api/staff/avatar-frames/${id}`).expect(200);
  });

  it('custom-titles 兌換立即套用、禁止重複扣點，移除商城綁定後才能刪除', async () => {
    const admin = await staff('admin');
    const player = await richPlayer(admin, 12);
    const userId = (await player.get('/api/members/me')).body.id as number;
    const id = `shop-${crypto.randomUUID()}`;
    await db.insert(customTitles).values({ id, staticPath: 'reward-test.png' });
    const productId = await product(admin, { customTitleId: id, cost: 5 });
    const staffProducts = (await admin.get('/api/staff/products').expect(200)).body;
    expect(staffProducts.find((p: { id: number }) => p.id === productId).imageUrl).toBe('/uploads/reward-test.png');
    // A previously uploaded product image must not override the decoration.
    await db.update(products).set({ imagePath: 'old-product.png' }).where(eq(products.id, productId));
    await db.update(customTitles).set({ animatedPath: 'decoration.gif' }).where(eq(customTitles.id, id));
    const animatedShop = (await player.get('/api/members/shop').expect(200)).body;
    expect(animatedShop.products.find((p: { id: number }) => p.id === productId).imageUrl).toBe('/uploads/decoration.gif');
    await db.update(customTitles).set({ animatedPath: 'updated-decoration.gif' }).where(eq(customTitles.id, id));
    const updatedShop = (await player.get('/api/members/shop').expect(200)).body;
    expect(updatedShop.products.find((p: { id: number }) => p.id === productId).imageUrl).toBe('/uploads/updated-decoration.gif');
    await db.update(customTitles).set({ animatedPath: null }).where(eq(customTitles.id, id));
    await db.update(customTitles).set({ staticPath: 'updated-decoration.png' }).where(eq(customTitles.id, id));
    const shop = (await player.get('/api/members/shop').expect(200)).body;
    expect(shop.products.find((p: { id: number }) => p.id === productId).imageUrl).toBe('/uploads/updated-decoration.png');
    const denied = await admin.delete(`/api/staff/custom-titles/${id}`).expect(400);
    expect(JSON.stringify(denied.body)).toContain('此裝飾正在使用中，請先移除積分兌換');
    const results = await Promise.all([1, 2].map(() => player.post('/api/members/shop/redeem').send({ productId })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
    const redemption = results.find((r) => r.status === 201)!.body;
    expect(redemption.status).toBe('fulfilled');
    expect(redemption.fulfilledAt).toBeTruthy();
    expect(await balance(player)).toBe(7);
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    expect(user!.equippedDecorationTitleId).toBe(id);
    expect(await db.select().from(userCustomTitles).where(eq(userCustomTitles.userId, userId))).toHaveLength(1);
    await admin.post(`/api/staff/redemptions/${redemption.id}/cancel`).send({ reason: '測試' }).expect(400);
    await admin.patch(`/api/staff/products/${productId}`).send({ active: false }).expect(200);
    await admin.delete(`/api/staff/custom-titles/${id}`).expect(400);
    await admin.patch(`/api/staff/products/${productId}`).send({ customTitleId: null }).expect(200);
    await admin.delete(`/api/staff/custom-titles/${id}`).expect(200);
  });

  it('正在輪播背景版時，兌換到的背景版接在輪播最後', async () => {
    const admin = await staff('admin');
    const player = await richPlayer(admin, 12);
    const userId = (await player.get('/api/members/me')).body.id as number;
    const [a, b, bought] = [1, 2, 3].map(() => `carousel-${crypto.randomUUID()}`) as [string, string, string];
    await db.insert(rankingBars).values([a, b, bought].map((id) => ({ id, staticPath: 'reward-test.png' })));
    await db.insert(userRankingBars).values([a, b].map((barId) => ({ userId, barId })));
    await player.put('/api/members/me/ranking-bar-carousel').send({ barIds: [b, a] }).expect(200);
    const productId = await product(admin, { rankingBarId: bought, cost: 5 });
    await player.post('/api/members/shop/redeem').send({ productId }).expect(201);
    expect((await player.get('/api/members/me')).body).toMatchObject({ equippedRankingBarId: b, rankingBarCarousel: [b, a, bought] });
  });

  it('ranking-bars 兌換立即套用、禁止重複扣點，移除商城綁定後才能刪除', async () => {
    const admin = await staff('admin');
    const player = await richPlayer(admin, 12);
    const userId = (await player.get('/api/members/me')).body.id as number;
    const id = `shop-${crypto.randomUUID()}`;
    await db.insert(rankingBars).values({ id, staticPath: 'reward-test.png' });
    const productId = await product(admin, { rankingBarId: id, cost: 5 });
    const staffProducts = (await admin.get('/api/staff/products').expect(200)).body;
    expect(staffProducts.find((p: { id: number }) => p.id === productId).imageUrl).toBe('/uploads/reward-test.png');
    // A previously uploaded product image must not override the decoration.
    await db.update(products).set({ imagePath: 'old-product.png' }).where(eq(products.id, productId));
    await db.update(rankingBars).set({ animatedPath: 'decoration.gif' }).where(eq(rankingBars.id, id));
    const animatedShop = (await player.get('/api/members/shop').expect(200)).body;
    expect(animatedShop.products.find((p: { id: number }) => p.id === productId).imageUrl).toBe('/uploads/decoration.gif');
    await db.update(rankingBars).set({ animatedPath: 'updated-decoration.gif' }).where(eq(rankingBars.id, id));
    const updatedShop = (await player.get('/api/members/shop').expect(200)).body;
    expect(updatedShop.products.find((p: { id: number }) => p.id === productId).imageUrl).toBe('/uploads/updated-decoration.gif');
    await db.update(rankingBars).set({ animatedPath: null }).where(eq(rankingBars.id, id));
    await db.update(rankingBars).set({ staticPath: 'updated-decoration.png' }).where(eq(rankingBars.id, id));
    const shop = (await player.get('/api/members/shop').expect(200)).body;
    expect(shop.products.find((p: { id: number }) => p.id === productId).imageUrl).toBe('/uploads/updated-decoration.png');
    const denied = await admin.delete(`/api/staff/ranking-bars/${id}`).expect(400);
    expect(JSON.stringify(denied.body)).toContain('此裝飾正在使用中，請先移除積分兌換');
    const results = await Promise.all([1, 2].map(() => player.post('/api/members/shop/redeem').send({ productId })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 400]);
    const redemption = results.find((r) => r.status === 201)!.body;
    expect(redemption.status).toBe('fulfilled');
    expect(redemption.fulfilledAt).toBeTruthy();
    expect(await balance(player)).toBe(7);
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    expect(user!.equippedRankingBarId).toBe(id);
    expect(await db.select().from(userRankingBars).where(eq(userRankingBars.userId, userId))).toHaveLength(1);
    await admin.post(`/api/staff/redemptions/${redemption.id}/cancel`).send({ reason: '測試' }).expect(400);
    await admin.patch(`/api/staff/products/${productId}`).send({ active: false }).expect(200);
    await admin.delete(`/api/staff/ranking-bars/${id}`).expect(400);
    await admin.patch(`/api/staff/products/${productId}`).send({ rankingBarId: null }).expect(200);
    await admin.delete(`/api/staff/ranking-bars/${id}`).expect(200);
  });

  it('裝飾兌換點數不足時，不扣庫存、不取得或套用裝飾', async () => {
    const admin = await staff('admin');
    const player = await richPlayer(admin, 2);
    const userId = (await player.get('/api/members/me')).body.id as number;
    const id = `shop-${crypto.randomUUID()}`;
    await db.insert(customTitles).values({ id, staticPath: 'reward-test.png' });
    const productId = await product(admin, { customTitleId: id, cost: 5, stock: 1 });
    await player.post('/api/members/shop/redeem').send({ productId }).expect(400);
    expect(await balance(player)).toBe(2);
    expect(await db.select().from(userCustomTitles).where(eq(userCustomTitles.userId, userId))).toHaveLength(0);
    expect(await db.select().from(redemptions).where(eq(redemptions.productId, productId))).toHaveLength(0);
    const [p] = await db.select().from(products).where(eq(products.id, productId));
    expect(p!.stock).toBe(1);
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    expect(user!.equippedDecorationTitleId).toBeNull();
  });

  it('點數或庫存不足、未上架、超過每人上限時不能兌換', async () => {
    const admin = await staff('admin');
    const p = await richPlayer(admin, 12);
    const hidden = await product(admin, { active: false });
    expect((await p.post('/api/members/shop/redeem').send({ productId: hidden })).status).toBe(400);
    const pricey = await product(admin, { cost: 100 });
    expect((await p.post('/api/members/shop/redeem').send({ productId: pricey })).status).toBe(400);
    const single = await product(admin, { stock: 1 });
    await p.post('/api/members/shop/redeem').send({ productId: single }).expect(201);
    expect((await p.post('/api/members/shop/redeem').send({ productId: single })).status).toBe(400);
    const limited = await product(admin, { cost: 1, perUserLimit: 1 });
    await p.post('/api/members/shop/redeem').send({ productId: limited }).expect(201);
    expect((await p.post('/api/members/shop/redeem').send({ productId: limited })).status).toBe(400);
    expect(await balance(p)).toBe(6);
  });

  it('同時兌換不會讓餘額變成負數', async () => {
    const admin = await staff('admin');
    const p = await richPlayer(admin, 10);
    const id = await product(admin, { cost: 3 });
    const results = await Promise.all(Array.from({ length: 8 }, () => p.post('/api/members/shop/redeem').send({ productId: id })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(3);
    expect(await balance(p)).toBe(1);
  });

  it('櫃台掃碼交付；選手不能自行取消；工作人員取消會退點並補回庫存；已交付不能取消', async () => {
    const admin = await staff('admin');
    const desk = await staff('desk');
    const p = await richPlayer(admin, 10);
    const id = await product(admin, { cost: 4, stock: 2 });
    const a = await p.post('/api/members/shop/redeem').send({ productId: id }).expect(201);
    const b = await p.post('/api/members/shop/redeem').send({ productId: id }).expect(201);
    expect(await balance(p)).toBe(2);

    expect((await desk.post('/api/staff/redemptions/fulfill').send({ code: `FPR1.${a.body.id}.forged` })).status).toBe(400);
    const done = await desk.post('/api/staff/redemptions/fulfill').send({ code: redemptionCode(a.body.id) }).expect(200);
    expect(done.body).toMatchObject({ status: 'fulfilled', fulfilledByName: '櫃台', userName: '阿光' });
    expect((await desk.post('/api/staff/redemptions/fulfill').send({ code: redemptionCode(a.body.id) })).status).toBe(409);
    expect((await desk.post(`/api/staff/redemptions/${a.body.id}/cancel`).send({ reason: '測試' })).status).toBe(400);

    expect((await p.post(`/api/members/redemptions/${b.body.id}/cancel`)).status).toBe(404);
    expect(await balance(p)).toBe(2);
    await desk.post(`/api/staff/redemptions/${b.body.id}/cancel`).send({ reason: '選手不要了' }).expect(200);
    expect(await balance(p)).toBe(6);
    const list = await admin.get('/api/staff/products').expect(200);
    expect(list.body.find((x: { id: number }) => x.id === id).stock).toBe(1);

    const other = await member('別人');
    expect((await other.get(`/api/members/redemptions/${a.body.id}/qr`)).status).toBe(404);
  });
});

describe('獎勵點數', () => {
  async function richPlayer(admin: Agent, points: number) {
    const p = await member('阿光');
    const me = await p.get('/api/members/me').expect(200);
    await admin.post('/api/staff/points/adjust').send({ userId: me.body.id, delta: points, reason: '測試' }).expect(201);
    return p;
  }

  /** 用獎勵點數錢包發點，模擬下注派彩 */
  const giveBonus = (userId: number, delta: number) =>
    db.transaction((tx) => applyPoints(tx, { userId, delta, wallet: 'bonus', source: 'bet_payout', refKey: `test-bonus:${crypto.randomUUID()}`, reason: '測試派彩' }));

  it('獎勵點數不能兌換實體商品；虛擬裝飾先扣獎勵點數，不夠再扣商城點數', async () => {
    const admin = await staff('admin');
    const player = await richPlayer(admin, 3);
    const userId = (await player.get('/api/members/me')).body.id as number;
    await giveBonus(userId, 10);
    expect((await player.get('/api/members/me')).body).toMatchObject({ pointBalance: 3, bonusBalance: 10 });

    const sticker = await product(admin, { cost: 5 });
    const denied = await player.post('/api/members/shop/redeem').send({ productId: sticker }).expect(400);
    expect(denied.body.error).toContain('獎勵點數不能兌換實體商品');

    const id = `bonus-${crypto.randomUUID()}`;
    await db.insert(customTitles).values({ id, staticPath: 'reward-test.png' });
    const title = await product(admin, { customTitleId: id, cost: 12 });
    await player.post('/api/members/shop/redeem').send({ productId: title }).expect(201);
    expect((await player.get('/api/members/me')).body).toMatchObject({ pointBalance: 1, bonusBalance: 0 });
    const [r] = await db.select().from(redemptions).where(eq(redemptions.productId, title));
    expect(r).toMatchObject({ cost: 12, bonusCost: 10, status: 'fulfilled' });
    const shop = (await player.get('/api/members/shop').expect(200)).body;
    expect(shop).toMatchObject({ balance: 1, bonusBalance: 0 });
    const ledger = (await player.get('/api/members/points/ledger').expect(200)).body.items as { wallet: string; delta: number; balanceAfter: number }[];
    expect(ledger.slice(0, 3).map((l) => [l.wallet, l.delta, l.balanceAfter])).toEqual([
      ['shop', -2, 1],
      ['bonus', -10, 0],
      ['bonus', 10, 10],
    ]);
    expect((await verifyLedger()).ok).toBe(true);
  });

  it('帳本稽核會分別核對兩個錢包的餘額', async () => {
    const admin = await staff('admin');
    const player = await richPlayer(admin, 3);
    const userId = (await player.get('/api/members/me')).body.id as number;
    await giveBonus(userId, 4);
    expect((await verifyLedger()).ok).toBe(true);
    await db.update(users).set({ bonusBalance: 9 }).where(eq(users.id, userId));
    const result = await verifyLedger();
    expect(result.problems.map((p) => p.issue)).toEqual(['目前獎勵點數 9 與帳本加總 4 不符']);
  });
});

describe('帳本稽核', () => {
  it('會員與後台帳本跨頁不遺漏紀錄，且總數維持會員與搜尋篩選', async () => {
    const admin = await staff('admin');
    const player = await member('翻頁選手');
    const other = await member('另一位選手');
    const playerId = (await player.get('/api/members/me').expect(200)).body.id;
    const otherId = (await other.get('/api/members/me').expect(200)).body.id;
    for (let i = 1; i <= 41; i++) {
      await admin.post('/api/staff/points/adjust').send({ userId: playerId, delta: 1, reason: `翻頁 ${i}` }).expect(201);
    }
    await admin.post('/api/staff/points/adjust').send({ userId: otherId, delta: 1, reason: '其他會員' }).expect(201);

    const memberPages = [];
    for (let page = 1; page <= 3; page++) {
      const result = await player.get('/api/members/points/ledger').query({ page }).expect(200);
      expect(result.body).toMatchObject({ total: 41, page, pageSize: 20 });
      expect(result.body.items).toHaveLength(page === 3 ? 1 : 20);
      memberPages.push(...result.body.items);
    }
    expect(new Set(memberPages.map((row) => row.id)).size).toBe(41);
    expect(memberPages[0].reason).toBe('翻頁 41');
    expect(memberPages[40].reason).toBe('翻頁 1');

    const first = await admin.get('/api/staff/points/ledger').query({ q: '翻頁選手' }).expect(200);
    const second = await admin.get('/api/staff/points/ledger').query({ q: '翻頁選手', page: 2 }).expect(200);
    expect(first.body).toMatchObject({ total: 41, page: 1, pageSize: 40 });
    expect(first.body.items).toHaveLength(40);
    expect(second.body).toMatchObject({ total: 41, page: 2, pageSize: 40 });
    expect(second.body.items).toEqual([expect.objectContaining({ userId: playerId, reason: '翻頁 1' })]);
    expect(new Set([...first.body.items, ...second.body.items].map((row) => row.id)).size).toBe(41);
    const beyond = await player.get('/api/members/points/ledger').query({ page: 4 }).expect(200);
    expect(beyond.body).toMatchObject({ total: 41, items: [] });
    await player.get('/api/members/points/ledger').query({ page: 0 }).expect(400);
    await admin.get('/api/staff/points/ledger').query({ page: -1 }).expect(400);
  });

  it('帳本不能修改或刪除；驗證能找出被改過的餘額', async () => {
    const admin = await staff('admin');
    const { url } = await qrMission(admin);
    const p = await member('阿光');
    await p.post('/api/members/missions/claim').send({ code: url }).expect(200);

    await expect(db.update(pointLedger).set({ delta: 999 })).rejects.toThrow();
    await expect(db.delete(pointLedger)).rejects.toThrow();

    const ok = await admin.post('/api/staff/points/verify').expect(200);
    expect(ok.body).toMatchObject({ ok: true, entries: 1, problems: [] });

    const me = await p.get('/api/members/me').expect(200);
    await db.update(users).set({ pointBalance: 500 }).where(eq(users.id, me.body.id));
    const bad = await admin.post('/api/staff/points/verify').expect(200);
    expect(bad.body.ok).toBe(false);
    expect(bad.body.problems[0].userId).toBe(me.body.id);

    const ledger = await admin.get('/api/staff/points/ledger').query({ q: '阿光' }).expect(200);
    expect(ledger.body.items).toHaveLength(1);
    expect(ledger.body).toMatchObject({ total: 1, page: 1 });
    expect(ledger.body.items[0]).toMatchObject({ source: 'mission', missionTitle: '來店打卡', delta: 5 });
  });

  it('會員與權限不足的工作人員不能使用後台點數功能', async () => {
    const p = await member('阿光');
    await p.get('/api/staff/points/ledger').expect(401);
    await p.post('/api/staff/points/adjust').send({ userId: 1, delta: 100, reason: 'x' }).expect(401);
    await p.post('/api/staff/products').send({ name: 'x', cost: 1 }).expect(401);
    const desk = await staff('desk');
    await desk.post('/api/staff/points/verify').expect(403);
    await db.insert(staffAccounts).values({ username: 'ref', displayName: '裁判', role: 'referee', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false });
    const ref = await staff('ref');
    await ref.get('/api/staff/points/ledger').expect(403);
    await ref.post('/api/staff/points/adjust').send({ userId: 1, delta: 100, reason: 'x' }).expect(403);
    await desk.post('/api/staff/missions').send({ kind: 'qr_scan', title: 'x', points: 1 }).expect(403);
    await desk.get('/api/staff/redemptions').expect(200);
  });

  it('櫃台可以上架、修改與下架商品', async () => {
    await db.insert(staffAccounts).values({
      username: 'ref',
      displayName: '裁判',
      role: 'referee',
      passwordHash: await hashPassword(PASSWORD),
      mustChangePassword: false,
    });
    const ref = await staff('ref');
    await ref.post('/api/staff/products').send({ name: 'x', cost: 1 }).expect(403);

    const desk = await staff('desk');
    const created = await desk.post('/api/staff/products').send({ name: '飲料券', description: '現場兌換', cost: 8, stock: 12, active: true, categoryId }).expect(201);
    expect(created.body).toMatchObject({ name: '飲料券', cost: 8, stock: 12, active: true });
    const updated = await desk.patch(`/api/staff/products/${created.body.id}`).send({ active: false, cost: 6 }).expect(200);
    expect(updated.body).toMatchObject({ active: false, cost: 6 });
    const list = await desk.get('/api/staff/products').expect(200);
    expect(list.body.find((p: { id: number }) => p.id === created.body.id)).toMatchObject({ name: '飲料券', active: false });
  });

  it('手動調點不能扣到負數，並寫入 audit log', async () => {
    const admin = await staff('admin');
    const p = await member('阿光');
    const me = await p.get('/api/members/me').expect(200);
    expect((await admin.post('/api/staff/points/adjust').send({ userId: me.body.id, delta: -1, reason: '扣' })).status).toBe(400);
    await admin.post('/api/staff/points/adjust').send({ userId: me.body.id, delta: 3, reason: '補發' }).expect(201);
    const logs = await db.execute<{ action: string }>(sql`select action from audit_logs where action = 'points.adjust'`);
    expect(logs.rows).toHaveLength(1);
  });
});

describe('商品分類', () => {
  type Category = { id: number; name: string; sort: number; enabled: boolean; products: number; listed: number };

  it('工作人員可以新增、修改、停用與刪除分類，名稱不能重複，操作都寫入稽核紀錄', async () => {
    await db.insert(staffAccounts).values({ username: 'ref', displayName: '裁判', role: 'referee', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false });
    const ref = await staff('ref');
    await ref.get('/api/staff/product-categories').expect(403);
    await ref.post('/api/staff/product-categories').send({ name: '零食' }).expect(403);
    const p = await member('阿光');
    await p.post('/api/staff/product-categories').send({ name: '零食' }).expect(401);

    const desk = await staff('desk');
    const created = await desk.post('/api/staff/product-categories').send({ name: ' 零食 ', sort: 5 }).expect(201);
    expect(created.body).toMatchObject({ name: '零食', sort: 5, enabled: true, products: 0, listed: 0 });
    const id = created.body.id as number;
    await desk.post('/api/staff/product-categories').send({ name: '' }).expect(400);
    await desk.post('/api/staff/product-categories').send({ name: '周邊' }).expect(409);
    await desk.post('/api/staff/product-categories').send({ name: 'ABC' }).expect(201);
    await desk.post('/api/staff/product-categories').send({ name: 'abc' }).expect(409);

    const renamed = await desk.patch(`/api/staff/product-categories/${id}`).send({ name: '飲料零食' }).expect(200);
    expect(renamed.body).toMatchObject({ id, name: '飲料零食', sort: 5, enabled: true });
    await desk.patch(`/api/staff/product-categories/${id}`).send({ name: '周邊' }).expect(409);
    await desk.patch('/api/staff/product-categories/9999').send({ name: 'x' }).expect(404);
    const disabled = await desk.patch(`/api/staff/product-categories/${id}`).send({ enabled: false }).expect(200);
    expect(disabled.body).toMatchObject({ name: '飲料零食', enabled: false });

    // 有商品使用的分類不能刪除，商品改到其他分類後才能刪
    const productId = await product(desk, { categoryId });
    const list = (await desk.get('/api/staff/product-categories').expect(200)).body as Category[];
    expect(list.find((c) => c.id === categoryId)).toMatchObject({ products: 1, listed: 1 });
    expect(list.at(-1)).toMatchObject({ id, enabled: false });
    const blocked = await desk.delete(`/api/staff/product-categories/${categoryId}`).expect(409);
    expect(blocked.body.error).toContain('還有 1 個商品');
    await desk.delete(`/api/staff/product-categories/${id}`).expect(204);
    await desk.delete(`/api/staff/product-categories/${id}`).expect(404);
    const other = (await desk.post('/api/staff/product-categories').send({ name: '其他' }).expect(201)).body.id as number;
    await desk.patch(`/api/staff/products/${productId}`).send({ categoryId: other }).expect(200);
    await desk.delete(`/api/staff/product-categories/${categoryId}`).expect(204);

    const logs = await db.execute<{ action: string; entity_id: string; summary: string }>(
      sql`select action, entity_id, summary from audit_logs where entity_type = 'product-category' order by id`,
    );
    expect(logs.rows.map((r) => r.action)).toEqual([
      'product-category.create',
      'product-category.create',
      'product-category.update',
      'product-category.update',
      'product-category.delete',
      'product-category.create',
      'product-category.delete',
    ]);
    expect(logs.rows.map((r) => r.summary)).toContain('商品分類「零食」改名為「飲料零食」');
    expect(logs.rows.map((r) => r.summary)).toContain('停用商品分類「飲料零食」');

    // 稽核報表的「商品」分類包含分類操作
    const admin = await staff('admin');
    const report = await admin.get('/api/staff/audit-logs?category=product').expect(200);
    expect(report.body.items.some((r: { action: string; category: string }) => r.action === 'product-category.delete' && r.category === 'product')).toBe(true);
  });

  it('沒有分類的商品不能上架：可以先存成未上架，設定分類後才能上架', async () => {
    const desk = await staff('desk');
    const player = await member('阿光');

    const noCategory = await desk.post('/api/staff/products').send({ name: '徽章', cost: 3, active: true }).expect(400);
    expect(noCategory.body.error).toBe('上架前請先選擇商品分類');
    const draft = await desk.post('/api/staff/products').send({ name: '徽章', cost: 3 }).expect(201);
    expect(draft.body).toMatchObject({ active: false, categoryId: null, categoryName: null });
    expect((await desk.patch(`/api/staff/products/${draft.body.id}`).send({ active: true }).expect(400)).body.error).toBe('上架前請先選擇商品分類');
    await desk.post('/api/staff/products').send({ name: '徽章', cost: 3, active: true, categoryId: 9999 }).expect(400);
    const listed = await desk.patch(`/api/staff/products/${draft.body.id}`).send({ active: true, categoryId }).expect(200);
    expect(listed.body).toMatchObject({ active: true, categoryId, categoryName: '周邊', categoryEnabled: true });
    // 上架中的商品不能把分類拿掉；下架後才可以
    await desk.patch(`/api/staff/products/${draft.body.id}`).send({ categoryId: null }).expect(400);
    await desk.patch(`/api/staff/products/${draft.body.id}`).send({ active: false, categoryId: null }).expect(200);

    // 只供發券的商品不會上架，可以沒有分類
    await desk.post('/api/staff/products').send({ name: '飲料', cost: 0, voucherOnly: true }).expect(201);

    // 資料庫也擋下沒有分類卻上架的商品
    const [legacy] = await db.insert(products).values({ name: '舊商品', cost: 2 }).returning();
    await expect(db.update(products).set({ active: true }).where(eq(products.id, legacy!.id))).rejects.toThrow();
    const staffList = (await desk.get('/api/staff/products').expect(200)).body as { id: number; active: boolean; categoryId: number | null }[];
    expect(staffList.find((x) => x.id === legacy!.id)).toMatchObject({ active: false, categoryId: null });
    expect((await player.get('/api/members/shop').expect(200)).body.products).toHaveLength(0);
  });

  it('商城依分類排序列出有上架商品的分類；停用分類的商品不會出現也不能兌換，停用的分類不能選', async () => {
    const admin = await staff('admin');
    const player = await member('阿光');
    const userId = (await player.get('/api/members/me').expect(200)).body.id as number;
    await admin.post('/api/staff/points/adjust').send({ userId, delta: 50, reason: '測試' }).expect(201);
    const snacks = (await admin.post('/api/staff/product-categories').send({ name: '零食', sort: -1 }).expect(201)).body.id as number;
    await admin.post('/api/staff/product-categories').send({ name: '空分類' }).expect(201);
    const sticker = await product(admin);
    const candy = await product(admin, { name: '糖果', categoryId: snacks });

    let shop = (await player.get('/api/members/shop').expect(200)).body;
    expect(shop.categories).toEqual([
      { id: snacks, name: '零食', sort: -1 },
      { id: categoryId, name: '周邊', sort: 0 },
    ]);
    expect(shop.products.find((x: { id: number }) => x.id === candy)).toMatchObject({ categoryId: snacks, categoryName: '零食' });

    await admin.patch(`/api/staff/product-categories/${snacks}`).send({ enabled: false }).expect(200);
    shop = (await player.get('/api/members/shop').expect(200)).body;
    expect(shop.categories.map((c: { id: number }) => c.id)).toEqual([categoryId]);
    expect(shop.products.map((x: { id: number }) => x.id)).toEqual([sticker]);
    await player.post('/api/members/shop/redeem').send({ productId: candy }).expect(400);
    const staffCandy = (await admin.get('/api/staff/products').expect(200)).body.find((x: { id: number }) => x.id === candy);
    expect(staffCandy).toMatchObject({ active: true, categoryEnabled: false });

    // 停用的分類不能再選給商品；修改其他欄位不受影響
    await admin.patch(`/api/staff/products/${candy}`).send({ cost: 4 }).expect(200);
    expect((await admin.patch(`/api/staff/products/${sticker}`).send({ categoryId: snacks }).expect(400)).body.error).toBe('分類「零食」已停用，請選擇其他分類');
    await admin.post('/api/staff/products').send({ name: '餅乾', cost: 1, categoryId: snacks }).expect(400);

    await admin.patch(`/api/staff/product-categories/${snacks}`).send({ enabled: true }).expect(200);
    await player.post('/api/members/shop/redeem').send({ productId: candy }).expect(201);
  });
});

describe('工作人員發放點數', () => {
  it('工作人員可以發放與扣回點數、看帳本；驗證帳本仍限管理員', async () => {
    const desk = await staff('desk');
    const admin = await staff('admin');
    const player = await member('發點選手');
    const userId = (await player.get('/api/members/me').expect(200)).body.id as number;

    const granted = await desk.post('/api/staff/points/adjust').send({ userId, delta: 10, reason: '活動補發' }).expect(201);
    expect(granted.body.balance).toBe(10);
    expect(await balance(player)).toBe(10);

    const ledger = await desk.get('/api/staff/points/ledger').query({ q: '發點選手' }).expect(200);
    expect(ledger.body.items[0]).toMatchObject({ delta: 10, reason: '活動補發', staffName: '櫃台' });

    await desk.post('/api/staff/points/adjust').send({ userId, delta: -3, reason: '扣回' }).expect(201);
    expect(await balance(player)).toBe(7);
    await desk.post('/api/staff/points/adjust').send({ userId, delta: -100, reason: '扣過頭' }).expect(400);
    expect(await balance(player)).toBe(7);
    await desk.post('/api/staff/points/verify').expect(403);
    await admin.post('/api/staff/points/verify').expect(200);
  });
});

describe('兌換券', () => {
  it('只供發券的商品不上架、不用點數、商城看不到也兌換不了，裝飾不能設為只供發券', async () => {
    const admin = await staff('admin');
    const desk = await staff('desk');
    const player = await member('拿獎選手');
    const userId = (await player.get('/api/members/me').expect(200)).body.id as number;
    await admin.post('/api/staff/points/adjust').send({ userId, delta: 50, reason: '測試' }).expect(201);

    const created = await desk.post('/api/staff/products').send({ name: '飲料一杯', cost: 10, perUserLimit: 2, stock: 5, active: true, voucherOnly: true }).expect(201);
    expect(created.body).toMatchObject({ name: '飲料一杯', voucherOnly: true, active: false, cost: 0, perUserLimit: null, stock: 5 });
    await desk.patch(`/api/staff/products/${created.body.id}`).send({ active: true }).expect(400);
    expect((await player.get('/api/members/shop').expect(200)).body.products).toHaveLength(0);
    await player.post('/api/members/shop/redeem').send({ productId: created.body.id }).expect(400);

    // 改回商城商品要填點數
    await desk.patch(`/api/staff/products/${created.body.id}`).send({ voucherOnly: false }).expect(400);
    const back = await desk.patch(`/api/staff/products/${created.body.id}`).send({ voucherOnly: false, cost: 6, active: true, categoryId }).expect(200);
    expect(back.body).toMatchObject({ voucherOnly: false, active: true, cost: 6 });
    await desk.post('/api/staff/products').send({ name: '一般商品', cost: 0 }).expect(400);

    const frameId = `voucher-only-${crypto.randomUUID()}`;
    await db.insert(avatarFrames).values({ id: frameId, staticPath: 'voucher-only.png', name: '頭像框' });
    await admin.post('/api/staff/products').send({ name: '頭像框', cost: 5, avatarFrameId: frameId, voucherOnly: true }).expect(400);
  });

  it('工作人員可以發送兌換券：不扣點、扣庫存、通知選手、出現在我的兌換券並可在櫃台交付', async () => {
    const admin = await staff('admin');
    const desk = await staff('desk');
    const player = await member('拿獎選手');
    const userId = (await player.get('/api/members/me').expect(200)).body.id as number;
    const drink = await product(admin, { name: '飲料一杯', stock: 10, voucherOnly: true });

    const res = await desk.post('/api/staff/redemptions/issue').send({ userId, productId: drink, quantity: 2, note: '冠軍獎品' }).expect(201);
    expect(res.body).toHaveLength(2);
    expect(res.body[0]).toMatchObject({ productId: drink, productName: '飲料一杯', cost: 0, status: 'pending', issued: true, issueNote: '冠軍獎品' });
    const stock = (await admin.get('/api/staff/products').expect(200)).body.find((x: { id: number }) => x.id === drink);
    expect(stock).toMatchObject({ stock: 8, redeemed: 2, pending: 2 });
    expect(await balance(player)).toBe(0);

    const mine = await player.get('/api/members/vouchers').expect(200);
    expect(mine.body).toHaveLength(2);
    await player.get(`/api/members/redemptions/${mine.body[0].id}/qr`).expect(200);
    const notes = await player.get('/api/members/notifications').expect(200);
    expect(notes.body).toEqual(expect.arrayContaining([expect.objectContaining({ title: '收到兌換券' })]));

    const done = await desk.post('/api/staff/redemptions/fulfill').send({ code: redemptionCode(mine.body[0].id) }).expect(200);
    expect(done.body).toMatchObject({ status: 'fulfilled', issued: true, issuedByName: '櫃台' });
    const after = await player.get('/api/members/vouchers').expect(200);
    expect(after.body[0].status).toBe('pending');
    expect(after.body.map((r: { status: string }) => r.status).sort()).toEqual(['fulfilled', 'pending']);
  });

  it('可以發送未上架的商品並扣庫存；不佔每人兌換上限；作廢補回庫存、不寫點數帳本', async () => {
    const admin = await staff('admin');
    const desk = await staff('desk');
    const player = await member('拿獎選手');
    const userId = (await player.get('/api/members/me').expect(200)).body.id as number;
    await admin.post('/api/staff/points/adjust').send({ userId, delta: 10, reason: '測試' }).expect(201);
    const hidden = await product(admin, { name: '限定陀螺', cost: 3, stock: 3, active: false });
    const listed = await product(admin, { name: '貼紙', cost: 3, perUserLimit: 1 });

    const res = await desk.post('/api/staff/redemptions/issue').send({ userId, productId: hidden, quantity: 2, note: '活動獎品' }).expect(201);
    expect(res.body[0]).toMatchObject({ productId: hidden, productName: '限定陀螺', cost: 0 });
    let list = await admin.get('/api/staff/products').expect(200);
    expect(list.body.find((x: { id: number }) => x.id === hidden).stock).toBe(1);
    await desk.post('/api/staff/redemptions/issue').send({ userId, productId: hidden, quantity: 2, note: '超過庫存' }).expect(400);

    await desk.post('/api/staff/redemptions/issue').send({ userId, productId: listed, quantity: 1, note: '補償' }).expect(201);
    await player.post('/api/members/shop/redeem').send({ productId: listed }).expect(201);
    expect(await balance(player)).toBe(7);

    const ledgerBefore = await db.select().from(pointLedger);
    await desk.post(`/api/staff/redemptions/${res.body[0].id}/cancel`).send({ reason: '發錯人' }).expect(200);
    list = await admin.get('/api/staff/products').expect(200);
    expect(list.body.find((x: { id: number }) => x.id === hidden).stock).toBe(2);
    expect(await db.select().from(pointLedger)).toHaveLength(ledgerBefore.length);
    expect(await balance(player)).toBe(7);
    await admin.post('/api/staff/points/verify').expect(200);
  });

  it('後台清單只列發送的兌換券，可以依狀態、選手或品項篩選', async () => {
    const admin = await staff('admin');
    const desk = await staff('desk');
    const a = await member('阿光');
    const b = await member('小翔');
    const aId = (await a.get('/api/members/me').expect(200)).body.id as number;
    const bId = (await b.get('/api/members/me').expect(200)).body.id as number;
    await admin.post('/api/staff/points/adjust').send({ userId: aId, delta: 10, reason: '測試' }).expect(201);
    const bought = await product(admin, { name: '貼紙', cost: 3 });
    await a.post('/api/members/shop/redeem').send({ productId: bought }).expect(201);

    const drink = await product(admin, { name: '飲料一杯', voucherOnly: true });
    const cookie = await product(admin, { name: '餅乾', voucherOnly: true });
    const first = await desk.post('/api/staff/redemptions/issue').send({ userId: aId, productId: drink, quantity: 1, note: '冠軍' }).expect(201);
    await desk.post('/api/staff/redemptions/issue').send({ userId: bId, productId: cookie, quantity: 2, note: '亞軍' }).expect(201);
    await desk.post(`/api/staff/redemptions/${first.body[0].id}/fulfill`).expect(200);

    const all = await desk.get('/api/staff/vouchers').expect(200);
    expect(all.body).toHaveLength(3);
    expect(all.body.every((r: { issued: boolean }) => r.issued)).toBe(true);
    expect(all.body[0]).toMatchObject({ productName: '餅乾', issuedByName: '櫃台', issueNote: '亞軍', userName: '小翔' });

    expect((await desk.get('/api/staff/vouchers').query({ status: 'fulfilled' }).expect(200)).body).toHaveLength(1);
    expect((await desk.get('/api/staff/vouchers').query({ status: 'pending' }).expect(200)).body).toHaveLength(2);
    expect((await desk.get('/api/staff/vouchers').query({ q: '阿光' }).expect(200)).body).toHaveLength(1);
    expect((await desk.get('/api/staff/vouchers').query({ q: '餅' }).expect(200)).body).toHaveLength(2);

    await db.insert(staffAccounts).values({ username: 'ref', displayName: '裁判', role: 'referee', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false });
    await (await staff('ref')).get('/api/staff/vouchers').expect(403);
  });

  it('擋下無效的發送：裁判、裝飾商品、沒選商品、自訂品項、沒有原因', async () => {
    const admin = await staff('admin');
    const desk = await staff('desk');
    const player = await member('拿獎選手');
    const userId = (await player.get('/api/members/me').expect(200)).body.id as number;
    const drink = await product(admin, { name: '飲料', voucherOnly: true });
    await db.insert(staffAccounts).values({ username: 'ref', displayName: '裁判', role: 'referee', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false });
    const ref = await staff('ref');
    await ref.post('/api/staff/redemptions/issue').send({ userId, productId: drink, quantity: 1, note: 'x' }).expect(403);
    await player.post('/api/staff/redemptions/issue').send({ userId, productId: drink, quantity: 1, note: 'x' }).expect(401);

    const frameId = `voucher-${crypto.randomUUID()}`;
    await db.insert(avatarFrames).values({ id: frameId, staticPath: 'voucher-test.png', name: '頭像框' });
    const deco = await product(admin, { name: '頭像框', avatarFrameId: frameId });
    await desk.post('/api/staff/redemptions/issue').send({ userId, productId: deco, quantity: 1, note: 'x' }).expect(400);
    await desk.post('/api/staff/redemptions/issue').send({ userId, quantity: 1, note: 'x' }).expect(400);
    await desk.post('/api/staff/redemptions/issue').send({ userId, name: '飲料', quantity: 1, note: 'x' }).expect(400);
    await desk.post('/api/staff/redemptions/issue').send({ userId, productId: drink, quantity: 1, note: ' ' }).expect(400);
    await desk.post('/api/staff/redemptions/issue').send({ userId, productId: drink, quantity: 21, note: 'x' }).expect(400);
    expect(await player.get('/api/members/vouchers').expect(200).then((r) => r.body)).toHaveLength(0);
  });
});
