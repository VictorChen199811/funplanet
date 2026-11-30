import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import { hashPassword } from './auth/crypto.js';
import { db, pool } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { boardPointAdjustments, customTitles, entries, events, ichibanDraws, notifications, pointLedger, seasons, staffAccounts, userCustomTitles, users, venues } from './db/schema.js';

const app = createApp();
const PASSWORD = 'test-password-123';
let seasonId: number;

beforeAll(async () => {
  await runMigrations(db);
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await db.execute(
    sql`truncate benefit_grants, point_ledger, user_custom_titles, custom_titles, ichiban_draws, board_point_adjustments, audit_logs, notifications, entries, events, sessions, oauth_accounts, users, seasons, staff_accounts, venues restart identity cascade`,
  );
  await db.insert(venues).values({ id: 'taipei', name: '台北' });
  await db.insert(staffAccounts).values([
    { username: 'admin', displayName: '站長', role: 'admin', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
    { username: 'desk', displayName: '櫃台', role: 'staff', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
  ]);
  seasonId = (await db.insert(seasons).values({ name: '2026', startsAt: new Date('2026-01-01T00:00:00+08:00'), endsAt: new Date('2027-01-01T00:00:00+08:00') }).returning())[0]!.id;
});

afterEach(() => {
  vi.useRealTimers();
});

async function staff(username: string) {
  const agent = request.agent(app);
  await agent.post('/api/staff/auth/login').send({ username, password: PASSWORD }).expect(200);
  return agent;
}

let memberSeq = 0;
async function person(name: string, complete = true) {
  memberSeq += 1;
  const [u] = await db
    .insert(users)
    .values({ displayName: name, memberNo: `T${memberSeq}`, profileCompletedAt: complete ? new Date() : null })
    .returning();
  return u!.id;
}

async function played(userId: number, at: string, checkedIn = true) {
  const [e] = await db.insert(events).values({ name: `賽事 ${at}`, venueId: 'taipei', startsAt: new Date(at) }).returning();
  await db.insert(entries).values({ eventId: e!.id, userId, status: 'confirmed', checkedInAt: checkedIn ? new Date(at) : null });
}

async function drew(userId: number, at: string) {
  await db.insert(ichibanDraws).values({ seasonId, userId, draws: 1, amount: 100, createdByStaffId: 1, createdAt: new Date(at) });
}

async function clawed(userId: number, at: string, delta = 1) {
  await db.insert(boardPointAdjustments).values({ seasonId, board: 'claw', userId, delta, reason: '夾到', createdByStaffId: 1, createdAt: new Date(at) });
}

const balanceOf = async (id: number) => (await db.select({ b: users.pointBalance }).from(users).where(eq(users.id, id)))[0]!.b;
const names = (body: { recipients: { displayName: string }[] }) => body.recipients.map((r) => r.displayName).sort();

describe('福利', () => {
  it('全部會員發給所有填完資料的人，不看活動', async () => {
    const admin = await staff('admin');
    const a = await person('阿光');
    await person('小明');
    await person('只登入', false);
    const preview = await admin.post('/api/staff/benefits/preview').send({ filter: { range: 'all', activities: ['event'] } }).expect(200);
    expect(names(preview.body)).toEqual(['小明', '阿光']);
    expect(preview.body).toMatchObject({ from: null, to: null });

    const res = await admin.post('/api/staff/benefits').send({ filter: { range: 'all' }, points: 20, reason: '週年慶' }).expect(201);
    expect(res.body).toMatchObject({ points: 20, recipients: 2, reason: '週年慶' });
    expect(await balanceOf(a)).toBe(20);
    const [entry] = await db.select().from(pointLedger).where(eq(pointLedger.userId, a));
    expect(entry).toMatchObject({ source: 'benefit', delta: 20, reason: '週年慶', refKey: `benefit:${res.body.id}:user:${a}` });
    const [notice] = await db.select().from(notifications).where(eq(notifications.userId, a));
    expect(notice).toMatchObject({ title: '獲得福利', body: '週年慶，送你 20 點，可以到點數商城兌換商品。' });
    const audit = await db.execute<{ summary: string }>(sql`select summary from audit_logs where action = 'benefit.grant'`);
    expect(audit.rows[0]!.summary).toBe('發放福利給全部會員，共 2 人：每人 20 點。原因：週年慶');

    const history = await admin.get('/api/staff/benefits').expect(200);
    expect(history.body).toEqual([expect.objectContaining({ id: res.body.id, recipients: 2, decoration: null, staffName: '站長', filter: { range: 'all', date: null, activities: [] } })]);
  });

  it('依期間與勾選的活動找有參與的人：比賽要報到、夾娃娃扣分不算、同一人只發一次', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-30T12:00:00+08:00'));
    const admin = await staff('admin');
    const fighter = await person('有報到');
    const noShow = await person('沒報到');
    const lucky = await person('抽一番賞');
    const claw = await person('夾娃娃');
    const minus = await person('只被扣分');
    const old = await person('上個月');
    const all = await person('全部都玩');
    await played(fighter, '2026-11-29T19:30:00+08:00');
    await played(noShow, '2026-11-29T19:30:00+08:00', false);
    await drew(lucky, '2026-11-30T10:00:00+08:00');
    await clawed(claw, '2026-11-24T15:00:00+08:00');
    await clawed(minus, '2026-11-29T15:00:00+08:00', -2);
    await played(old, '2026-11-05T19:30:00+08:00');
    await played(await person('太久以前'), '2026-10-20T19:30:00+08:00');
    await played(all, '2026-11-30T10:00:00+08:00');
    await drew(all, '2026-11-30T10:00:00+08:00');
    await clawed(all, '2026-11-30T10:00:00+08:00');

    const preview = (filter: object) => admin.post('/api/staff/benefits/preview').send({ filter }).expect(200).then((r) => r.body);
    const everything = ['event', 'ichiban', 'claw'];
    expect(names(await preview({ range: 'last_7_days', activities: everything }))).toEqual(['全部都玩', '夾娃娃', '抽一番賞', '有報到']);
    expect(names(await preview({ range: 'this_week', activities: everything }))).toEqual(['全部都玩', '抽一番賞']);
    expect(names(await preview({ range: 'last_month', activities: ['event'] }))).toEqual(['上個月', '全部都玩', '有報到']);
    const day = await preview({ range: 'day', date: '2026-11-29', activities: everything });
    expect(names(day)).toEqual(['有報到']);
    expect(day).toMatchObject({ from: '2026-11-28T16:00:00.000Z', to: '2026-11-29T16:00:00.000Z' });

    const res = await admin.post('/api/staff/benefits').send({ filter: { range: 'last_7_days', activities: everything }, points: 5, reason: '感謝參與' }).expect(201);
    expect(res.body.recipients).toBe(4);
    expect(await balanceOf(all)).toBe(5);
    expect(await balanceOf(noShow)).toBe(0);
    expect(await balanceOf(minus)).toBe(0);
    const audit = await db.execute<{ summary: string }>(sql`select summary from audit_logs where action = 'benefit.grant'`);
    expect(audit.rows[0]!.summary).toBe('發放福利給過去七天有參與比賽、一番賞、夾娃娃機的人，共 4 人：每人 5 點。原因：感謝參與');
  });

  it('擋下沒勾活動、日期錯誤、沒人符合、沒有原因；只有管理員可以使用', async () => {
    const admin = await staff('admin');
    await person('阿光');
    expect((await admin.post('/api/staff/benefits/preview').send({ filter: { range: 'this_week', activities: [] } })).body.error).toBe('請至少勾選一種活動');
    expect((await admin.post('/api/staff/benefits/preview').send({ filter: { range: 'day', date: '2026-02-30', activities: ['event'] } })).body.error).toBe('請選擇正確的日期');
    const none = await admin.post('/api/staff/benefits').send({ filter: { range: 'this_week', activities: ['claw'] }, points: 5, reason: '沒人' });
    expect(none.status).toBe(400);
    expect(none.body.error).toBe('沒有符合條件的會員');
    expect((await admin.post('/api/staff/benefits').send({ filter: { range: 'all' }, points: 5, reason: ' ' })).status).toBe(400);
    const nothing = await admin.post('/api/staff/benefits').send({ filter: { range: 'all' }, points: 0, reason: 'x' });
    expect(nothing.body.error).toBe('請填寫點數或選擇裝飾');

    const desk = await staff('desk');
    expect((await desk.post('/api/staff/benefits/preview').send({ filter: { range: 'all' } })).status).toBe(403);
    expect((await desk.post('/api/staff/benefits').send({ filter: { range: 'all' }, points: 5, reason: 'x' })).status).toBe(403);
    expect((await desk.get('/api/staff/benefits')).status).toBe(403);
    expect(await db.select().from(pointLedger)).toHaveLength(0);
  });

  it('可以只發裝飾：已經有的人不重複發，預覽會標出來，通知帶去稱號頁', async () => {
    const admin = await staff('admin');
    const [title] = await db.insert(customTitles).values({ id: 'anniv', name: '週年紀念', staticPath: 'anniv.png' }).returning();
    const a = await person('阿光');
    const b = await person('小明');
    await db.insert(userCustomTitles).values({ userId: b, titleId: title!.id });
    const decoration = { kind: 'customTitle', id: 'anniv' };

    const preview = await admin.post('/api/staff/benefits/preview').send({ filter: { range: 'all' }, decoration }).expect(200);
    expect(preview.body.recipients.map((r: { displayName: string; ownsDecoration: boolean }) => [r.displayName, r.ownsDecoration])).toEqual([
      ['阿光', false],
      ['小明', true],
    ]);

    const res = await admin.post('/api/staff/benefits').send({ filter: { range: 'all' }, decoration, reason: '週年慶' }).expect(201);
    expect(res.body).toMatchObject({ points: 0, recipients: 1, decorationRecipients: 1, decorationName: '週年紀念' });
    expect(await db.select().from(userCustomTitles).where(eq(userCustomTitles.titleId, 'anniv'))).toHaveLength(2);
    expect(await db.select().from(pointLedger)).toHaveLength(0);
    const [notice] = await db.select().from(notifications).where(eq(notifications.userId, a));
    expect(notice).toMatchObject({ title: '獲得福利', body: '週年慶，送你稱號「週年紀念」，可以到「稱號」頁套用。' });
    expect(await db.select().from(notifications).where(eq(notifications.userId, b))).toHaveLength(0);
    const audit = await db.execute<{ summary: string }>(sql`select summary from audit_logs where action = 'benefit.grant'`);
    expect(audit.rows[0]!.summary).toBe('發放福利給全部會員，共 1 人：稱號「週年紀念」（1 人已有）。原因：週年慶');

    // 全部都已經有了就不會建立空的紀錄
    const again = await admin.post('/api/staff/benefits').send({ filter: { range: 'all' }, decoration, reason: '再一次' });
    expect(again.body.error).toBe('名單上的會員都已經有這個裝飾，沒有人會拿到東西');
    const history = (await admin.get('/api/staff/benefits').expect(200)).body;
    expect(history).toEqual([expect.objectContaining({ decoration: { kind: 'customTitle', id: 'anniv', name: '週年紀念' }, recipients: 1, decorationRecipients: 1 })]);
  });

  it('點數和裝飾可以一起發；已有裝飾的人仍拿到點數；停用的裝飾不能發', async () => {
    const admin = await staff('admin');
    await db.insert(customTitles).values([
      { id: 'anniv', name: '週年紀念', staticPath: 'anniv.png' },
      { id: 'off', name: '停用的', staticPath: 'off.png', enabled: false },
    ]);
    const a = await person('阿光');
    const b = await person('小明');
    await db.insert(userCustomTitles).values({ userId: b, titleId: 'anniv' });

    const res = await admin
      .post('/api/staff/benefits')
      .send({ filter: { range: 'all' }, points: 10, decoration: { kind: 'customTitle', id: 'anniv' }, reason: '週年慶' })
      .expect(201);
    expect(res.body).toMatchObject({ recipients: 2, decorationRecipients: 1 });
    expect(await balanceOf(a)).toBe(10);
    expect(await balanceOf(b)).toBe(10);
    const bodies = Object.fromEntries((await db.select().from(notifications)).map((n) => [n.userId, n.body]));
    expect(bodies[a]).toBe('週年慶，送你 10 點和稱號「週年紀念」。點數可以到點數商城兌換商品，裝飾可以到「稱號」頁套用。');
    expect(bodies[b]).toBe('週年慶，送你 10 點，可以到點數商城兌換商品。');

    const off = await admin.post('/api/staff/benefits').send({ filter: { range: 'all' }, decoration: { kind: 'customTitle', id: 'off' }, reason: 'x' });
    expect(off.body.error).toBe('請選擇已啟用的裝飾');
    expect((await admin.post('/api/staff/benefits/preview').send({ filter: { range: 'all' }, decoration: { kind: 'avatarFrame', id: 'nope' } })).body.error).toBe('請選擇已啟用的裝飾');
  });
});
