import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { hashPassword } from './auth/crypto.js';
import { db, pool } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { avatarFrames, customTitles, productCategories, products, rankingBars, redemptions, staffAccounts, userAvatarFrames, userCustomTitles, userRankingBars, users, venues, featureFlags } from './db/schema.js';

const app = createApp();
const PASSWORD = 'test-password-123';
let categoryId: number;

beforeAll(async () => {
  await runMigrations(db);
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await db.execute(
    sql`truncate point_ledger, redemptions, products, product_categories, audit_logs, notifications, sessions, oauth_accounts, users, staff_accounts, venues restart identity cascade`,
  );
  await db.insert(venues).values({ id: 'taipei', name: '台北' });
  await db.insert(staffAccounts).values([
    { username: 'admin', displayName: '站長', role: 'admin', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
  ]);
  categoryId = (await db.insert(productCategories).values({ name: '組合' }).returning())[0]!.id;
  await db.insert(featureFlags).values({ id: 1, stampCard: true, shopBundles: true }).onConflictDoUpdate({ target: featureFlags.id, set: { stampCard: true, shopBundles: true } });
});

type Agent = ReturnType<typeof request.agent>;

async function admin() {
  const agent = request.agent(app);
  await agent.post('/api/staff/auth/login').send({ username: 'admin', password: PASSWORD }).expect(200);
  return agent;
}

async function player(staff: Agent, points: number) {
  const agent = request.agent(app);
  await agent.post('/api/members/dev-login').send({ name: '阿光' }).expect(200);
  await agent.patch('/api/members/me').send({ displayName: '阿光' }).expect(200);
  const me = await agent.get('/api/members/me').expect(200);
  await staff.post('/api/staff/points/adjust').send({ userId: me.body.id, delta: points, reason: '測試' }).expect(201);
  return { agent, userId: me.body.id as number };
}

async function product(staff: Agent, values: Record<string, unknown> = {}) {
  const res = await staff.post('/api/staff/products').send({ name: '貼紙', cost: 5, active: true, categoryId, ...values }).expect(201);
  return res.body.id as number;
}

const stockOf = async (id: number) => (await db.select().from(products).where(eq(products.id, id)))[0]!.stock;
const balanceOf = async (p: Agent) => (await p.get('/api/members/me').expect(200)).body.pointBalance as number;

describe('組合包', () => {
  it('兌換一次扣組合包點數與各品項庫存，商城顯示內容與可兌換份數；取消時全部補回', async () => {
    const staff = await admin();
    const top = await product(staff, { name: '陀螺', cost: 30, stock: 10, active: false });
    const launcher = await product(staff, { name: '發射器', cost: 20, stock: 3, voucherOnly: true });
    const bundle = await product(staff, { name: '入門組', cost: 40, stock: 5, bundleItems: [{ productId: top, quantity: 1 }, { productId: launcher, quantity: 2 }] });

    const { agent } = await player(staff, 100);
    const shop = (await agent.get('/api/members/shop').expect(200)).body;
    const listed = shop.products.find((p: { id: number }) => p.id === bundle);
    expect(listed.bundleItems).toEqual([
      expect.objectContaining({ productId: top, name: '陀螺', quantity: 1, decoration: false }),
      expect.objectContaining({ productId: launcher, name: '發射器', quantity: 2, decoration: false }),
    ]);
    // 發射器 3 個、每份要 2 個 → 只能兌換 1 份
    expect(listed.stock).toBe(1);
    // 品項本身沒上架或只供發券，不會出現在商城
    expect(shop.products.map((p: { id: number }) => p.id)).toEqual([bundle]);

    const r = (await agent.post('/api/members/shop/redeem').send({ productId: bundle }).expect(201)).body;
    expect(r).toMatchObject({ status: 'pending', cost: 40, productName: '入門組' });
    expect(r.bundleItems).toEqual([
      { productId: top, name: '陀螺', quantity: 1, decoration: false },
      { productId: launcher, name: '發射器', quantity: 2, decoration: false },
    ]);
    expect(await balanceOf(agent)).toBe(60);
    expect([await stockOf(bundle), await stockOf(top), await stockOf(launcher)]).toEqual([4, 9, 1]);

    const out = await agent.post('/api/members/shop/redeem').send({ productId: bundle }).expect(400);
    expect(JSON.stringify(out.body)).toContain('組合包裡的「發射器」已經兌換完了');
    expect(await balanceOf(agent)).toBe(60);
    expect([await stockOf(bundle), await stockOf(top), await stockOf(launcher)]).toEqual([4, 9, 1]);

    await staff.post(`/api/staff/redemptions/${r.id}/cancel`).send({ reason: '缺貨' }).expect(200);
    expect(await balanceOf(agent)).toBe(100);
    expect([await stockOf(bundle), await stockOf(top), await stockOf(launcher)]).toEqual([5, 10, 3]);
  });

  it('只有裝飾的組合包立即完成並套用；已擁有其中一個就不能兌換', async () => {
    const staff = await admin();
    const frameId = `bundle-${crypto.randomUUID()}`;
    const titleId = `bundle-${crypto.randomUUID()}`;
    await db.insert(avatarFrames).values({ id: frameId, staticPath: 'f.png', name: '頭像框' });
    await db.insert(customTitles).values({ id: titleId, staticPath: 't.png' });
    const frame = await product(staff, { name: '框', avatarFrameId: frameId, active: false });
    const title = await product(staff, { name: '稱號', customTitleId: titleId, active: false });
    const bundle = await product(staff, { name: '裝飾組', cost: 8, bundleItems: [{ productId: frame, quantity: 1 }, { productId: title, quantity: 1 }] });

    const { agent, userId } = await player(staff, 20);
    const r = (await agent.post('/api/members/shop/redeem').send({ productId: bundle }).expect(201)).body;
    expect(r.status).toBe('fulfilled');
    const [u] = await db.select().from(users).where(eq(users.id, userId));
    expect(u).toMatchObject({ equippedFrameId: frameId, equippedDecorationTitleId: titleId });

    const again = await agent.post('/api/members/shop/redeem').send({ productId: bundle }).expect(400);
    expect(JSON.stringify(again.body)).toContain('你已經擁有組合包裡的「框」');
    expect(await balanceOf(agent)).toBe(12);
  });

  it('取消組合包收回輪播中的背景版時，接著戴輪播裡的下一條', async () => {
    const staff = await admin();
    const { agent, userId } = await player(staff, 50);
    const [own, bundled] = [1, 2].map(() => `bundle-bar-${crypto.randomUUID()}`) as [string, string];
    await db.insert(rankingBars).values([own, bundled].map((id) => ({ id, staticPath: 'bundle-bar.png' })));
    await db.insert(userRankingBars).values({ userId, barId: own });
    const sticker = await product(staff, { stock: 3 });
    const bar = await product(staff, { name: '背景版', rankingBarId: bundled, active: false });
    const bundle = await product(staff, { name: '背景版組', cost: 10, bundleItems: [{ productId: sticker, quantity: 1 }, { productId: bar, quantity: 1 }] });
    const redeemed = await agent.post('/api/members/shop/redeem').send({ productId: bundle }).expect(201);
    await agent.put('/api/members/me/ranking-bar-carousel').send({ barIds: [bundled, own] }).expect(200);
    await staff.post(`/api/staff/redemptions/${redeemed.body.id}/cancel`).send({ reason: '測試' }).expect(200);
    expect((await agent.get('/api/members/me')).body).toMatchObject({ equippedRankingBarId: own, rankingBarCarousel: [own] });
  });

  it('有實體品項的組合包取消時收回裡面的裝飾', async () => {
    const staff = await admin();
    const frameId = `bundle-${crypto.randomUUID()}`;
    await db.insert(avatarFrames).values({ id: frameId, staticPath: 'f.png', name: '頭像框' });
    const frame = await product(staff, { name: '框', avatarFrameId: frameId, active: false });
    const top = await product(staff, { name: '陀螺', active: false });
    const bundle = await product(staff, { name: '混合組', cost: 10, bundleItems: [{ productId: frame, quantity: 1 }, { productId: top, quantity: 1 }] });

    const { agent, userId } = await player(staff, 10);
    const r = (await agent.post('/api/members/shop/redeem').send({ productId: bundle }).expect(201)).body;
    expect(r.status).toBe('pending');
    expect(await db.select().from(userAvatarFrames).where(eq(userAvatarFrames.userId, userId))).toHaveLength(1);

    await staff.post(`/api/staff/redemptions/${r.id}/cancel`).send({ reason: '測試' }).expect(200);
    expect(await db.select().from(userAvatarFrames).where(eq(userAvatarFrames.userId, userId))).toHaveLength(0);
    const [u] = await db.select().from(users).where(eq(users.id, userId));
    expect(u!.equippedFrameId).toBeNull();
    expect(await balanceOf(agent)).toBe(10);
    expect(await db.select().from(userCustomTitles).where(eq(userCustomTitles.userId, userId))).toHaveLength(0);
  });

  it('擋下無效的組合包設定', async () => {
    const staff = await admin();
    const frameId = `bundle-${crypto.randomUUID()}`;
    await db.insert(avatarFrames).values({ id: frameId, staticPath: 'f.png', name: '頭像框' });
    const frame = await product(staff, { name: '框', avatarFrameId: frameId, active: false });
    const a = await product(staff, { name: 'A' });
    const b = await product(staff, { name: 'B' });
    const bundle = await product(staff, { name: '組', bundleItems: [{ productId: a, quantity: 1 }, { productId: b, quantity: 1 }] });
    const bad = async (values: Record<string, unknown>, message: string) => {
      const res = await staff.post('/api/staff/products').send({ name: '錯', cost: 5, categoryId, ...values }).expect(400);
      expect(JSON.stringify(res.body)).toContain(message);
    };
    await bad({ bundleItems: [] }, '組合包至少要有一個品項');
    await bad({ bundleItems: [{ productId: a, quantity: 1 }] }, '組合包至少要包含 2 個商品');
    await bad({ bundleItems: [{ productId: a, quantity: 1 }, { productId: a, quantity: 1 }] }, '同一個商品只能列一次');
    await bad({ bundleItems: [{ productId: bundle, quantity: 1 }, { productId: a, quantity: 1 }] }, '本身是組合包');
    await bad({ bundleItems: [{ productId: frame, quantity: 2 }] }, '只能放 1 個');
    await bad({ bundleItems: [{ productId: 9999, quantity: 2 }] }, '找不到的商品');
    await bad({ bundleItems: [{ productId: a, quantity: 2 }], voucherOnly: true }, '組合包不能設為只供發券');
    await bad({ bundleItems: [{ productId: a, quantity: 2 }], avatarFrameId: frameId }, '組合包不能直接綁定裝飾');

    const self = await staff.patch(`/api/staff/products/${bundle}`).send({ bundleItems: [{ productId: bundle, quantity: 2 }] }).expect(400);
    expect(JSON.stringify(self.body)).toContain('不能包含自己');
    const nested = await staff.patch(`/api/staff/products/${a}`).send({ bundleItems: [{ productId: b, quantity: 2 }] }).expect(400);
    expect(JSON.stringify(nested.body)).toContain('已經放在組合包「組」裡');

    // 組合包改回一般商品
    const plain = await staff.patch(`/api/staff/products/${bundle}`).send({ bundleItems: null }).expect(200);
    expect(plain.body.bundleItems).toBeNull();

    const { userId } = await player(staff, 1);
    const again = await product(staff, { name: '組2', bundleItems: [{ productId: a, quantity: 2 }] });
    const issue = await staff.post('/api/staff/redemptions/issue').send({ userId, productId: again, quantity: 1, note: '活動' }).expect(400);
    expect(JSON.stringify(issue.body)).toContain('組合包不能發送兌換券');
    expect(await db.select().from(redemptions)).toHaveLength(0);
  });
});
