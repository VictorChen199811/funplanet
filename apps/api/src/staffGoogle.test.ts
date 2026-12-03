import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import { hashPassword } from './auth/crypto.js';
import { db, pool } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { staffAccounts } from './db/schema.js';
import { env } from './env.js';
import { findOrCreateMember } from './services/members.js';

const app = createApp();
const PASSWORD = 'password123';
let deskId: number;
let ownerId: number;
/** 假的 Google 回應：換到的 token 就是 sub */
let googleUser = { sub: 'g-desk', email: 'desk@example.com' };

beforeAll(async () => {
  await runMigrations(db);
  env.googleClientId = 'client';
  env.googleClientSecret = 'secret';
});
afterAll(async () => {
  env.googleClientId = '';
  env.googleClientSecret = '';
  await pool.end();
});
beforeEach(async () => {
  await db.execute(sql`truncate audit_logs, sessions, staff_accounts, oauth_accounts, users restart identity cascade`);
  const passwordHash = await hashPassword(PASSWORD);
  const rows = await db
    .insert(staffAccounts)
    .values([
      { username: 'admin', displayName: '站長', role: 'admin', passwordHash, mustChangePassword: false },
      { username: 'desk', displayName: '櫃台', role: 'staff', passwordHash, mustChangePassword: false },
    ])
    .returning();
  ownerId = rows[0]!.id;
  deskId = rows[1]!.id;
  const realFetch = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.startsWith('https://oauth2.googleapis.com/token')) return Response.json({ access_token: 'token' });
    if (url.startsWith('https://openidconnect.googleapis.com/')) return Response.json({ ...googleUser, name: 'Google' });
    return realFetch(input, init);
  });
});
afterEach(() => vi.restoreAllMocks());

async function staff(username: string) {
  const agent = request.agent(app);
  await agent.post('/api/staff/auth/login').send({ username, password: PASSWORD }).expect(200);
  return agent;
}

/** 走一次 Google 流程，回傳最後導向的網址 */
async function google(agent: ReturnType<typeof request.agent>, mode?: 'link') {
  const start = await agent.get(`/api/staff/auth/google${mode ? '?mode=link' : ''}`).expect(302);
  if (!start.headers.location!.startsWith('https://accounts.google.com/')) return start.headers.location;
  const auth = new URL(start.headers.location!);
  expect(auth.searchParams.get('redirect_uri')).toBe(`${env.publicUrl}/api/staff/auth/google/callback`);
  const done = await agent.get(`/api/staff/auth/google/callback?code=abc&state=${auth.searchParams.get('state')}`).expect(302);
  return done.headers.location;
}

describe('後台綁定 Google 登入', () => {
  it('沒綁定的 Google 帳號不能登入；綁定後可以直接登入', async () => {
    const guest = request.agent(app);
    expect(await google(guest)).toBe('/admin?google=unlinked');
    await guest.get('/api/staff/me').expect(401);

    const desk = await staff('desk');
    expect(await google(desk, 'link')).toBe('/admin/me?google=linked');
    expect((await desk.get('/api/staff/me').expect(200)).body.googleEmail).toBe('desk@example.com');

    const fresh = request.agent(app);
    expect(await google(fresh)).toBe('/admin');
    expect((await fresh.get('/api/staff/me').expect(200)).body.username).toBe('desk');
  });

  it('沒有登入不能綁定；state 對不上就失敗', async () => {
    expect(await google(request.agent(app), 'link')).toBe('/admin/me?google=failed');
    const desk = await staff('desk');
    await desk.get('/api/staff/auth/google?mode=link').expect(302);
    expect((await desk.get('/api/staff/auth/google/callback?code=abc&state=wrong').expect(302)).headers.location).toBe('/admin/me?google=failed');
    const [row] = await db.select().from(staffAccounts).where(eq(staffAccounts.id, deskId));
    expect(row!.googleSub).toBeNull();
  });

  it('同一個 Google 帳號只能綁一個工作人員帳號', async () => {
    expect(await google(await staff('desk'), 'link')).toBe('/admin/me?google=linked');
    expect(await google(await staff('admin'), 'link')).toBe('/admin/me?google=taken');
  });

  it('停用、密碼被重設或已刪除的帳號不能用 Google 登入', async () => {
    const owner = await staff('admin');
    await google(await staff('desk'), 'link');
    await owner.post(`/api/staff/accounts/${deskId}/reset-password`).expect(200);
    expect(await google(request.agent(app))).toBe('/admin?google=password');
    await db.update(staffAccounts).set({ mustChangePassword: false, active: false }).where(eq(staffAccounts.id, deskId));
    expect(await google(request.agent(app))).toBe('/admin?google=unlinked');
    await owner.delete(`/api/staff/accounts/${deskId}`).expect(204);
    // 刪除後 Google 帳號釋出，可以綁到其他帳號
    expect(await google(owner, 'link')).toBe('/admin/me?google=linked');
  });

  it('本人或管理員可以解除綁定；站長的綁定只有本人能解除', async () => {
    const desk = await staff('desk');
    await google(desk, 'link');
    expect((await desk.post('/api/staff/auth/google/unlink').expect(200)).body.googleEmail).toBeNull();
    expect(await google(request.agent(app))).toBe('/admin?google=unlinked');

    await google(desk, 'link');
    const owner = await staff('admin');
    expect((await owner.post(`/api/staff/accounts/${deskId}/unlink-google`).expect(200)).body.googleEmail).toBeNull();

    googleUser = { sub: 'g-owner', email: 'owner@example.com' };
    await google(owner, 'link');
    await db.update(staffAccounts).set({ role: 'admin' }).where(eq(staffAccounts.id, deskId));
    await (await staff('desk')).post(`/api/staff/accounts/${ownerId}/unlink-google`).expect(403);
    googleUser = { sub: 'g-desk', email: 'desk@example.com' };
  });
});

describe('把會員設為工作人員', () => {
  async function googleMember() {
    return findOrCreateMember({ provider: 'google', subject: 'g-member', name: '小明', email: 'ming@example.com', picture: null });
  }

  it('管理員把會員設為工作人員後，對方用同一個 Google 直接登入後台，不用密碼', async () => {
    const member = await googleMember();
    const owner = await staff('admin');
    const created = await owner
      .post(`/api/staff/members/${member.id}/staff-account`)
      .send({ username: 'ming', displayName: '小明', role: 'referee' })
      .expect(201);
    expect(created.body).toMatchObject({ username: 'ming', role: 'referee', googleEmail: 'ming@example.com', hasPassword: false, mustChangePassword: false });

    const list = await owner.get('/api/staff/members').expect(200);
    expect(list.body.items.find((m: { id: number }) => m.id === member.id).staffUsername).toBe('ming');

    googleUser = { sub: 'g-member', email: 'ming@example.com' };
    const ming = request.agent(app);
    expect(await google(ming)).toBe('/admin');
    expect((await ming.get('/api/staff/me').expect(200)).body).toMatchObject({ username: 'ming', hasPassword: false });
    // 沒有密碼：不能改密碼，也不能解除唯一的登入方式
    await ming.post('/api/staff/auth/password').send({ currentPassword: 'x', newPassword: 'whatever123' }).expect(400);
    await ming.post('/api/staff/auth/google/unlink').expect(400);
    await owner.post(`/api/staff/accounts/${created.body.id}/unlink-google`).expect(400);

    // 管理員重設密碼後就有密碼，可以用密碼登入
    const reset = await owner.post(`/api/staff/accounts/${created.body.id}/reset-password`).expect(200);
    expect(reset.body.account.hasPassword).toBe(true);
    await request(app).post('/api/staff/auth/login').send({ username: 'ming', password: reset.body.initialPassword }).expect(200);
    googleUser = { sub: 'g-desk', email: 'desk@example.com' };
  });

  it('只有管理員能用；沒用 Google 登入過或已經是工作人員的會員不行', async () => {
    const member = await googleMember();
    const body = { username: 'ming', displayName: '小明', role: 'staff' };
    await (await staff('desk')).post(`/api/staff/members/${member.id}/staff-account`).send(body).expect(403);
    const owner = await staff('admin');
    await owner.post('/api/staff/members/9999/staff-account').send(body).expect(404);
    const dev = await findOrCreateMember({ provider: 'dev', subject: '阿華', name: '阿華', email: null, picture: null });
    await owner.post(`/api/staff/members/${dev.id}/staff-account`).send({ ...body, username: 'hua' }).expect(400);
    await owner.post(`/api/staff/members/${member.id}/staff-account`).send({ ...body, username: 'desk' }).expect(409);
    await owner.post(`/api/staff/members/${member.id}/staff-account`).send(body).expect(201);
    await owner.post(`/api/staff/members/${member.id}/staff-account`).send({ ...body, username: 'ming2' }).expect(409);
    // 一般密碼登入不能用沒有設定的密碼登入
    const [row] = await db.select().from(staffAccounts).where(eq(staffAccounts.username, 'ming'));
    expect(row!.passwordSet).toBe(false);
  });
});
