import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { hashPassword } from './auth/crypto.js';
import { db, pool } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { boardPointAdjustments, challengeAttempts, challenges, customTitles, entries, events, ichibanDraws, pointLedger, products, redemptions, seasons, staffAccounts, stampTiers, userCustomTitles, users, venues, featureFlags } from './db/schema.js';
import { claimStampTier, stampCard, staffStampCard } from './services/stampCard.js';

const app = createApp();
const PASSWORD = 'test-password-123';
/** 台北 2026/12/20 中午 */
const NOW = new Date('2026-12-20T12:00:00+08:00');
let seasonId = 0;
let staffId = 0;
let challengeId = 0;

beforeAll(async () => {
  await runMigrations(db);
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await db.execute(
    sql`truncate stamp_card_settings, stamp_claims, stamp_tiers, challenge_rewards, challenge_attempts, challenge_milestones, challenge_keepers, challenges, redemptions, products, point_ledger, user_custom_titles, custom_titles, ichiban_draws, board_point_adjustments, audit_logs, notifications, entries, events, sessions, oauth_accounts, users, seasons, staff_accounts, venues restart identity cascade`,
  );
  await db.insert(venues).values({ id: 'taipei', name: '台北' });
  await db.insert(featureFlags).values({ id: 1, stampCard: true, shopBundles: true }).onConflictDoUpdate({ target: featureFlags.id, set: { stampCard: true, shopBundles: true } });
  const [admin] = await db
    .insert(staffAccounts)
    .values([
      { username: 'admin', displayName: '站長', role: 'admin', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
      { username: 'desk', displayName: '櫃台', role: 'staff', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
    ])
    .returning();
  staffId = admin!.id;
  seasonId = (await db.insert(seasons).values({ name: '2026', startsAt: new Date('2026-01-01T00:00:00+08:00'), endsAt: new Date('2027-01-01T00:00:00+08:00') }).returning())[0]!.id;
  challengeId = (await db.insert(challenges).values({ role: 'gym', name: '阿傑', createdByStaffId: staffId }).returning())[0]!.id;
});

async function staff(username: string) {
  const agent = request.agent(app);
  await agent.post('/api/staff/auth/login').send({ username, password: PASSWORD }).expect(200);
  return agent;
}

let memberSeq = 0;
async function person(name: string) {
  memberSeq += 1;
  const [u] = await db.insert(users).values({ displayName: name, memberNo: `S${memberSeq}`, profileCompletedAt: new Date() }).returning();
  return u!.id;
}

const at = (taipei: string) => new Date(`${taipei}+08:00`);

async function joinEvent(userId: number, when: string, checkedIn = true) {
  const [e] = await db.insert(events).values({ name: `賽事 ${when}`, venueId: 'taipei', startsAt: at(when) }).returning();
  await db.insert(entries).values({ eventId: e!.id, userId, status: 'confirmed', checkedInAt: checkedIn ? at(when) : null });
}
const ichiban = (userId: number, when: string) => db.insert(ichibanDraws).values({ seasonId, userId, draws: 1, amount: 300, createdByStaffId: staffId, createdAt: at(when) });
const claw = (userId: number, when: string, delta = 1) =>
  db.insert(boardPointAdjustments).values({ seasonId, board: 'claw', userId, delta, reason: '夾到', createdByStaffId: staffId, createdAt: at(when) });
const challenge = (userId: number, when: string, deleted = false) =>
  db.insert(challengeAttempts).values({ challengeId, userId, won: false, createdByStaffId: staffId, createdAt: at(when), deletedAt: deleted ? at(when) : null });

/** 用後台 API 新增門檻，再把建立時間調到測試用的日期之前 */
async function tier(body: Record<string, unknown>, createdAt = at('2026-11-01T00:00:00')) {
  const admin = await staff('admin');
  const res = await admin.post('/api/staff/stamp-card/tiers').send(body).expect(201);
  const created = (res.body.tiers as { id: number; days: number }[]).find((t) => t.days === body.days)!;
  await db.update(stampTiers).set({ createdAt }).where(eq(stampTiers.id, created.id));
  return created.id;
}

const balanceOf = async (id: number) => (await db.select({ b: users.pointBalance }).from(users).where(eq(users.id, id)))[0]!.b;

describe('簽到表', () => {
  it('當天有消費紀錄就蓋一格，同一天多種消費只算一天，依台北日期歸月', async () => {
    const kid = await person('阿光');
    await joinEvent(kid, '2026-12-05T14:00:00');
    await ichiban(kid, '2026-12-05T16:00:00');
    await claw(kid, '2026-12-06T10:00:00');
    await challenge(kid, '2026-12-12T15:00:00');
    // 不算：沒報到的比賽、夾娃娃機扣分、刪除的挑戰紀錄、上個月和下個月的紀錄
    await joinEvent(kid, '2026-12-13T14:00:00', false);
    await claw(kid, '2026-12-14T10:00:00', -1);
    await challenge(kid, '2026-12-15T15:00:00', true);
    await ichiban(kid, '2026-11-30T23:59:00');
    // 台北 12/1 00:30 算 12 月
    await ichiban(kid, '2026-12-01T00:30:00');
    // 別人的紀錄不會算到自己身上
    await ichiban(await person('小明'), '2026-12-19T12:00:00');

    const card = await stampCard(kid, null, NOW);
    expect(card.month).toBe('2026-12');
    expect(card.today).toBe('2026-12-20');
    expect(card.current).toBe(true);
    expect(card.days).toEqual([
      { date: '2026-12-01', activities: ['ichiban'] },
      { date: '2026-12-05', activities: ['event', 'ichiban'] },
      { date: '2026-12-06', activities: ['claw'] },
      { date: '2026-12-12', activities: ['challenge'] },
    ]);
    expect(card.count).toBe(4);

    const november = await stampCard(kid, '2026-11', NOW);
    expect(november.days.map((d) => d.date)).toEqual(['2026-11-30']);
    expect(november.current).toBe(false);
  });

  it('達標後自己領取：點數、裝飾、兌換券一次發，每月每個門檻只能領一次', async () => {
    await db.insert(customTitles).values({ id: 'regular', name: '常客', staticPath: 'regular.png' });
    const [prize] = await db.insert(products).values({ name: '限定陀螺', cost: 0, stock: 5, voucherOnly: true }).returning();
    const two = await tier({ days: 2, points: 30 });
    const three = await tier({ days: 3, points: 50, decoration: { kind: 'customTitle', id: 'regular' }, productId: prize!.id });
    const kid = await person('阿光');
    await ichiban(kid, '2026-12-05T16:00:00');
    await claw(kid, '2026-12-06T10:00:00');

    let card = await stampCard(kid, null, NOW);
    expect(card.tiers.map((t) => [t.days, t.claimable, t.claimed])).toEqual([
      [2, true, false],
      [3, false, false],
    ]);
    await expect(claimStampTier(kid, '2026-12', three, NOW)).rejects.toThrow('還差 1 天');

    const first = await claimStampTier(kid, '2026-12', two, NOW);
    expect(first).toMatchObject({ label: '30 點', points: 30, decoration: false, voucher: false });
    expect(await balanceOf(kid)).toBe(30);
    await expect(claimStampTier(kid, '2026-12', two, NOW)).rejects.toThrow('已經領過');
    expect(await balanceOf(kid)).toBe(30);

    await challenge(kid, '2026-12-12T15:00:00');
    const second = await claimStampTier(kid, '2026-12', three, NOW);
    expect(second).toMatchObject({ label: '50 點、稱號「常客」、兌換券「限定陀螺」', points: 50, decoration: true, voucher: true });
    expect(await balanceOf(kid)).toBe(80);
    expect(await db.select().from(userCustomTitles).where(eq(userCustomTitles.userId, kid))).toHaveLength(1);
    const [voucher] = await db.select().from(redemptions).where(eq(redemptions.userId, kid));
    expect(voucher).toMatchObject({ productName: '限定陀螺', cost: 0, status: 'pending', issuedByStaffId: staffId });
    expect((await db.select().from(products).where(eq(products.id, prize!.id)))[0]!.stock).toBe(4);
    const [ledger] = await db.select().from(pointLedger).where(eq(pointLedger.refKey, `stamp:2026-12:${three}:user:${kid}`));
    expect(ledger).toMatchObject({ source: 'stamp', delta: 50, reason: '簽到表 2026-12 累計 3 天獎勵' });

    card = second.card;
    expect(card.tiers.map((t) => [t.days, t.claimable, t.claimed])).toEqual([
      [2, false, true],
      [3, false, true],
    ]);

    // 下個月重新累計，同一個門檻可以再領一次
    await ichiban(kid, '2027-01-02T16:00:00');
    await ichiban(kid, '2027-01-03T16:00:00');
    const january = at('2027-01-10T12:00:00');
    expect((await stampCard(kid, null, january)).tiers.map((t) => t.claimable)).toEqual([true, false]);
    await claimStampTier(kid, '2027-01', two, january);
    expect(await balanceOf(kid)).toBe(110);
  });

  it('上個月的獎勵在次月前 7 天還能補領，之後過期；次月才新增的門檻不能用上個月的天數領', async () => {
    const two = await tier({ days: 2, points: 30 });
    const kid = await person('阿光');
    await ichiban(kid, '2026-11-28T16:00:00');
    await ichiban(kid, '2026-11-29T16:00:00');
    const late = await tier({ days: 1, points: 500 }, at('2026-12-02T00:00:00'));

    const early = at('2026-12-05T12:00:00');
    expect((await stampCard(kid, null, early)).previousUnclaimed).toBe(1);
    const november = await stampCard(kid, '2026-11', early);
    expect(november.tiers.map((t) => t.id)).toEqual([two]);
    expect(november.claimUntil).toBe(at('2026-12-08T00:00:00').toISOString());
    await expect(claimStampTier(kid, '2026-11', late, early)).rejects.toThrow('沒有開放');

    // 過了補領期限
    await expect(claimStampTier(kid, '2026-11', two, at('2026-12-08T00:00:00'))).rejects.toThrow('領取期限');
    expect((await stampCard(kid, '2026-11', at('2026-12-08T00:00:00'))).tiers[0]).toMatchObject({ claimable: false, claimed: false });

    await claimStampTier(kid, '2026-11', two, early);
    expect(await balanceOf(kid)).toBe(30);
    expect((await stampCard(kid, null, early)).previousUnclaimed).toBe(0);
    await expect(stampCard(kid, '2027-03', early)).rejects.toThrow('還沒到');
  });

  it('後台：只有管理員能設定；同一天數不能重複；有人領過的只能停用；統計本月達標與已領人數', async () => {
    const desk = await staff('desk');
    await desk.get('/api/staff/stamp-card').expect(403);
    await desk.post('/api/staff/stamp-card/tiers').send({ days: 2, points: 10 }).expect(403);

    const admin = await staff('admin');
    await admin.post('/api/staff/stamp-card/tiers').send({ days: 2 }).expect(400);
    const two = await tier({ days: 2, points: 30 });
    const four = await tier({ days: 4, points: 80 });
    expect((await admin.post('/api/staff/stamp-card/tiers').send({ days: 2, points: 10 }).expect(409)).body.error).toContain('已經有 2 天的獎勵');

    const a = await person('阿光');
    const b = await person('小明');
    for (const d of ['05', '06', '12', '13']) await ichiban(a, `2026-12-${d}T16:00:00`);
    for (const d of ['05', '06']) await claw(b, `2026-12-${d}T16:00:00`);
    await claimStampTier(a, '2026-12', two, NOW);

    const stats = await staffStampCard(NOW);
    expect(stats).toMatchObject({ month: '2026-12', participants: 2, stamps: 6 });
    expect(stats.tiers.map((t) => [t.days, t.reached, t.claimed, t.holders])).toEqual([
      [2, 2, 1, 1],
      [4, 1, 0, 0],
    ]);

    // 領過的不能改也不能刪，只能停用；停用後不能再領，但領過的人仍看得到
    expect((await admin.patch(`/api/staff/stamp-card/tiers/${two}`).send({ points: 999 }).expect(400)).body.error).toContain('不能修改');
    await admin.delete(`/api/staff/stamp-card/tiers/${two}`).expect(400);
    await admin.patch(`/api/staff/stamp-card/tiers/${two}`).send({ disabled: true }).expect(200);
    await expect(claimStampTier(b, '2026-12', two, NOW)).rejects.toThrow('沒有開放');
    expect((await stampCard(b, null, NOW)).tiers.map((t) => t.days)).toEqual([4]);
    expect((await stampCard(a, null, NOW)).tiers.map((t) => [t.days, t.claimed])).toEqual([
      [2, true],
      [4, false],
    ]);

    // 沒人領過的可以改、可以刪
    const edited = await admin.patch(`/api/staff/stamp-card/tiers/${four}`).send({ days: 5, points: 100 }).expect(200);
    expect(edited.body.tiers.find((t: { id: number }) => t.id === four)).toMatchObject({ days: 5, points: 100 });
    await admin.delete(`/api/staff/stamp-card/tiers/${four}`).expect(200);
  });

  it('選手端 API：要登入；本月沒有紀錄時是空的簽到表；領取走 POST', async () => {
    await request(app).get('/api/members/me/stamp-card').expect(401);
    const agent = request.agent(app);
    await agent.post('/api/members/dev-login').send({ name: '阿光' }).expect(200);
    const me = await agent.get('/api/members/me').expect(200);
    const id = await tier({ days: 1, points: 20 });
    const empty = await agent.get('/api/members/me/stamp-card').expect(200);
    expect(empty.body).toMatchObject({ current: true, count: 0, days: [] });
    await agent.get('/api/members/me/stamp-card?month=12').expect(400);
    await agent.post('/api/members/me/stamp-card/claim').send({ month: empty.body.month, tierId: id }).expect(400);

    await db.insert(ichibanDraws).values({ seasonId, userId: me.body.id, draws: 1, amount: 300, createdByStaffId: staffId });
    const claimed = await agent.post('/api/members/me/stamp-card/claim').send({ month: empty.body.month, tierId: id }).expect(201);
    expect(claimed.body).toMatchObject({ points: 20, card: { count: 1 } });
    await agent.post('/api/members/me/stamp-card/claim').send({ month: empty.body.month, tierId: id }).expect(409);
    expect(await balanceOf(me.body.id)).toBe(20);
  });

  it('設定開始日期後，之前的消費不算簽到也不能領獎，但門檻可以先設好、選手看得到', async () => {
    const kid = await person('阿明');
    await ichiban(kid, '2026-12-05T16:00:00');
    await claw(kid, '2026-12-19T10:00:00');
    const id = await tier({ days: 1, points: 50 });
    const admin = await staff('admin');
    const desk = await staff('desk');
    await desk.put('/api/staff/stamp-card/settings').send({ startsOn: '2027-01-01' }).expect(403);
    await admin.put('/api/staff/stamp-card/settings').send({ startsOn: '2027-02-30' }).expect(400);
    await admin.put('/api/staff/stamp-card/settings').send({ startsOn: '2027-01-01' }).expect(200);

    const card = await stampCard(kid, null, NOW);
    expect(card).toMatchObject({ startsOn: '2027-01-01', started: false, count: 0, days: [], claimUntil: null });
    expect(card.tiers).toMatchObject([{ id, days: 1, claimable: false, claimed: false }]);
    await expect(claimStampTier(kid, '2026-12', id, NOW)).rejects.toThrow('2027-01-01');
    expect(await staffStampCard(NOW)).toMatchObject({ startsOn: '2027-01-01', started: false, participants: 0, stamps: 0 });

    // 1 月開始後照常累計，12 月的紀錄也不會變成上個月可補領
    await ichiban(kid, '2027-01-02T16:00:00');
    const jan = new Date('2027-01-03T12:00:00+08:00');
    const started = await stampCard(kid, null, jan);
    expect(started).toMatchObject({ started: true, count: 1, previousUnclaimed: 0 });
    expect(started.tiers[0]).toMatchObject({ claimable: true });

    // 開始日期在月中：從那天算起
    await admin.put('/api/staff/stamp-card/settings').send({ startsOn: '2026-12-10' }).expect(200);
    expect((await stampCard(kid, null, NOW)).days.map((d) => d.date)).toEqual(['2026-12-19']);

    // 清除後恢復不限
    const cleared = await admin.put('/api/staff/stamp-card/settings').send({ startsOn: null }).expect(200);
    expect(cleared.body).toMatchObject({ startsOn: null, started: true });
    expect((await stampCard(kid, null, NOW)).count).toBe(2);
  });
});
