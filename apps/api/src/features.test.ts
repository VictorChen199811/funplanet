import { sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { hashPassword } from './auth/crypto.js';
import { db, pool } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { auditLogs, events, featureFlags, productCategories, staffAccounts, venues } from './db/schema.js';

const app = createApp();
const PASSWORD = 'test-password-123';

beforeAll(async () => {
  await runMigrations(db);
});

afterAll(async () => {
  // 測試資料庫共用：別讓這裡關掉的遊戲影響其他測試
  await db.delete(featureFlags);
  await pool.end();
});

beforeEach(async () => {
  await db.execute(
    sql`truncate events, point_ledger, redemptions, products, product_categories, audit_logs, notifications, sessions, oauth_accounts, users, staff_accounts, venues restart identity cascade`,
  );
  await db.delete(featureFlags);
  await db.insert(venues).values({ id: 'taipei', name: '台北' });
  const passwordHash = await hashPassword(PASSWORD);
  await db.insert(staffAccounts).values([
    { username: 'admin', displayName: '站長', role: 'admin', passwordHash, mustChangePassword: false },
    { username: 'clerk', displayName: '店員', role: 'staff', passwordHash, mustChangePassword: false },
    { username: 'boss', displayName: '店長', role: 'admin', passwordHash, mustChangePassword: false },
  ]);
});

async function login(username: string) {
  const agent = request.agent(app);
  await agent.post('/api/staff/auth/login').send({ username, password: PASSWORD }).expect(200);
  return agent;
}

describe('功能開關', () => {
  it('預設關閉，只有 admin 帳號能查看與切換，並寫入稽核', async () => {
    const config = await request(app).get('/api/dojo/config').expect(200);
    expect(config.body.features).toEqual({ stampCard: false, shopBundles: false, display: false, betting: false });

    const clerk = await login('clerk');
    await clerk.get('/api/staff/features').expect(403);
    await clerk.patch('/api/staff/features').send({ key: 'stampCard', enabled: true }).expect(403);
    // 其他管理員帳號也不行
    const boss = await login('boss');
    await boss.get('/api/staff/features').expect(403);
    await boss.patch('/api/staff/features').send({ key: 'stampCard', enabled: true }).expect(403);

    const admin = await login('admin');
    expect((await admin.get('/api/staff/features').expect(200)).body).toEqual({ stampCard: false, shopBundles: false, display: false, betting: false, hiddenGames: [], betMatchLimit: 50, betDailyLimit: 200 });
    expect((await admin.patch('/api/staff/features').send({ key: 'stampCard', enabled: true }).expect(200)).body).toEqual({ stampCard: true, shopBundles: false, display: false, betting: false, hiddenGames: [], betMatchLimit: 50, betDailyLimit: 200 });
    await admin.patch('/api/staff/features').send({ key: 'nope', enabled: true }).expect(400);
    // 沒有變化不重複記稽核
    await admin.patch('/api/staff/features').send({ key: 'stampCard', enabled: true }).expect(200);
    expect((await request(app).get('/api/dojo/config').expect(200)).body.features).toEqual({ stampCard: true, shopBundles: false, display: false, betting: false });

    const logs = await db.select().from(auditLogs);
    expect(logs.map((l) => [l.action, l.summary])).toEqual([['stamp.feature', '開啟簽到表']]);
  });

  it('關閉時前後台都看不到簽到表與組合包，也不能使用；只有站長在後台不受限制', async () => {
    const admin = await login('admin'); // 站長
    const boss = await login('boss'); // 其他管理員：照開關
    const clerk = await login('clerk');
    const categoryId = (await db.insert(productCategories).values({ name: '組合' }).returning())[0]!.id;
    const make = async (as: typeof admin, values: Record<string, unknown>, status = 201) =>
      (await as.post('/api/staff/products').send({ cost: 1, active: true, categoryId, ...values }).expect(status)).body.id as number;
    const a = await make(boss, { name: 'A' });
    // 關閉時其他管理員不能建立組合包、看不到簽到表；工作人員看不到店內投屏
    await make(boss, { name: '組', bundleItems: [{ productId: a, quantity: 2 }] }, 404);
    await boss.get('/api/staff/stamp-card').expect(404);
    await boss.post('/api/staff/stamp-card/tiers').send({ days: 3, points: 5 }).expect(404);
    await clerk.get('/api/staff/displays').expect(404);

    // 站長不受開關限制：功能關閉時仍可先在後台設定
    const bundle = await make(admin, { name: '組', bundleItems: [{ productId: a, quantity: 2 }] });
    await admin.get('/api/staff/stamp-card').expect(200);
    await admin.get('/api/staff/displays').expect(200);
    expect((await admin.get('/api/staff/products').expect(200)).body.map((p: { id: number }) => p.id).sort()).toEqual([a, bundle]);
    await admin.patch(`/api/staff/products/${bundle}`).send({ cost: 2 }).expect(200);

    // 其他人仍看不到、也改不到站長先建好的組合包
    expect((await boss.get('/api/staff/products').expect(200)).body.map((p: { id: number }) => p.id)).toEqual([a]);
    await boss.patch(`/api/staff/products/${bundle}`).send({ cost: 3 }).expect(404);
    await boss.patch(`/api/staff/products/${a}`).send({ bundleItems: [{ productId: bundle, quantity: 2 }] }).expect(404);

    // 會員前台只看開關本身，站長先設定好的東西不會提早出現
    const player = request.agent(app);
    await player.post('/api/members/dev-login').send({ name: '阿光' }).expect(200);
    const me = (await player.get('/api/members/me').expect(200)).body;
    await admin.post('/api/staff/points/adjust').send({ userId: me.id, delta: 10, reason: '測試' }).expect(201);
    await player.get('/api/members/me/stamp-card').expect(404);
    await player.post('/api/members/me/stamp-card/claim').send({ month: '2026-12', tierId: 1 }).expect(404);
    expect((await player.get('/api/members/shop').expect(200)).body.products.map((p: { id: number }) => p.id)).toEqual([a]);
    await player.post('/api/members/shop/redeem').send({ productId: bundle }).expect(400);

    await admin.patch('/api/staff/features').send({ key: 'stampCard', enabled: true }).expect(200);
    await admin.patch('/api/staff/features').send({ key: 'shopBundles', enabled: true }).expect(200);
    await boss.get('/api/staff/stamp-card').expect(200);
    await player.get('/api/members/me/stamp-card').expect(200);
    expect((await boss.get('/api/staff/products').expect(200)).body.map((p: { id: number }) => p.id).sort()).toEqual([a, bundle]);
    expect((await player.get('/api/members/shop').expect(200)).body.products.map((p: { id: number }) => p.id)).toEqual([a, bundle]);
    await player.post('/api/members/shop/redeem').send({ productId: bundle }).expect(201);
  });

  it('後台關掉的遊戲不出現在前台賽事列表，至少要留一種遊戲', async () => {
    const formatOptions = { seeding: 'registration' as const, thirdPlaceMatch: false, swissRounds: 3, pointsToWin: 4, placings: null, playoffSize: null, maxEntries: 1 };
    await db.insert(events).values([
      { name: '陀螺賽', venueId: 'taipei', startsAt: new Date(), capacity: 8, state: 'registration', formatOptions },
      { name: '寶可夢骰賽', venueId: 'taipei', startsAt: new Date(), capacity: 8, state: 'registration', formatOptions, game: 'pokemon_dice' },
    ]);
    const names = async () => (await request(app).get('/api/dojo/events').expect(200)).body.map((e: { name: string }) => e.name).sort();
    expect(await names()).toEqual(['寶可夢骰賽', '陀螺賽']);

    const clerk = await login('clerk');
    await clerk.patch('/api/staff/features/games').send({ game: 'pokemon_dice', visible: false }).expect(403);
    const admin = await login('admin');
    await admin.patch('/api/staff/features/games').send({ game: 'nope', visible: false }).expect(400);
    expect((await admin.patch('/api/staff/features/games').send({ game: 'pokemon_dice', visible: false }).expect(200)).body.hiddenGames).toEqual(['pokemon_dice']);
    expect((await request(app).get('/api/dojo/config').expect(200)).body.hiddenGames).toEqual(['pokemon_dice']);
    expect(await names()).toEqual(['陀螺賽']);

    await admin.patch('/api/staff/features/games').send({ game: 'mini4wd', visible: false }).expect(200);
    await admin.patch('/api/staff/features/games').send({ game: 'coin', visible: false }).expect(200);
    // 最後一種不能關
    await admin.patch('/api/staff/features/games').send({ game: 'beyblade', visible: false }).expect(400);

    await admin.patch('/api/staff/features/games').send({ game: 'pokemon_dice', visible: true }).expect(200);
    expect(await names()).toEqual(['寶可夢骰賽', '陀螺賽']);
    const logs = await db.select().from(auditLogs);
    expect(logs.map((l) => l.summary)).toEqual(['前台隱藏寶可夢骰', '前台隱藏四驅車', '前台隱藏逆轉金幣', '前台顯示寶可夢骰']);
  });
});
