import { unlink } from 'node:fs/promises';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { hashPassword } from './auth/crypto.js';
import { db, pool } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { seasons, staffAccounts } from './db/schema.js';
import { env } from './env.js';

const app = createApp();
const password = 'bar-test-password';
let png: Buffer;
let portrait: Buffer;
let gif: Buffer;
const saved: string[] = [];

beforeAll(async () => {
  await runMigrations(db);
  png = await sharp({ create: { width: 640, height: 96, channels: 4, background: { r: 29, g: 78, b: 137, alpha: 0.8 } } }).png().toBuffer();
  portrait = await sharp({ create: { width: 80, height: 240, channels: 4, background: 'red' } }).png().toBuffer();
  gif = await sharp({ create: { width: 320, height: 80, channels: 4, background: { r: 228, g: 197, b: 106, alpha: 1 } } }).gif().toBuffer();
});
beforeEach(async () => {
  await db.execute(sql`truncate ranking_bars, team_ranking_bars, audit_logs, sessions, staff_accounts restart identity cascade`);
  await db.insert(staffAccounts).values(await Promise.all((['admin', 'staff'] as const).map(async (role) => ({ username: role, displayName: role, role, passwordHash: await hashPassword(password), mustChangePassword: false }))));
});
afterEach(async () => {
  await Promise.all(saved.splice(0).map((file) => unlink(file).catch(() => {})));
});
afterAll(async () => {
  await db.execute(sql`truncate ranking_bars, team_ranking_bars cascade`);
  await pool.end();
});

async function login(role = 'admin') {
  const agent = request.agent(app);
  await agent.post('/api/staff/auth/login').send({ username: role, password }).expect(200);
  return agent;
}
const base = '/api/staff/ranking-bars';
function remember(body: { staticUrl?: string | null; animatedUrl?: string | null }) {
  saved.push(...[body.staticUrl, body.animatedUrl].filter((url): url is string => Boolean(url)).map((url) => path.join(env.uploadDir, path.basename(url))));
}
async function player(name: string) {
  const agent = request.agent(app);
  await agent.post('/api/members/dev-login').send({ name }).expect(200);
  const { body } = await agent.get('/api/members/me').expect(200);
  return { agent, id: body.id as number };
}

describe('排名條', () => {
  it('姓名條可命名、改名，商城選項同步顯示並拒絕空白或過長名稱', async () => {
    const admin = await login();
    const created = await admin.post(base).field('name', '  星河姓名條  ').attach('image', png, 'bar.png').expect(201);
    remember(created.body);
    expect(created.body.name).toBe('星河姓名條');
    const url = `${base}/${created.body.id}`;
    for (const name of ['', '  ', '字'.repeat(41)]) {
      await admin.patch(url).send({ name }).expect(400);
      await admin.post(base).field('name', name).attach('image', png, 'bar.png').expect(400);
    }
    await admin.patch(url).send({ name: '銀河姓名條' }).expect(200);
    const listed = await admin.get(base).expect(200);
    expect(listed.body.find((bar: { id: string }) => bar.id === created.body.id).name).toBe('銀河姓名條');
    const choices = await admin.get('/api/staff/product-decorations').expect(200);
    expect(choices.body.bars.find((bar: { id: string }) => bar.id === created.body.id).name).toBe('銀河姓名條');
    const desk = await login('staff');
    await desk.patch(url).send({ name: '不能改名' }).expect(403);
  });

  it('接受 JPG 並轉存 WebP，超過 2400×480 自動縮小，錯誤時說明原因', async () => {
    const admin = await login();
    const jpeg = await sharp({ create: { width: 1200, height: 300, channels: 3, background: 'navy' } }).jpeg().toBuffer();
    const fromJpeg = await admin.post(base).attach('image', jpeg, 'bar.jpg').expect(201);
    remember(fromJpeg.body);
    expect(fromJpeg.body.staticUrl).toMatch(/\.webp$/);

    const big = await sharp({ create: { width: 3000, height: 1000, channels: 4, background: 'teal' } }).webp().toBuffer();
    const shrunk = await admin.post(base).attach('image', big, 'big.webp').expect(201);
    remember(shrunk.body);
    const stored = await sharp(path.join(env.uploadDir, path.basename(shrunk.body.staticUrl))).metadata();
    expect([stored.width, stored.height]).toEqual([1440, 480]);

    const bigGif = await sharp({ create: { width: 2000, height: 800, channels: 4, background: 'gold' } }).gif().toBuffer();
    const gifShrunk = await admin.post(base).attach('image', bigGif, 'big.gif').expect(201);
    remember(gifShrunk.body);
    const storedGif = await sharp(path.join(env.uploadDir, path.basename(gifShrunk.body.animatedUrl))).metadata();
    expect([storedGif.width, storedGif.height]).toEqual([1200, 480]);

    const tall = await admin.post(base).attach('image', portrait, 'tall.png').expect(400);
    expect(tall.body.error).toContain('寬度要大於高度（目前 80×240）');
    const sliver = await sharp({ create: { width: 2400, height: 30, channels: 3, background: 'red' } }).png().toBuffer();
    expect((await admin.post(base).attach('image', sliver, 's.png').expect(400)).body.error).toContain('至少需要寬 240、高 40');
    const tiff = await sharp({ create: { width: 640, height: 96, channels: 3, background: 'red' } }).tiff().toBuffer();
    expect((await admin.post(base).attach('image', tiff, 'bar.tiff').expect(400)).body.error).toBe('排名條只支援 PNG、JPG、WebP 或 GIF');
    expect((await admin.post(base).attach('image', Buffer.from('not an image'), 'bar.png').expect(400)).body.error).toContain('無法讀取圖片');
  });

  it('2MB 內的多影格 GIF 與大張照片不受像素總數限制，可以儲存', async () => {
    const admin = await login();
    const frames = await Promise.all(Array.from({ length: 20 }, (_, i) => sharp({ create: { width: 2400, height: 480, channels: 3, background: { r: (i * 12) % 256, g: (i * 37) % 256, b: 200 } } }).png().toBuffer()));
    const animated = await sharp(frames, { join: { animated: true } }).gif().toBuffer();
    expect(animated.length).toBeLessThan(2 * 1024 * 1024);
    const gifBar = await admin.post(base).attach('image', animated, 'many-frames.gif').expect(201);
    remember(gifBar.body);
    expect(gifBar.body.animatedUrl).toMatch(/\.gif$/);
    const photo = await sharp({ create: { width: 6000, height: 3000, channels: 3, background: 'navy' } }).jpeg().toBuffer();
    expect(photo.length).toBeLessThan(2 * 1024 * 1024);
    const photoBar = await admin.post(base).attach('image', photo, 'photo.jpg').expect(201);
    remember(photoBar.body);
    const stored = await sharp(path.join(env.uploadDir, path.basename(photoBar.body.staticUrl))).metadata();
    expect([stored.width, stored.height]).toEqual([960, 480]);
  });

  it('只有管理員可以上傳橫向圖片，發送後由會員配戴，並鋪在排名整列上', async () => {
    await request(app).post(base).attach('image', png, 'bar.png').expect(401);
    const desk = await login('staff');
    await desk.post(base).attach('image', png, 'bar.png').expect(403);
    const admin = await login();
    await admin.post(base).attach('image', portrait, 'tall.png').expect(400);

    const created = await admin.post(base).attach('image', gif, 'bar.gif').expect(201);
    remember(created.body);
    expect(created.body.staticUrl).toMatch(/\.png$/);
    expect(created.body.animatedUrl).toMatch(/\.gif$/);

    const receiver = await player('排名條收件人');
    const other = await player('排名條外人');
    const recipients = `${base}/${created.body.id}/recipients`;
    await other.agent.put('/api/members/me/ranking-bar').send({ barId: created.body.id }).expect(400);
    await admin.put(`${recipients}/${receiver.id}`).expect(200);
    expect((await receiver.agent.get('/api/members/me')).body.equippedRankingBarId).toBeNull();

    const worn = await receiver.agent.put('/api/members/me/ranking-bar').send({ barId: created.body.id }).expect(200);
    expect(worn.body.equippedRankingBarId).toBe(created.body.id);
    expect(worn.body.rankingBars).toHaveLength(1);

    const [season] = await db.insert(seasons).values({ name: '排名條測試', startsAt: new Date(Date.now() - 10000), endsAt: new Date(Date.now() + 86400000) }).returning();
    await admin.post(`/api/staff/seasons/${season!.id}/points`).send({ userId: receiver.id, delta: 6, reason: '測試', applyToTeam: false }).expect(201);
    const ranking = await request(app).get(`/api/dojo/rankings?season=${season!.id}`).expect(200);
    expect(ranking.body.find((row: { userId: number }) => row.userId === receiver.id).rankingBar).toEqual({
      staticUrl: created.body.staticUrl,
      animatedUrl: created.body.animatedUrl,
    });

    await admin.patch(`${base}/${created.body.id}`).send({ enabled: false }).expect(200);
    const hidden = await request(app).get(`/api/dojo/rankings?season=${season!.id}`).expect(200);
    expect(hidden.body.find((row: { userId: number }) => row.userId === receiver.id).rankingBar).toBeNull();

    await admin.delete(`${recipients}/${receiver.id}`).expect(200);
    const me = await receiver.agent.get('/api/members/me').expect(200);
    expect(me.body.rankingBars).toEqual([]);
    expect(me.body.equippedRankingBarId).toBeNull();
  });
});

it('會員可以輪播多條排名條，停用、收回與刪除後接著播剩下的', async () => {
  const admin = await login();
  const receiver = await player('輪播測試');
  const other = await player('輪播外人');
  const bars: { id: string; staticUrl: string; animatedUrl: string | null }[] = [];
  for (const name of ['甲', '乙', '丙']) {
    const { body } = await admin.post(base).field('name', name).attach('image', png, 'bar.png').expect(201);
    remember(body);
    bars.push(body);
    await admin.put(`${base}/${body.id}/recipients/${receiver.id}`).expect(200);
  }
  const [a, b, c] = bars.map((bar) => bar.id) as [string, string, string];
  const url = '/api/members/me/ranking-bar-carousel';
  const image = (id: string) => { const bar = bars.find((item) => item.id === id)!; return { staticUrl: bar.staticUrl, animatedUrl: bar.animatedUrl }; };
  const profile = async () => (await request(app).get(`/api/dojo/players/${receiver.id}`).expect(200)).body;

  await request(app).put(url).send({ barIds: [a] }).expect(401);
  await other.agent.put(url).send({ barIds: [a] }).expect(400);
  await receiver.agent.put(url).send({ barIds: [a, a] }).expect(400);
  const set = await receiver.agent.put(url).send({ barIds: [b, a, c] }).expect(200);
  expect(set.body).toMatchObject({ equippedRankingBarId: b, rankingBarCarousel: [b, a, c] });
  expect(await profile()).toMatchObject({ rankingBarId: b, rankingBarIds: [b, a, c], rankingBar: { ...image(b), carousel: [image(a), image(c)] } });

  // 停用的先跳過，仍留在輪播裡；不在輪播裡的停用條不能加入
  await admin.patch(`${base}/${b}`).send({ enabled: false }).expect(200);
  expect(await profile()).toMatchObject({ rankingBarIds: [a, c], rankingBar: { ...image(a), carousel: [image(c)] } });
  await receiver.agent.put(url).send({ barIds: [b, c, a] }).expect(200);
  await receiver.agent.put(url).send({ barIds: [c, a] }).expect(200);
  await receiver.agent.put(url).send({ barIds: [c, a, b] }).expect(400);
  await admin.patch(`${base}/${b}`).send({ enabled: true }).expect(200);
  await receiver.agent.put(url).send({ barIds: [c, a, b] }).expect(200);

  await admin.delete(`${base}/${c}/recipients/${receiver.id}`).expect(200);
  expect((await receiver.agent.get('/api/members/me')).body).toMatchObject({ equippedRankingBarId: a, rankingBarCarousel: [a, b] });
  await admin.delete(`${base}/${a}`).expect(200);
  expect((await receiver.agent.get('/api/members/me')).body).toMatchObject({ equippedRankingBarId: b, rankingBarCarousel: [b] });

  // 改戴單一條或清空都會結束輪播
  expect((await receiver.agent.put('/api/members/me/ranking-bar').send({ barId: b }).expect(200)).body).toMatchObject({ equippedRankingBarId: b, rankingBarCarousel: [] });
  expect((await receiver.agent.put(url).send({ barIds: [] }).expect(200)).body).toMatchObject({ equippedRankingBarId: null, rankingBarCarousel: [] });
  expect((await profile()).rankingBar).toBeNull();
});

 it('刪除排名條會收回會員持有、清除配戴及圖片，且不可再次操作', async () => {
    const admin = await login();
    const { body: decoration } = await admin.post(base).attach('image', gif, 'decoration.gif').expect(201);
    remember(decoration);
    const receiver = await player('刪除排名條測試');
    const target = `${base}/${decoration.id}`;
    await request(app).delete(target).expect(401);
    await (await login('staff')).delete(target).expect(403);
    await admin.put(`${target}/recipients/${receiver.id}`).expect(200);
    await receiver.agent.put('/api/members/me/ranking-bar').send({ barId: decoration.id }).expect(200);
    await admin.delete(target).expect(200);
    expect((await admin.get(base).expect(200)).body.some((row: { id: string }) => row.id === decoration.id)).toBe(false);
    const me = (await receiver.agent.get('/api/members/me').expect(200)).body;
    expect(me.equippedRankingBarId).toBeNull();
    expect(me.rankingBars.some((row: { id: string }) => row.id === decoration.id)).toBe(false);
    await admin.delete(target).expect(404);
    await admin.put(`${target}/recipients/${receiver.id}`).expect(404);
    await receiver.agent.put('/api/members/me/ranking-bar').send({ barId: decoration.id }).expect(400);
    for (const url of [decoration.staticUrl, decoration.animatedUrl].filter(Boolean)) {
      await expect(import('node:fs/promises').then(({ access }) => access(path.join(env.uploadDir, path.basename(url))))).rejects.toThrow();
    }
 });

describe('戰隊前三名姓名條', () => {
  const teamBase = '/api/staff/team-ranking-bars';
  it('預設使用內建圖片，可更換、停用、還原，公開設定同步', async () => {
    const admin = await login();
    const listed = await admin.get(teamBase).expect(200);
    expect(listed.body.map((bar: { rank: number }) => bar.rank)).toEqual([1, 2, 3]);
    expect(listed.body[0]).toMatchObject({ enabled: true, custom: false, staticUrl: '/team-ranking-bars/champion-gold.png' });

    const replaced = await admin.put(`${teamBase}/2/assets`).attach('image', gif, 'silver.gif').expect(200);
    remember(replaced.body);
    expect(replaced.body).toMatchObject({ rank: 2, custom: true, enabled: true });
    expect(replaced.body.staticUrl).toMatch(/^\/uploads\/bar-.+\.png$/);
    expect(replaced.body.animatedUrl).toMatch(/^\/uploads\/bar-.+\.gif$/);

    await admin.patch(`${teamBase}/2`).send({ enabled: false }).expect(200);
    const config = await request(app).get('/api/dojo/config').expect(200);
    expect(config.body.teamRankingBars[1]).toMatchObject({ rank: 2, enabled: false, staticUrl: replaced.body.staticUrl });

    const reset = await admin.delete(`${teamBase}/2/assets`).expect(200);
    expect(reset.body).toMatchObject({ custom: false, enabled: false, staticUrl: '/team-ranking-bars/runner-up-silver.png' });

    await admin.put(`${teamBase}/1/assets`).attach('image', portrait, 'tall.png').expect(400);
    await admin.patch(`${teamBase}/4`).send({ enabled: false }).expect(400);
    const desk = await login('staff');
    await desk.get(teamBase).expect(403);
    await desk.patch(`${teamBase}/1`).send({ enabled: false }).expect(403);
  });
});
