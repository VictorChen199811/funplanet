import type { Member } from '@funplanet/shared';
import { and, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { hashPassword } from './auth/crypto.js';
import { db, pool } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { auditLogs, sessions, staffAccounts, users } from './db/schema.js';
import { membersRouter } from './routes/members.js';

const app = createApp();
const PASSWORD = 'password123';
let targetId: number;
let ownId: number;

beforeAll(async () => {
  await runMigrations(db);
});
afterAll(async () => {
  await pool.end();
});
beforeEach(async () => {
  await db.execute(sql`truncate audit_logs, sessions, staff_accounts, oauth_accounts, users restart identity cascade`);
  const passwordHash = await hashPassword(PASSWORD);
  await db.insert(staffAccounts).values([
    { username: 'admin', displayName: '站長', role: 'admin', passwordHash, mustChangePassword: false },
    { username: 'boss2', displayName: '管理員二', role: 'admin', passwordHash, mustChangePassword: false },
    { username: 'desk', displayName: '櫃台', role: 'staff', passwordHash, mustChangePassword: false },
  ]);
  targetId = ((await request(app).post('/api/members/dev-login').send({ name: '小明' }).expect(200)).body as Member).id;
});

async function staff(username: string) {
  const agent = request.agent(app);
  await agent.post('/api/staff/auth/login').send({ username, password: PASSWORD }).expect(200);
  return agent;
}
async function viewing() {
  const agent = await staff('admin');
  ownId = ((await agent.post('/api/members/dev-login').send({ name: '站長本人' }).expect(200)).body as Member).id;
  await agent.post(`/api/staff/members/${targetId}/view-as`).expect(201);
  return agent;
}

describe('以會員角度檢視前台', () => {
  it('只有站長帳號能用，其他管理員與工作人員不行', async () => {
    for (const name of ['boss2', 'desk']) await (await staff(name)).post(`/api/staff/members/${targetId}/view-as`).expect(403);
    await request(app).post(`/api/staff/members/${targetId}/view-as`).expect(401);
    await (await staff('admin')).post('/api/staff/members/9999/view-as').expect(404);
  });

  it('看到的是會員的畫面，結束後回到自己的會員登入，並留下稽核', async () => {
    const agent = await viewing();
    const me = (await agent.get('/api/members/me').expect(200)).body as Member;
    expect(me.id).toBe(targetId);
    expect(me.viewAs?.staffName).toBe('站長');
    await agent.get('/api/members/vouchers').expect(200);
    await agent.post('/api/staff/view-as/end').expect(200);
    const back = (await agent.get('/api/members/me').expect(200)).body as Member;
    expect(back.id).toBe(ownId);
    expect(back.viewAs).toBeUndefined();
    expect((await db.select().from(auditLogs)).map((r) => [r.action, r.entityId])).toEqual([
      ['member.view-as.start', String(targetId)],
      ['member.view-as.end', String(targetId)],
    ]);
  });

  it('會員端所有寫入路由都被擋下，會員資料不變', async () => {
    const agent = await viewing();
    const before = await db.select().from(users).orderBy(users.id);
    const layers = (membersRouter as unknown as { stack: { route?: { path: string; methods: Record<string, boolean> } }[] }).stack;
    let checked = 0;
    for (const { route } of layers) {
      if (!route) continue;
      for (const method of Object.keys(route.methods)) {
        if (method === 'get') continue;
        const path = `/api/members${route.path.replace(/:\w+/g, '1')}`;
        const res = await agent[method as 'post' | 'put' | 'patch' | 'delete'](path).send({ displayName: '被改了', name: 'x' });
        expect([path, res.status]).toEqual([path, 403]);
        expect(res.body.error).toContain('唯讀檢視');
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(20);
    expect(await db.select().from(users).orderBy(users.id)).toEqual(before);
    expect(((await agent.get('/api/members/me').expect(200)).body as Member).id).toBe(targetId);
  });

  it('不提供報到碼，也不能開始 Google 登入（大小寫與結尾斜線都一樣）', async () => {
    const agent = await viewing();
    for (const p of ['/me/qr', '/ME/QR/', `/me/household/${targetId}/qr`, '/redemptions/1/qr']) {
      const res = await agent.get(`/api/members${p}`).expect(200);
      expect((res.body as Buffer).toString()).toContain('不顯示 QR 碼');
    }
    for (const p of ['/google', '/Google/', '/google/callback']) await agent.get(`/api/members${p}`).expect(403);
  });

  it('檢視 cookie 離開站長的後台登入就無效', async () => {
    const agent = await staff('admin');
    const res = await agent.post(`/api/staff/members/${targetId}/view-as`).expect(201);
    const cookie = (res.headers['set-cookie'] as unknown as string[])[0]!;
    expect(cookie).toMatch(/HttpOnly/);
    await request(app).get('/api/members/me').set('cookie', cookie.split(';')[0]!).expect(401);
    const other = await staff('boss2');
    await other.get('/api/members/me').set('cookie', cookie.split(';')[0]!).expect(401);
  });

  it('到期後第一次寫入會被擋下，不會改到站長自己的會員帳號', async () => {
    const agent = await viewing();
    await db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(sessions.kind, 'view'));
    await agent.patch('/api/members/me').send({ displayName: '誤改' }).expect(403);
    expect((await db.select().from(users).where(eq(users.id, ownId)))[0]!.displayName).toBe('站長本人');
    expect(((await agent.get('/api/members/me').expect(200)).body as Member).id).toBe(ownId);
  });

  it('登出後台就結束檢視', async () => {
    const agent = await viewing();
    await agent.post('/api/staff/auth/logout').expect(200);
    expect(await db.select().from(sessions).where(eq(sessions.kind, 'view'))).toEqual([]);
    expect(((await agent.get('/api/members/me').expect(200)).body as Member).id).toBe(ownId);
  });

  it('其他管理員不能藉由改動帳號取得站長權限', async () => {
    const boss = await staff('boss2');
    const [owner] = await db.select().from(staffAccounts).where(and(eq(staffAccounts.username, 'admin')));
    const id = owner!.id;
    await boss.post(`/api/staff/accounts/${id}/reset-password`).expect(403);
    await boss.patch(`/api/staff/accounts/${id}`).send({ username: 'renamed' }).expect(403);
    await boss.patch(`/api/staff/accounts/${id}`).send({ role: 'staff' }).expect(403);
    await boss.patch(`/api/staff/accounts/${id}`).send({ active: false }).expect(403);
    await boss.delete(`/api/staff/accounts/${id}`).expect(403);
    await boss.post('/api/staff/accounts').send({ username: 'admin', displayName: 'x', role: 'admin' }).expect(400);
    const self = await staff('admin');
    await self.patch(`/api/staff/accounts/${id}`).send({ username: 'renamed' }).expect(403);
    await self.patch(`/api/staff/accounts/${id}`).send({ displayName: '新站長' }).expect(200);
    expect((await db.select().from(staffAccounts).where(eq(staffAccounts.id, id)))[0]!.passwordHash).toBe(owner!.passwordHash);
  });
});
