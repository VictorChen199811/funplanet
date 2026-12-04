import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { hashPassword } from './auth/crypto.js';
import { db, pool } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { auditLogs, challengeAttempts, customTitles, notifications, oauthAccounts, products, redemptions, staffAccounts, userCustomTitles, users, userTitles } from './db/schema.js';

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
    sql`truncate user_titles, challenge_keepers, challenge_rewards, challenge_attempts, challenge_milestones, challenges, redemptions, products, point_ledger, user_custom_titles, custom_titles, audit_logs, notifications, sessions, oauth_accounts, users, staff_accounts restart identity cascade`,
  );
  await db.insert(staffAccounts).values([
    { username: 'admin', displayName: '站長', role: 'admin', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
    { username: 'desk', displayName: '櫃台', role: 'staff', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
    { username: 'ref', displayName: '裁判', role: 'referee', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
  ]);
});

async function staff(username: string) {
  const agent = request.agent(app);
  await agent.post('/api/staff/auth/login').send({ username, password: PASSWORD }).expect(200);
  return agent;
}

let memberSeq = 0;
async function person(name: string) {
  memberSeq += 1;
  const [u] = await db.insert(users).values({ displayName: name, memberNo: `C${memberSeq}`, profileCompletedAt: new Date() }).returning();
  return u!.id;
}

const balanceOf = async (id: number) => (await db.select({ b: users.pointBalance }).from(users).where(eq(users.id, id)))[0]!.b;

/** 館主阿傑：1 勝 20 點；3 勝稱號；5 勝 100 點＋實體兌換券 */
async function setup() {
  const admin = await staff('admin');
  await db.insert(customTitles).values({ id: 'rookie', name: '道館新星', staticPath: 'rookie.png' });
  const [prize] = await db.insert(products).values({ name: '限定陀螺', cost: 0, stock: 5, voucherOnly: true }).returning();
  const created = await admin.post('/api/staff/challenges').send({ role: 'gym', name: '阿傑', description: '常駐館主' }).expect(201);
  const id = created.body.id as number;
  await admin.post(`/api/staff/challenges/${id}/milestones`).send({ wins: 1, points: 20 }).expect(201);
  await admin.post(`/api/staff/challenges/${id}/milestones`).send({ wins: 3, decoration: { kind: 'customTitle', id: 'rookie' } }).expect(201);
  const last = await admin.post(`/api/staff/challenges/${id}/milestones`).send({ wins: 5, points: 100, productId: prize!.id }).expect(201);
  return { admin, id, prizeId: prize!.id, milestones: last.body.milestones as { id: number; wins: number }[] };
}

/** 用開發登入建立會員，回傳登入中的 agent 和會員 id */
async function member(name: string) {
  const agent = request.agent(app);
  await agent.post('/api/members/dev-login').send({ name }).expect(200);
  await agent.patch('/api/members/me').send({ displayName: name }).expect(200);
  const me = await agent.get('/api/members/me').expect(200);
  return { agent, id: me.body.id as number };
}

const titlesOf = async (userId: number) => (await db.select({ id: userTitles.titleId }).from(userTitles).where(eq(userTitles.userId, userId))).map((r) => r.id);

const record = (agent: request.Agent, id: number, userId: number, won: boolean) => agent.post(`/api/staff/challenges/${id}/attempts`).send({ userId, won });

describe('館主挑戰', () => {
  it('登記勝場達到門檻時自動發點數、裝飾與兌換券，敗場只記不發', async () => {
    const { id, prizeId } = await setup();
    const desk = await staff('desk');
    const kid = await person('阿光');

    const first = await record(desk, id, kid, true).expect(201);
    expect(first.body.attempt.rewards.map((r: { label: string }) => r.label)).toEqual(['20 點']);
    expect(first.body.progress).toMatchObject({ wins: 1, losses: 0, rank: 1 });
    expect(await balanceOf(kid)).toBe(20);

    await record(desk, id, kid, false).expect(201);
    await record(desk, id, kid, true).expect(201);
    const third = await record(desk, id, kid, true).expect(201);
    expect(third.body.attempt.rewards.map((r: { label: string }) => r.label)).toEqual(['稱號「道館新星」']);
    expect(await db.select().from(userCustomTitles).where(eq(userCustomTitles.userId, kid))).toHaveLength(1);

    await record(desk, id, kid, true).expect(201);
    const fifth = await record(desk, id, kid, true).expect(201);
    expect(fifth.body.attempt.rewards.map((r: { label: string }) => r.label)).toEqual(['100 點、兌換券「限定陀螺」']);
    expect(fifth.body.progress).toMatchObject({ wins: 5, losses: 1 });
    expect(await balanceOf(kid)).toBe(120);
    const vouchers = await db.select().from(redemptions).where(eq(redemptions.userId, kid));
    expect(vouchers).toMatchObject([{ productId: prizeId, cost: 0, status: 'pending' }]);
    expect((await db.select().from(products).where(eq(products.id, prizeId)))[0]!.stock).toBe(4);

    // 超過最後一個門檻後不再發
    const more = await record(desk, id, kid, true).expect(201);
    expect(more.body.attempt.rewards).toEqual([]);
    expect(await balanceOf(kid)).toBe(120);

    const notes = await db.select().from(notifications).where(eq(notifications.userId, kid));
    expect(notes).toHaveLength(3);

    const log = await request(app).get(`/api/dojo/challenges/${id}/ladder`).expect(200);
    expect(log.body.rows).toMatchObject([{ userId: kid, rank: 1, points: 6, tries: 7, reached: 5 }]);
  });

  it('刪除記錯的勝場：已發的獎勵不收回，之後再達到同一門檻也不重發', async () => {
    const { id } = await setup();
    const desk = await staff('desk');
    const kid = await person('阿光');
    const won = await record(desk, id, kid, true).expect(201);
    expect(await balanceOf(kid)).toBe(20);

    const after = await desk.delete(`/api/staff/challenge-attempts/${won.body.attempt.id}`).expect(200);
    expect(after.body).toMatchObject({ wins: 0, losses: 0, rank: null });
    expect(await balanceOf(kid)).toBe(20);
    const [audit] = await db.select().from(auditLogs).where(eq(auditLogs.action, 'challenge.attempt.delete'));
    expect(audit!.summary).toContain('不收回');

    const again = await record(desk, id, kid, true).expect(201);
    expect(again.body.attempt.rewards).toEqual([]);
    expect(await balanceOf(kid)).toBe(20);
  });

  it('新增比目前勝場低的里程碑：下一次登記勝場時補發', async () => {
    const { admin, id } = await setup();
    const desk = await staff('desk');
    const kid = await person('阿光');
    for (let i = 0; i < 2; i += 1) await record(desk, id, kid, true).expect(201);
    await admin.post(`/api/staff/challenges/${id}/milestones`).send({ wins: 2, points: 7 }).expect(201);
    const third = await record(desk, id, kid, true).expect(201);
    expect(third.body.attempt.rewards.map((r: { wins: number }) => r.wins)).toEqual([2, 3]);
    expect(await balanceOf(kid)).toBe(27);
  });

  it('同時送出兩筆勝場不會重複發獎', async () => {
    const { id } = await setup();
    const desk = await staff('desk');
    const kid = await person('阿光');
    const [a, b] = await Promise.all([record(desk, id, kid, true), record(desk, id, kid, true)]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(await balanceOf(kid)).toBe(20);
    const rewards = await db.execute(sql`select count(*)::int as n from challenge_rewards`);
    expect(rewards.rows[0]).toEqual({ n: 1 });
  });

  it('沒被指定為館主的裁判不能登記，工作人員不能改設定', async () => {
    const { id } = await setup();
    const kid = await person('阿光');
    const ref = await staff('ref');
    await record(ref, id, kid, true).expect(403);
    const desk = await staff('desk');
    await desk.post('/api/staff/challenges').send({ role: 'boss', name: '黑曜龍' }).expect(403);
    await desk.post(`/api/staff/challenges/${id}/milestones`).send({ wins: 9, points: 1 }).expect(403);
  });

  it('已經有人領過的里程碑不能改門檻和獎勵、不能刪除，只能停用', async () => {
    const { admin, id } = await setup();
    const desk = await staff('desk');
    const kid = await person('阿光');
    await record(desk, id, kid, true).expect(201);
    const list = await admin.get('/api/staff/challenges').expect(200);
    const first = list.body[0].milestones.find((m: { wins: number }) => m.wins === 1);
    expect(first.holders).toBe(1);
    await admin.patch(`/api/staff/challenges/${id}/milestones/${first.id}`).send({ points: 50 }).expect(400);
    await admin.delete(`/api/staff/challenges/${id}/milestones/${first.id}`).expect(400);
    const disabled = await admin.patch(`/api/staff/challenges/${id}/milestones/${first.id}`).send({ disabled: true }).expect(200);
    expect(disabled.body.milestones.find((m: { id: number }) => m.id === first.id).disabled).toBe(true);
    // 停用的里程碑不出現在選手端
    const cards = await request(app).get('/api/dojo/challenges').expect(200);
    expect(cards.body[0].milestones.map((m: { wins: number }) => m.wins)).toEqual([3, 5]);
  });

  it('里程碑至少要有一項獎勵，同一門檻不能重複', async () => {
    const { admin, id } = await setup();
    await admin.post(`/api/staff/challenges/${id}/milestones`).send({ wins: 8 }).expect(400);
    await admin.post(`/api/staff/challenges/${id}/milestones`).send({ wins: 3, points: 5 }).expect(409);
  });

  it('挑戰榜：勝場多的在前，同勝場挑戰次數少的在前，完全相同並列', async () => {
    const { id } = await setup();
    const desk = await staff('desk');
    const a = await person('甲');
    const b = await person('乙');
    const c = await person('丙');
    await record(desk, id, a, true).expect(201);
    await record(desk, id, a, false).expect(201);
    await record(desk, id, b, true).expect(201);
    await record(desk, id, c, true).expect(201);
    const res = await request(app).get(`/api/dojo/challenges/${id}/ladder`).expect(200);
    expect(res.body.rows.map((r: { userId: number; rank: number }) => [r.userId, r.rank])).toEqual([
      [b, 1],
      [c, 1],
      [a, 3],
    ]);
  });

  it('工作台查選手：預告下一勝會發什麼；選手簡介頁看得到成績', async () => {
    const { id } = await setup();
    const desk = await staff('desk');
    const kid = await person('阿光');
    const before = await desk.get(`/api/staff/challenges/${id}/players/${kid}`).expect(200);
    expect(before.body.nextWinRewards.map((r: { label: string }) => r.label)).toEqual(['20 點']);
    await record(desk, id, kid, true).expect(201);
    const after = await desk.get(`/api/staff/challenges/${id}/players/${kid}`).expect(200);
    expect(after.body.nextWinRewards).toEqual([]);
    expect(after.body.attempts).toHaveLength(1);

    const profile = await request(app).get(`/api/dojo/players/${kid}/challenges`).expect(200);
    expect(profile.body).toMatchObject([{ challengeId: id, role: 'gym', name: '阿傑', wins: 1, losses: 0, rank: 1, goal: 5 }]);
  });

  it('停用或還沒開始的挑戰不能登記', async () => {
    const { admin, id } = await setup();
    const desk = await staff('desk');
    const kid = await person('阿光');
    await admin.patch(`/api/staff/challenges/${id}`).send({ active: false }).expect(200);
    await record(desk, id, kid, true).expect(400);
    await admin.patch(`/api/staff/challenges/${id}`).send({ active: true, startsAt: new Date(Date.now() + 86400000).toISOString() }).expect(200);
    await record(desk, id, kid, true).expect(400);
    expect((await request(app).get('/api/dojo/challenges').expect(200)).body).toEqual([]);
  });

  it('館主帳號：被指定的裁判只看得到、只能登記自己負責的挑戰，不能改設定', async () => {
    const { admin, id } = await setup();
    const other = (await admin.post('/api/staff/challenges').send({ role: 'boss', name: '黑曜龍' }).expect(201)).body.id as number;
    const [refAccount] = await db.select().from(staffAccounts).where(eq(staffAccounts.username, 'ref'));
    const kid = await person('阿光');
    const ref = await staff('ref');
    expect((await ref.get('/api/staff/challenges').expect(200)).body).toEqual([]);
    await record(ref, id, kid, true).expect(403);

    const set = await admin.put(`/api/staff/challenges/${id}/keepers`).send({ staffIds: [refAccount!.id] }).expect(200);
    expect(set.body.keepers).toEqual([{ staffId: refAccount!.id, displayName: '裁判', role: 'referee' }]);
    expect((await ref.get('/api/staff/me').expect(200)).body.keeperChallengeIds).toEqual([id]);
    expect((await ref.get('/api/staff/challenges').expect(200)).body.map((c: { id: number }) => c.id)).toEqual([id]);

    const won = await record(ref, id, kid, true).expect(201);
    expect(won.body.attempt).toMatchObject({ staffId: refAccount!.id, staffName: '裁判' });
    expect(await balanceOf(kid)).toBe(20);
    await ref.get(`/api/staff/challenges/${id}/players/${kid}`).expect(200);
    await record(ref, other, kid, true).expect(403);
    await ref.get(`/api/staff/challenges/${other}/players/${kid}`).expect(403);
    await ref.patch(`/api/staff/challenges/${id}`).send({ name: '改名' }).expect(403);
    await ref.post(`/api/staff/challenges/${id}/milestones`).send({ wins: 9, points: 1 }).expect(403);
    await ref.put(`/api/staff/challenges/${id}/keepers`).send({ staffIds: [] }).expect(403);

    const [audit] = await db.select().from(auditLogs).where(eq(auditLogs.action, 'challenge.keepers.update'));
    expect(audit!.summary).toContain('裁判');

    // 拿掉之後就不能再登記
    await admin.put(`/api/staff/challenges/${id}/keepers`).send({ staffIds: [] }).expect(200);
    await record(ref, id, kid, true).expect(403);
  });

  it('館主只能刪除自己在時限內登記的紀錄', async () => {
    const { admin, id } = await setup();
    const [refAccount] = await db.select().from(staffAccounts).where(eq(staffAccounts.username, 'ref'));
    await admin.put(`/api/staff/challenges/${id}/keepers`).send({ staffIds: [refAccount!.id] }).expect(200);
    const ref = await staff('ref');
    const desk = await staff('desk');
    const kid = await person('阿光');

    const byDesk = await record(desk, id, kid, false).expect(201);
    await ref.delete(`/api/staff/challenge-attempts/${byDesk.body.attempt.id}`).expect(403);

    const mine = await record(ref, id, kid, false).expect(201);
    await ref.delete(`/api/staff/challenge-attempts/${mine.body.attempt.id}`).expect(200);

    const old = await record(ref, id, kid, false).expect(201);
    await db.update(challengeAttempts).set({ createdAt: new Date(Date.now() - 31 * 60 * 1000) }).where(eq(challengeAttempts.id, old.body.attempt.id));
    await ref.delete(`/api/staff/challenge-attempts/${old.body.attempt.id}`).expect(403);
    // 工作人員不受限制
    await desk.delete(`/api/staff/challenge-attempts/${old.body.attempt.id}`).expect(200);
  });

  it('不能登記自己的挑戰紀錄', async () => {
    const { admin, id } = await setup();
    const me = await person('館主本人');
    await db.insert(oauthAccounts).values({ provider: 'google', subject: 'google-keeper', userId: me });
    const [refAccount] = await db.update(staffAccounts).set({ googleSub: 'google-keeper' }).where(eq(staffAccounts.username, 'ref')).returning();
    await admin.put(`/api/staff/challenges/${id}/keepers`).send({ staffIds: [refAccount!.id] }).expect(200);
    const ref = await staff('ref');
    const res = await record(ref, id, me, true).expect(403);
    expect(res.body.error ?? res.body.message).toContain('自己');
    await record(ref, id, await person('阿光'), true).expect(201);
  });

  it('館主權限：只能登記被指定的挑戰、找選手，其他後台功能都進不去', async () => {
    const { admin, id } = await setup();
    const [keeper] = await db
      .insert(staffAccounts)
      .values({ username: 'gym', displayName: '阿傑本人', role: 'keeper', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false })
      .returning();
    const kid = await person('阿光');
    const gym = await staff('gym');

    // 還沒被指定：什麼都看不到
    expect((await gym.get('/api/staff/challenges').expect(200)).body).toEqual([]);
    await gym.get('/api/staff/players?q=阿光').expect(403);
    await record(gym, id, kid, true).expect(403);

    await admin.put(`/api/staff/challenges/${id}/keepers`).send({ staffIds: [keeper!.id] }).expect(200);
    const me = await gym.get('/api/staff/me').expect(200);
    expect(me.body).toMatchObject({ role: 'keeper', keeperChallengeIds: [id] });
    const found = await gym.get(`/api/staff/players?q=${encodeURIComponent('阿光')}`).expect(200);
    expect(found.body).toEqual([{ id: kid, memberNo: expect.any(String), displayName: '阿光', teamName: null }]);
    await gym.get('/api/staff/players').expect(400);
    await record(gym, id, kid, true).expect(201);
    await gym.get(`/api/staff/challenges/${id}/players/${kid}`).expect(200);

    // 裁判能做的事館主都不行
    for (const path of ['/api/staff/events', '/api/staff/referee', '/api/staff/members', '/api/staff/overview', '/api/staff/teams']) {
      expect((await gym.get(path)).status, path).toBe(403);
    }
    await gym.patch(`/api/staff/challenges/${id}`).send({ name: '改名' }).expect(403);
  });

  it('里程碑附帶成就稱號：達標時取得「館主」類稱號，可以到稱號頁配戴', async () => {
    const admin = await staff('admin');
    const created = await admin.post('/api/staff/challenges').send({ role: 'gym', name: '阿傑' }).expect(201);
    const id = created.body.id as number;
    const saved = await admin.post(`/api/staff/challenges/${id}/milestones`).send({ wins: 2, titleName: '  阿傑剋星 ' }).expect(201);
    const mile = saved.body.milestones[0];
    expect(mile.titleName).toBe('阿傑剋星');
    const titleId = `challenge-${mile.id}`;
    const desk = await staff('desk');
    const kid = await member('阿光');
    await record(desk, id, kid.id, true).expect(201);
    expect(await titlesOf(kid.id)).toEqual([]);
    const won = await record(desk, id, kid.id, true).expect(201);
    expect(won.body.attempt.rewards[0].label).toBe('成就稱號「阿傑剋星」');
    expect(await titlesOf(kid.id)).toEqual([titleId]);
    const [notice] = await db.select().from(notifications).where(eq(notifications.userId, kid.id));
    expect(notice!.body).toContain('成就稱號可以到「稱號」頁配戴');

    const board = await kid.agent.get('/api/dojo/titles').expect(200);
    const view = board.body.titles.find((t: { id: string }) => t.id === titleId);
    expect(view).toMatchObject({ name: '阿傑剋星', category: 'challenge', tier: 4, unlocked: true, holders: 1 });
    expect(view.description).toContain('館主・阿傑');
    const worn = await kid.agent.put('/api/members/me/title').send({ titleId }).expect(200);
    expect(worn.body.title).toMatchObject({ id: titleId, name: '阿傑剋星', category: 'challenge' });

    // 沒拿到的人看得到但還沒解鎖，也不能配戴
    const other = await member('小美');
    const locked = await other.agent.get('/api/dojo/titles').expect(200);
    expect(locked.body.titles.find((t: { id: string }) => t.id === titleId).unlocked).toBe(false);
    await other.agent.put('/api/members/me/title').send({ titleId }).expect(400);

    // 只給稱號也算一項獎勵；太長的名稱不收
    await admin.post(`/api/staff/challenges/${id}/milestones`).send({ wins: 4, titleName: '這個稱號名稱實在是太長太長了' }).expect(400);
  });

  it('已經有人領過的里程碑可以加上稱號並補發、可以改名，但不能拿掉', async () => {
    const { admin, id } = await setup();
    const desk = await staff('desk');
    const kid = await person('阿光');
    await record(desk, id, kid, true).expect(201);
    const list = await admin.get('/api/staff/challenges').expect(200);
    const first = list.body[0].milestones.find((m: { wins: number }) => m.wins === 1);

    const added = await admin.patch(`/api/staff/challenges/${id}/milestones/${first.id}`).send({ titleName: '初勝' }).expect(200);
    expect(added.body.milestones.find((m: { id: number }) => m.id === first.id)).toMatchObject({ titleName: '初勝', points: 20, holders: 1 });
    expect(await titlesOf(kid)).toEqual([`challenge-${first.id}`]);
    const notices = await db.select().from(notifications).where(eq(notifications.userId, kid));
    expect(notices.some((n) => n.body.includes('補發成就稱號「初勝」'))).toBe(true);

    await admin.patch(`/api/staff/challenges/${id}/milestones/${first.id}`).send({ titleName: '首勝紀念' }).expect(200);
    await admin.patch(`/api/staff/challenges/${id}/milestones/${first.id}`).send({ titleName: null }).expect(400);
    await admin.patch(`/api/staff/challenges/${id}/milestones/${first.id}`).send({ titleName: '首勝', points: 50 }).expect(400);

    // 停用里程碑後，沒拿到的人看不到；拿到的人仍可配戴
    await admin.patch(`/api/staff/challenges/${id}/milestones/${first.id}`).send({ disabled: true }).expect(200);
    const anon = await request(app).get('/api/dojo/titles').expect(200);
    expect(anon.body.titles.some((t: { id: string }) => t.id === `challenge-${first.id}`)).toBe(false);
    const { resolveTitles } = await import('./services/titles.js');
    expect((await resolveTitles([`challenge-${first.id}`])).get(`challenge-${first.id}`)?.name).toBe('首勝紀念');
  });

  it('報名費：可以設定金額或免費，選手端看得到；只改其他欄位不會清掉報名費', async () => {
    const admin = await staff('admin');
    const created = await admin.post('/api/staff/challenges').send({ role: 'boss', name: '黑曜龍', entryFee: 50 }).expect(201);
    const id = created.body.id as number;
    expect(created.body.entryFee).toBe(50);
    const free = await admin.post('/api/staff/challenges').send({ role: 'gym', name: '阿傑' }).expect(201);
    expect(free.body.entryFee).toBe(0);

    const cards = await request(app).get('/api/dojo/challenges').expect(200);
    expect(Object.fromEntries(cards.body.map((c: { name: string; entryFee: number }) => [c.name, c.entryFee]))).toEqual({ 黑曜龍: 50, 阿傑: 0 });

    const renamed = await admin.patch(`/api/staff/challenges/${id}`).send({ name: '黑曜龍王' }).expect(200);
    expect(renamed.body.entryFee).toBe(50);
    const cleared = await admin.patch(`/api/staff/challenges/${id}`).send({ entryFee: 0 }).expect(200);
    expect(cleared.body.entryFee).toBe(0);

    await admin.patch(`/api/staff/challenges/${id}`).send({ entryFee: -1 }).expect(400);
    await admin.patch(`/api/staff/challenges/${id}`).send({ entryFee: 12.5 }).expect(400);
  });

  it('顯示順序：新增的排最後，後台調整後選手端照順序；要送全部挑戰', async () => {
    const admin = await staff('admin');
    const ids: number[] = [];
    for (const name of ['甲', '乙', '丙']) ids.push((await admin.post('/api/staff/challenges').send({ role: 'gym', name }).expect(201)).body.id);
    const names = async () => (await request(app).get('/api/dojo/challenges').expect(200)).body.map((c: { name: string }) => c.name);
    expect(await names()).toEqual(['甲', '乙', '丙']);

    const reordered = await admin.put('/api/staff/challenges/order').send({ ids: [ids[2], ids[0], ids[1]] }).expect(200);
    expect(reordered.body.map((c: { name: string }) => c.name)).toEqual(['丙', '甲', '乙']);
    expect(await names()).toEqual(['丙', '甲', '乙']);

    await admin.post('/api/staff/challenges').send({ role: 'boss', name: '丁' }).expect(201);
    expect(await names()).toEqual(['丙', '甲', '乙', '丁']);

    // 少送、重複或不存在的 id 都不接受
    await admin.put('/api/staff/challenges/order').send({ ids: [ids[0], ids[1], ids[2]] }).expect(400);
    await admin.put('/api/staff/challenges/order').send({ ids: [ids[0], ids[0], ids[1], ids[2]] }).expect(400);
    const desk = await staff('desk');
    await desk.put('/api/staff/challenges/order').send({ ids }).expect(403);
  });
});
