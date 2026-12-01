import * as auditService from './services/audit.js';
import { readFile, readdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { TITLES } from '@funplanet/domain';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import { hashPassword } from './auth/crypto.js';
import { db, pool } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { seasons, staffAccounts, userTitles } from './db/schema.js';
import { env } from './env.js';

const app = createApp();
const password = 'title-test-password';
let png: Buffer;
let webp: Buffer;
let gif: Buffer;
let portrait: Buffer;
beforeAll(async () => {
  await runMigrations(db);
  png = await sharp({ create: { width: 128, height: 32, channels: 4, background: '#00000000' } }).png().toBuffer();
  webp = await sharp(png).webp().toBuffer();
  portrait = await sharp({ create: { width: 32, height: 96, channels: 4, background: 'red' } }).png().toBuffer();
  // 透明底、4 格動畫的橫向稱號，和實際上傳的稱號 GIF 一樣有透明邊緣
  const frames = 4;
  const pixels = Buffer.alloc(256 * 60 * frames * 4);
  for (let f = 0; f < frames; f += 1) {
    for (let y = 10; y < 50; y += 1) {
      for (let x = 40 + f * 40; x < 100 + f * 40; x += 1) pixels.set([200, 150 + f * 20, 40, 255], ((f * 60 + y) * 256 + x) * 4);
    }
  }
  gif = await sharp(pixels, { raw: { width: 256, height: 60 * frames, channels: 4, pageHeight: 60 } }).gif({ delay: Array(frames).fill(120), loop: 0 }).toBuffer();
});
beforeEach(async () => {
  await db.execute(sql`truncate custom_titles, audit_logs, sessions, staff_accounts restart identity cascade`);
  await db.insert(staffAccounts).values(await Promise.all((['admin', 'staff', 'referee'] as const).map(async (role) => ({ username: role, displayName: role, role, passwordHash: await hashPassword(password), mustChangePassword: false }))));
});
afterAll(async () => { await db.execute(sql`truncate custom_titles cascade`); await pool.end(); });

async function login(role = 'admin') {
  const agent = request.agent(app);
  await agent.post('/api/staff/auth/login').send({ username: role, password }).expect(200);
  return agent;
}
const base = '/api/staff/custom-titles';
const files = async () => (await readdir(env.uploadDir).catch(() => [])).filter((name) => name.startsWith('title-')).sort();
const saved: string[] = [];
afterEach(async () => {
  await Promise.all(saved.splice(0).map((file) => unlink(file).catch(() => {})));
});
function remember(body: { staticUrl?: string | null; animatedUrl?: string | null }) {
  saved.push(...[body.staticUrl, body.animatedUrl].filter((url): url is string => Boolean(url)).map((url) => path.join(env.uploadDir, path.basename(url))));
}
async function player(name: string) {
  const agent = request.agent(app);
  await agent.post('/api/members/dev-login').send({ name }).expect(200);
  const { body } = await agent.get('/api/members/me').expect(200);
  return { agent, id: body.id as number, memberNo: body.memberNo as string };
}

describe('稱號管理', () => {
  it('新增與換圖接受裁切參數，越界裁切不留檔', async () => {
    const admin = await login();
    const square = await sharp({ create: { width: 200, height: 200, channels: 4, background: 'red' } }).png().toBuffer();
    const crop = JSON.stringify({ left: 0, top: 50, width: 200, height: 100 });
    const created = await admin.post(base).field('name', '裁切稱號').field('crop', crop).attach('image', square, 'square.png').expect(201);
    remember(created.body);
    const output = () => readFile(path.join(env.uploadDir, path.basename(created.body.staticUrl)));
    expect(await sharp(await output()).metadata()).toMatchObject({ width: 200, height: 100 });
    const before = await files();
    await admin.put(`${base}/${created.body.id}/assets`).field('crop', JSON.stringify({ left: 0, top: 150, width: 200, height: 100 })).attach('image', square, 'square.png').expect(400);
    expect(await files()).toEqual(before);
    const replacement = await admin.put(`${base}/${created.body.id}/assets`).field('crop', crop).attach('image', square, 'square.png').expect(200);
    remember(replacement.body);
    expect(await sharp(await readFile(path.join(env.uploadDir, path.basename(replacement.body.staticUrl)))).metadata()).toMatchObject({ width: 200, height: 100 });
  });

  it('稱號可命名與改名，商城及會員列表同步名稱，拒絕空白與過長名稱', async () => {
    const admin = await login();
    const created = await admin.post(base).field('name', '  星際冠軍  ').attach('image', png, 'title.png').expect(201);
    remember(created.body);
    expect(created.body.name).toBe('星際冠軍');
    const url = `${base}/${created.body.id}`;
    for (const name of ['', '  ', '字'.repeat(41)]) {
      await admin.patch(url).send({ name }).expect(400);
      await admin.post(base).field('name', name).attach('image', png, 'title.png').expect(400);
    }
    const receiver = await player('稱號命名收件人');
    await admin.put(`${url}/recipients/${receiver.id}`).expect(200);
    await admin.patch(url).send({ name: '銀河冠軍' }).expect(200);
    const listed = await admin.get(base).expect(200);
    expect(listed.body.find((title: { id: string }) => title.id === created.body.id).name).toBe('銀河冠軍');
    const choices = await admin.get('/api/staff/product-decorations').expect(200);
    expect(choices.body.titles.find((title: { id: string }) => title.id === created.body.id).name).toBe('銀河冠軍');
    const me = await receiver.agent.get('/api/members/me').expect(200);
    expect(me.body.customTitles.find((title: { id: string }) => title.id === created.body.id).name).toBe('銀河冠軍');
    const desk = await login('staff');
    await desk.patch(url).send({ name: '不能改名' }).expect(403);
  });

  it('只有管理員可以建立，而且必須上傳稱號圖片', async () => {
    await request(app).get(base).expect(401);
    await request(app).post(base).attach('image', png, 'title.png').expect(401);
    for (const role of ['staff', 'referee']) {
      const agent = await login(role);
      await agent.get(base).expect(403);
      await agent.post(base).attach('image', png, 'title.png').expect(403);
    }
    const admin = await login();
    expect((await admin.get(base)).body).toEqual([]);
    await admin.post(base).expect(400);
    await admin.post(base).field('name', '開幕紀念').field('category', 'placing').field('tier', '3').expect(400);
    const created = await admin.post(base).attach('image', png, 'title.png').expect(201);
    remember(created.body);
    expect(created.body).toMatchObject({ enabled: true, animatedUrl: null });
    expect(created.body.name).toBe('自訂稱號');
    expect(created.body).not.toHaveProperty('category');
    expect(created.body).not.toHaveProperty('tier');
    expect(created.body.staticUrl).toMatch(/\.png$/);
    expect(created.body.id).toMatch(/^title-/);
    await admin.patch(`${base}/missing`).send({ enabled: false }).expect(404);
    await admin.patch(`${base}/${created.body.id}`).send({ category: 'placing' }).expect(400);
  });

  it('可停用、上傳橫向 GIF 並產生靜態圖、換圖，不合格圖片不留檔', async () => {
    const admin = await login();
    const created = await admin.post(base).attach('image', png, 'title.png').expect(201);
    remember(created.body);
    const id = created.body.id as string;
    const paused = await admin.patch(`${base}/${id}`).send({ enabled: false }).expect(200);
    expect(paused.body.enabled).toBe(false);
    const beforeFiles = await files();
    await admin.put(`${base}/${id}/assets`).expect(400);
    await admin.put(`${base}/${id}/assets`).attach('image', Buffer.from('not-an-image'), 'line.png').expect(400);
    const jpeg = await sharp(png).jpeg().toBuffer();
    await admin.put(`${base}/${id}/assets`).attach('image', jpeg, 'line.png').expect(400);
    await admin.put(`${base}/${id}/assets`).attach('image', portrait, 'line.png').expect(400);
    const square = await sharp({ create: { width: 64, height: 64, channels: 4, background: 'red' } }).png().toBuffer();
    await admin.put(`${base}/${id}/assets`).attach('image', square, 'line.png').expect(400);
    expect(await files()).toEqual(beforeFiles);

    const first = await admin.put(`${base}/${id}/assets`).attach('image', gif, 'name.gif').expect(200);
    remember(first.body);
    expect(first.body.animatedUrl).toMatch(/\.gif$/);
    expect(first.body.enabled).toBe(false);
    const generated = await readFile(path.join(env.uploadDir, path.basename(first.body.staticUrl)));
    const original = await sharp(gif, { page: 0, pages: 1 }).ensureAlpha().raw().toBuffer();
    expect(await sharp(generated).ensureAlpha().raw().toBuffer()).toEqual(original);
    await expect(readFile(path.join(env.uploadDir, path.basename(created.body.staticUrl)))).rejects.toThrow();
    const second = await admin.put(`${base}/${id}/assets`).attach('image', webp, 'name.webp').expect(200);
    remember(second.body);
    expect(second.body.animatedUrl).toBeNull();
    expect(second.body.staticUrl).toMatch(/\.webp$/);
    for (const url of [first.body.staticUrl, first.body.animatedUrl]) {
      await expect(readFile(path.join(env.uploadDir, path.basename(url)))).rejects.toThrow();
    }
  });

  it('建立失敗與稽核失敗都不留下稱號或檔案', async () => {
    const admin = await login();
    const beforeFiles = await files();
    await admin.post(base).attach('image', portrait, 'line.png').expect(400);
    expect(await files()).toEqual(beforeFiles);
    const audit = vi.spyOn(auditService, 'writeAudit').mockRejectedValueOnce(new Error('create audit failure'));
    try {
      await admin.post(base).attach('image', gif, 'name.gif').expect(500);
      expect(await files()).toEqual(beforeFiles);
      expect((await admin.get(base)).body).toEqual([]);
    } finally { audit.mockRestore(); }
  });
});

describe('發送與配戴', () => {
  it('發送不自動配戴，只有收件者可以配戴，個人頁與排名一致；停用及收回立即生效', async () => {
    const admin = await login();
    const created = await admin.post(base).attach('image', png, 'line.png').expect(201);
    remember(created.body);
    const title = created.body as { id: string; staticUrl: string };
    const receiver = await player('稱號收件人');
    const other = await player('稱號非收件人');
    const recipients = `${base}/${title.id}/recipients`;
    await request(app).put('/api/members/me/title').send({ titleId: title.id }).expect(401);
    await other.agent.put('/api/members/me/title').send({ titleId: title.id }).expect(400);
    await receiver.agent.put('/api/members/me/title').send({ titleId: 'events-1' }).expect(400);
    for (const role of ['staff', 'referee']) {
      const agent = await login(role);
      await agent.put(`${recipients}/${receiver.id}`).expect(403);
    }
    await admin.put(`${recipients}/99999999`).expect(404);
    const disabled = await admin.patch(`${base}/${title.id}`).send({ enabled: false }).expect(200);
    expect(disabled.body.enabled).toBe(false);
    await admin.put(`${recipients}/${receiver.id}`).expect(400);
    await admin.patch(`${base}/${title.id}`).send({ enabled: true }).expect(200);
    await admin.put(`${recipients}/${receiver.id}`).expect(200);
    const duplicate = await admin.put(`${recipients}/${receiver.id}`).expect(200);
    expect(duplicate.body).toHaveLength(1);
    expect(duplicate.body[0]).toMatchObject({ userId: receiver.id, memberNo: receiver.memberNo });
    let me = (await receiver.agent.get('/api/members/me')).body;
    expect(me.equippedDecorationTitleId).toBeNull();
    expect(me.decorationTitle).toBeNull();
    expect(me.customTitles.map((row: { id: string }) => row.id)).toEqual([title.id]);
    expect((await other.agent.get('/api/members/me')).body.customTitles).toEqual([]);
    expect(await db.select().from(userTitles).where(eq(userTitles.titleId, title.id))).toEqual([]);
    const board = await receiver.agent.get('/api/dojo/titles').expect(200);
    expect(board.body.titles.filter((row: { category: string }) => row.category !== 'season')).toHaveLength(TITLES.length);
    expect(board.body.titles.some((row: { id: string }) => row.id === title.id)).toBe(false);

    const achievement = TITLES.find((row) => row.id !== 'captain')!;
    await db.insert(userTitles).values({ userId: receiver.id, titleId: achievement.id, unlockedAt: new Date() });
    await receiver.agent.put('/api/members/me/title').send({ titleId: achievement.id }).expect(200);
    me = (await receiver.agent.put('/api/members/me/title').send({ titleId: title.id }).expect(200)).body;
    expect(me.equippedDecorationTitleId).toBe(title.id);
    expect(me.equippedTitleId).toBe(achievement.id);
    expect(me.title).toMatchObject({ id: achievement.id, name: achievement.name });
    expect(me.decorationTitle).toEqual({ id: title.id, image: { staticUrl: title.staticUrl, animatedUrl: null } });
    const [season] = await db.insert(seasons).values({ name: '稱號排名測試', startsAt: new Date(Date.now() - 10000), endsAt: new Date(Date.now() + 86400000) }).returning();
    await admin.post(`/api/staff/seasons/${season!.id}/points`).send({ userId: receiver.id, delta: 1, reason: '測試', applyToTeam: false }).expect(201);
    expect((await request(app).get(`/api/dojo/players/${receiver.id}`)).body.decorationTitle).toEqual(me.decorationTitle);
    const ranking = await request(app).get(`/api/dojo/rankings?season=${season!.id}`).expect(200);
    expect(ranking.body.find((row: { userId: number }) => row.userId === receiver.id).decorationTitle).toEqual(me.decorationTitle);

    await admin.patch(`${base}/${title.id}`).send({ enabled: false }).expect(200);
    me = (await receiver.agent.get('/api/members/me')).body;
    expect(me.decorationTitle).toBeNull();
    expect(me.equippedDecorationTitleId).toBe(title.id);
    expect(me.customTitles[0].enabled).toBe(false);
    expect((await request(app).get(`/api/dojo/players/${receiver.id}`)).body.decorationTitle).toBeNull();
    await receiver.agent.put('/api/members/me/title').send({ titleId: title.id }).expect(400);
    await admin.patch(`${base}/${title.id}`).send({ enabled: true }).expect(200);
    expect((await request(app).get(`/api/dojo/players/${receiver.id}`)).body.decorationTitle).toEqual({ id: title.id, image: { staticUrl: title.staticUrl, animatedUrl: null } });

    await admin.delete(`${recipients}/${receiver.id}`).expect(200);
    me = (await receiver.agent.get('/api/members/me')).body;
    expect(me.customTitles).toEqual([]);
    expect(me.equippedDecorationTitleId).toBeNull();
    expect(me.decorationTitle).toBeNull();
    await receiver.agent.put('/api/members/me/title').send({ titleId: title.id }).expect(400);
    const audit = await db.execute(sql`select action from audit_logs where entity_id = ${title.id} and action in ('custom-title.grant', 'custom-title.revoke')`);
    expect(audit.rows.map((row) => row.action).sort()).toEqual(['custom-title.grant', 'custom-title.revoke']);
  });

  it('取下與收回並行都不會留下未授權稱號，發送稽核失敗會回滾', async () => {
    const admin = await login();
    const created = await admin.post(base).attach('image', png, 'title.png').expect(201);
    remember(created.body);
    const titleId = created.body.id as string;
    const receiver = await player('稱號切換測試');
    const recipient = `${base}/${titleId}/recipients/${receiver.id}`;
    await admin.put(recipient).expect(200);
    await receiver.agent.put('/api/members/me/title').send({ titleId }).expect(200);
    const removed = await receiver.agent.put('/api/members/me/title').send({ titleId: null, slot: 'decoration' }).expect(200);
    expect(removed.body.decorationTitle).toBeNull();
    expect(removed.body.equippedDecorationTitleId).toBeNull();
    expect(removed.body.customTitles).toHaveLength(1);
    await receiver.agent.put('/api/members/me/title').send({ titleId }).expect(200);
    await Promise.all([
      admin.delete(recipient).expect(200),
      receiver.agent.put('/api/members/me/title').send({ titleId }),
    ]);
    const me = await receiver.agent.get('/api/members/me').expect(200);
    expect(me.body.equippedDecorationTitleId).toBeNull();
    expect(me.body.decorationTitle).toBeNull();
    expect(me.body.customTitles).toEqual([]);

    const grantAudit = vi.spyOn(auditService, 'writeAudit').mockRejectedValueOnce(new Error('grant audit failure'));
    try {
      await admin.put(recipient).expect(500);
      expect((await receiver.agent.get('/api/members/me')).body.customTitles).toEqual([]);
    } finally { grantAudit.mockRestore(); }
  });
});

 it('刪除稱號會收回會員持有、清除配戴及圖片，且不可再次操作', async () => {
    const admin = await login();
    const { body: decoration } = await admin.post(base).attach('image', gif, 'decoration.gif').expect(201);
    remember(decoration);
    const receiver = await player('刪除稱號測試');
    const target = `${base}/${decoration.id}`;
    await request(app).delete(target).expect(401);
    await (await login('staff')).delete(target).expect(403);
    await admin.put(`${target}/recipients/${receiver.id}`).expect(200);
    await receiver.agent.put('/api/members/me/title').send({ titleId: decoration.id }).expect(200);
    await admin.delete(target).expect(200);
    expect((await admin.get(base).expect(200)).body.some((row: { id: string }) => row.id === decoration.id)).toBe(false);
    const me = (await receiver.agent.get('/api/members/me').expect(200)).body;
    expect(me.equippedDecorationTitleId).toBeNull();
    expect(me.customTitles.some((row: { id: string }) => row.id === decoration.id)).toBe(false);
    await admin.delete(target).expect(404);
    await admin.put(`${target}/recipients/${receiver.id}`).expect(404);
    await receiver.agent.put('/api/members/me/title').send({ titleId: decoration.id }).expect(400);
    for (const url of [decoration.staticUrl, decoration.animatedUrl].filter(Boolean)) {
      await expect(readFile(path.join(env.uploadDir, path.basename(url)))).rejects.toThrow();
    }
 });
