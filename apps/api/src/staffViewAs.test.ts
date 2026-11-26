import type { StaffMe } from '@funplanet/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { hashPassword } from './auth/crypto.js';
import { db, pool } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { auditLogs, sessions, staffAccounts } from './db/schema.js';
import { staffRouter } from './routes/staff.js';

const app = createApp();
const PASSWORD = 'password123';
let deskId: number;
let ownerId: number;

beforeAll(async () => {
  await runMigrations(db);
});
afterAll(async () => {
  await pool.end();
});
beforeEach(async () => {
  await db.execute(sql`truncate audit_logs, sessions, staff_accounts, oauth_accounts, users restart identity cascade`);
  const passwordHash = await hashPassword(PASSWORD);
  const rows = await db
    .insert(staffAccounts)
    .values([
      { username: 'admin', displayName: '站長', role: 'admin', passwordHash, mustChangePassword: false },
      { username: 'boss2', displayName: '管理員二', role: 'admin', passwordHash, mustChangePassword: false },
      { username: 'desk', displayName: '櫃台', role: 'staff', passwordHash, mustChangePassword: false },
      { username: 'fresh', displayName: '新人', role: 'referee', passwordHash, mustChangePassword: true },
    ])
    .returning();
  ownerId = rows[0]!.id;
  deskId = rows[2]!.id;
});

async function staff(username: string) {
  const agent = request.agent(app);
  await agent.post('/api/staff/auth/login').send({ username, password: PASSWORD }).expect(200);
  return agent;
}
async function viewing(id = deskId) {
  const agent = await staff('admin');
  await agent.post(`/api/staff/accounts/${id}/view-as`).expect(201);
  return agent;
}

describe('以其他工作人員身分檢視後台', () => {
  it('只有站長帳號能用，而且只能檢視啟用中、已設定密碼的其他帳號', async () => {
    for (const name of ['boss2', 'desk']) await (await staff(name)).post(`/api/staff/accounts/${deskId}/view-as`).expect(403);
    await request(app).post(`/api/staff/accounts/${deskId}/view-as`).expect(401);
    const owner = await staff('admin');
    await owner.post('/api/staff/accounts/9999/view-as').expect(404);
    await owner.post(`/api/staff/accounts/${ownerId}/view-as`).expect(400);
    const [fresh] = await db.select().from(staffAccounts).where(eq(staffAccounts.username, 'fresh'));
    await owner.post(`/api/staff/accounts/${fresh!.id}/view-as`).expect(400);
    await db.update(staffAccounts).set({ active: false }).where(eq(staffAccounts.id, deskId));
    await owner.post(`/api/staff/accounts/${deskId}/view-as`).expect(400);
  });

  it('看到的是對方的權限，結束後回到站長本人，並留下稽核', async () => {
    const agent = await viewing();
    const me = (await agent.get('/api/staff/me').expect(200)).body as StaffMe;
    expect(me).toMatchObject({ id: deskId, username: 'desk', role: 'staff', viewAs: { ownerName: '站長' } });
    // 管理員才能用的頁面看不到
    await agent.get('/api/staff/accounts').expect(403);
    await agent.post('/api/staff/staff-view/end').expect(200);
    const back = (await agent.get('/api/staff/me').expect(200)).body as StaffMe;
    expect(back.id).toBe(ownerId);
    expect(back.viewAs).toBeUndefined();
    await agent.get('/api/staff/accounts').expect(200);
    expect((await db.select().from(auditLogs)).map((r) => [r.action, r.entityId, r.staffId])).toEqual([
      ['staff.view-as.start', String(deskId), ownerId],
      ['staff.view-as.end', String(deskId), ownerId],
    ]);
  });

  it('後台所有寫入路由都被擋下，帳號資料不變', async () => {
    const agent = await viewing();
    const before = await db.select().from(staffAccounts).orderBy(staffAccounts.id);
    const layers = (staffRouter as unknown as { stack: { route?: { path: string; methods: Record<string, boolean> } }[] }).stack;
    let checked = 0;
    for (const { route } of layers) {
      if (!route) continue;
      if (['/staff-view/end', '/auth/logout', '/auth/login'].includes(route.path)) continue;
      for (const method of Object.keys(route.methods)) {
        if (method === 'get' || method === 'head') continue;
        const path = `/api/staff${route.path.replace(/:\w+/g, '1')}`;
        const res = await agent[method as 'post' | 'put' | 'patch' | 'delete'](path).send({ currentPassword: PASSWORD, newPassword: 'changed123', displayName: '被改了' });
        expect([path, res.status]).toEqual([path, 403]);
        expect(res.body.error).toContain('唯讀檢視');
        checked += 1;
      }
    }
    // 其他後台路由（獎勵、外觀等）也一樣
    for (const path of ['/api/staff/avatar-frames', '/api/staff/custom-titles', '/api/staff/ranking-bars']) {
      expect((await agent.post(path)).status).toBe(403);
    }
    expect(checked).toBeGreaterThan(20);
    expect(await db.select().from(staffAccounts).orderBy(staffAccounts.id)).toEqual(before);
    expect(((await agent.get('/api/staff/me').expect(200)).body as StaffMe).id).toBe(deskId);
  });

  it('檢視 cookie 離開站長的後台登入就無效', async () => {
    const agent = await staff('admin');
    const res = await agent.post(`/api/staff/accounts/${deskId}/view-as`).expect(201);
    const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('fp_staff_view='))!;
    expect(cookie).toMatch(/HttpOnly/);
    await request(app).get('/api/staff/me').set('cookie', cookie.split(';')[0]!).expect(401);
    const other = await staff('boss2');
    const me = (await other.get('/api/staff/me').set('cookie', cookie.split(';')[0]!).expect(200)).body as StaffMe;
    expect(me.username).toBe('boss2');
  });

  it('到期或對方被停用後，第一次寫入會被擋下，不會以站長本人身分送出', async () => {
    const agent = await viewing();
    await db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(sessions.kind, 'staff_view'));
    await agent.patch(`/api/staff/accounts/${deskId}`).send({ displayName: '誤改' }).expect(403);
    expect((await db.select().from(staffAccounts).where(eq(staffAccounts.id, deskId)))[0]!.displayName).toBe('櫃台');
    expect(((await agent.get('/api/staff/me').expect(200)).body as StaffMe).id).toBe(ownerId);

    const again = await viewing();
    await db.update(staffAccounts).set({ active: false }).where(eq(staffAccounts.id, deskId));
    expect(((await again.get('/api/staff/me').expect(200)).body as StaffMe).id).toBe(ownerId);
  });

  it('登出後台就結束檢視', async () => {
    const agent = await viewing();
    await agent.post('/api/staff/auth/logout').expect(200);
    expect(await db.select().from(sessions).where(eq(sessions.kind, 'staff_view'))).toEqual([]);
    await agent.get('/api/staff/me').expect(401);
  });
});
