import * as auditService from './services/audit.js';
import { readFile, readdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { BUILTIN_AVATAR_FRAMES, resolveAvatarFrame } from '@funplanet/shared';
import { sql } from 'drizzle-orm';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import { hashPassword } from './auth/crypto.js';
import { db, pool } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { staffAccounts, seasons } from './db/schema.js';
import { env } from './env.js';

const app = createApp();
const password = 'frame-test-password';
let png: Buffer;
let gif: Buffer;
let webp: Buffer;
beforeAll(async () => {
  await runMigrations(db);
  png = await sharp({ create: { width: 32, height: 32, channels: 4, background: '#00000000' } }).png().toBuffer();
  webp = await sharp(png).webp().toBuffer();
  gif = await readFile(new URL('../../web/public/team-frames/gold/frame.gif', import.meta.url));
});
beforeEach(async () => {
  await db.execute(sql`truncate avatar_frames, audit_logs, sessions, staff_accounts restart identity cascade`);
  await db.insert(staffAccounts).values(await Promise.all((['admin', 'staff', 'referee'] as const).map(async (role) => ({ username: role, displayName: role, role, passwordHash: await hashPassword(password), mustChangePassword: false }))));
});
afterAll(async () => { await db.execute(sql`truncate avatar_frames cascade`); await pool.end(); });
async function login(role = 'admin') {
  const agent = request.agent(app);
  await agent.post('/api/staff/auth/login').send({ username: role, password }).expect(200);
  return agent;
}
const base = '/api/staff/avatar-frames';
const asset = `${base}/captain/assets`;
const files = async () => (await readdir(env.uploadDir).catch(() => [])).filter((name) => name.startsWith('frame-')).sort();

const customFiles: string[] = [];
afterEach(async () => {
  await Promise.all(customFiles.splice(0).map((file) => unlink(file).catch(() => {})));
});
async function customFrame(admin: Awaited<ReturnType<typeof login>>) {
  const response = await admin.post(base).field('name', '活動限定框').attach('image', gif, 'frame.gif').expect(201);
  customFiles.push(...[response.body.staticUrl, response.body.animatedUrl].filter(Boolean).map((url) => path.join(env.uploadDir, path.basename(url))));
  return response.body as { id: string; name: string; staticUrl: string; animatedUrl: string };
}
async function player(name: string) {
  const agent = request.agent(app);
  await agent.post('/api/members/dev-login').send({ name }).expect(200);
  const { body } = await agent.get('/api/members/me').expect(200);
  return { agent, id: body.id as number, memberNo: body.memberNo as string };
}

describe('頭像框管理', () => {
  it('內建框完整且預設啟用，管理員才能讀取或變更', async () => {
    await request(app).get(base).expect(401);
    await request(app).put(asset).attach('image', png, 'frame.png').expect(401);
    for (const role of ['staff', 'referee']) {
      const agent = await login(role);
      await agent.get(base).expect(403);
      await agent.patch(`${base}/captain`).send({ enabled: false }).expect(403);
      await agent.put(asset).attach('image', png, 'frame.png').expect(403);
      await agent.delete(asset).expect(403);
    }
    const admin = await login();
    const response = await admin.get(base).expect(200);
    expect(response.body).toHaveLength(BUILTIN_AVATAR_FRAMES.length);
    expect(response.body.every((frame: { enabled: boolean; custom: boolean }) => frame.enabled && !frame.custom)).toBe(true);
    await admin.patch(`${base}/missing`).send({ enabled: false }).expect(404);
    await admin.put(`${base}/missing/assets`).attach('image', png, 'frame.png').expect(404);
    await admin.patch(`${base}/captain`).send({ enabled: 'false' }).expect(400);
  });
  it('單一 GIF 自動產生靜態圖、替換靜態單圖、停用、還原與重新啟用，公開設定一致且留下稽核', async () => {
    const admin = await login();
    const first = await admin.put(asset).attach('image', gif, 'frame.gif').expect(200);
    expect(first.body).toMatchObject({ custom: true, enabled: true });
    expect(first.body.animatedUrl).toMatch(/\.gif$/);
    const generated = await readFile(path.join(env.uploadDir, path.basename(first.body.staticUrl)));
    const original = await sharp(gif, { page: 0, pages: 1 }).ensureAlpha().raw().toBuffer();
    expect(await sharp(generated).ensureAlpha().raw().toBuffer()).toEqual(original);
    expect((await sharp(generated).metadata()).format).toBe('png');
    expect(await readFile(path.join(env.uploadDir, path.basename(first.body.animatedUrl)))).toEqual(gif);
    const second = await admin.put(asset).attach('image', webp, 'frame.webp').expect(200);
    expect(second.body.animatedUrl).toBeNull();
    expect(second.body.staticUrl).toMatch(/\.webp$/);
    for (const url of [first.body.staticUrl, first.body.animatedUrl]) {
      await expect(readFile(path.join(env.uploadDir, path.basename(url)))).rejects.toThrow();
    }
    await admin.patch(`${base}/captain`).send({ enabled: false }).expect(200);
    const config = await request(app).get('/api/dojo/config').expect(200);
    expect(config.body.avatarFrames.find((frame: { id: string }) => frame.id === 'captain')).toMatchObject({ enabled: false, staticUrl: second.body.staticUrl });
    const restored = await admin.delete(asset).expect(200);
    expect(restored.body).toMatchObject({ enabled: false, custom: false, staticUrl: '/title-effects/captain/frame.png', animatedUrl: '/title-effects/captain/frame.webp' });
    await expect(readFile(path.join(env.uploadDir, path.basename(second.body.staticUrl)))).rejects.toThrow();
    const enabled = await admin.patch(`${base}/captain`).send({ enabled: true }).expect(200);
    expect(enabled.body.enabled).toBe(true);
    const audit = await db.execute(sql`select * from audit_logs where entity_type = 'avatar-frame'`);
    expect(audit.rows).toHaveLength(5);
  });
  it('拒絕未上傳圖片、偽裝格式、非正方形、損壞與超量圖片，失敗保留設定且不留檔', async () => {
    const admin = await login();
    const initial = await admin.get(base).expect(200);
    const beforeFiles = await files();
    await admin.put(asset).expect(400);
    await admin.put(asset).attach('image', Buffer.from('not-an-image'), 'frame.png').expect(400);
    const jpeg = await sharp(png).jpeg().toBuffer();
    await admin.put(asset).attach('image', jpeg, 'frame.png').expect(400);
    await admin.put(asset).attach('image', png.subarray(0, 40), 'frame.png').expect(400);
    const rectangle = await sharp({ create: { width: 32, height: 16, channels: 4, background: 'red' } }).png().toBuffer();
    await admin.put(asset).attach('image', rectangle, 'frame.png').expect(400);
    await admin.put(asset).attach('image', png, 'frame.png').attach('image', png, 'second.png').expect(400);
    await admin.put(asset).attach('image', Buffer.alloc(2 * 1024 * 1024 + 1), 'frame.png').expect(400);
    expect((await admin.get(base)).body).toEqual(initial.body);
    expect(await files()).toEqual(beforeFiles);
  });
  it('稽核寫入失敗時回滾設定並移除新上傳檔案', async () => {
    const admin = await login();
    const first = await admin.put(asset).attach('image', png, 'frame.png').expect(200);
    const beforeFiles = await files();
    const audit = vi.spyOn(auditService, 'writeAudit').mockRejectedValueOnce(new Error('test audit failure'));
    try {
      await admin.put(asset).attach('image', gif, 'frame.gif').expect(500);
      const current = (await admin.get(base)).body.find((frame: { id: string }) => frame.id === 'captain');
      expect(current).toEqual(first.body);
      expect(await files()).toEqual(beforeFiles);
    } finally {
      audit.mockRestore();
      await admin.delete(asset).expect(200);
    }
  });
  it('停用戰隊框回到稱號框，兩者停用則無框；重新啟用恢復戰隊框', () => {
    const frames = BUILTIN_AVATAR_FRAMES.map((frame) => ({ ...frame, enabled: true, custom: false, updatedAt: null }));
    const team = frames.find((frame) => frame.id === 'team-rank-1')!;
    const title = frames.find((frame) => frame.id === 'captain')!;
    expect(resolveAvatarFrame(frames, team.id, title.id)?.id).toBe(team.id);
    team.enabled = false;
    expect(resolveAvatarFrame(frames, team.id, title.id)?.id).toBe(title.id);
    title.enabled = false;
    expect(resolveAvatarFrame(frames, team.id, title.id)).toBeUndefined();
    team.enabled = true;
    expect(resolveAvatarFrame(frames, team.id, title.id)?.id).toBe(team.id);
  });
});

describe('自訂頭像框與發送', () => {
  it('建立、改名、更換素材，沒有內建還原；發送權限僅限管理員', async () => {
    const admin = await login();
    await admin.post(base).field('name', '缺圖片').expect(400);
    await admin.post(base).field('name', ' ').attach('image', png, 'frame.png').expect(400);
    const frame = await customFrame(admin);
    expect(frame.id).toMatch(/^custom-/);
    expect((await admin.get(base)).body.find((row: { id: string }) => row.id === frame.id)).toMatchObject({ kind: 'custom', enabled: true });
    await admin.patch(`${base}/${frame.id}`).send({ name: '紀念框' }).expect(200);
    const replaced = await admin.put(`${base}/${frame.id}/assets`).attach('image', png, 'frame.png').expect(200);
    customFiles.push(path.join(env.uploadDir, path.basename(replaced.body.staticUrl)));
    expect(replaced.body).toMatchObject({ name: '紀念框', animatedUrl: null });
    await admin.delete(`${base}/${frame.id}/assets`).expect(400);
    await admin.patch(`${base}/captain`).send({ name: '不能改' }).expect(400);
    const person = await player('自訂框權限測試');
    const recipients = `${base}/${frame.id}/recipients`;
    await request(app).post(base).field('name', '未登入').attach('image', png, 'frame.png').expect(401);
    for (const role of ['staff', 'referee']) {
      const agent = await login(role);
      await agent.post(base).field('name', '無權限').attach('image', png, 'frame.png').expect(403);
      await agent.get(recipients).expect(403);
      await agent.put(`${recipients}/${person.id}`).expect(403);
      await agent.delete(`${recipients}/${person.id}`).expect(403);
    }
    await admin.put(`${base}/captain/recipients/${person.id}`).expect(400);
    await admin.put(`${recipients}/99999999`).expect(404);
    await admin.put(`${recipients}/bad`).expect(400);
  });
  it('發送不自動配戴，只有收件者可以配戴，個人頁與排名一致；停用及收回立即生效', async () => {
    const admin = await login();
    const frame = await customFrame(admin);
    const receiver = await player('自訂框收件人');
    const other = await player('自訂框非收件人');
    const recipients = `${base}/${frame.id}/recipients`;
    await request(app).put('/api/members/me/avatar-frame').send({ frameId: frame.id }).expect(401);
    await other.agent.put('/api/members/me/avatar-frame').send({ frameId: frame.id }).expect(400);
    await receiver.agent.put('/api/members/me/avatar-frame').send({ frameId: 'captain' }).expect(400);
    await admin.put(`${recipients}/${receiver.id}`).expect(200);
    const duplicate = await admin.put(`${recipients}/${receiver.id}`).expect(200);
    expect(duplicate.body).toHaveLength(1);
    expect(duplicate.body[0]).toMatchObject({ userId: receiver.id, memberNo: receiver.memberNo });
    let me = (await receiver.agent.get('/api/members/me')).body;
    expect(me.equippedFrameId).toBeNull();
    expect(me.avatarFrames.map((row: { id: string }) => row.id)).toContain(frame.id);
    expect((await other.agent.get('/api/members/me')).body.avatarFrames).toEqual([]);
    const originalTitle = me.title;
    me = (await receiver.agent.put('/api/members/me/avatar-frame').send({ frameId: frame.id }).expect(200)).body;
    expect(me.equippedFrameId).toBe(frame.id);
    expect(me.title).toEqual(originalTitle);
    const [season] = await db.insert(seasons).values({ name: '自訂框排名測試', startsAt: new Date(Date.now() - 10000), endsAt: new Date(Date.now() + 86400000) }).returning();
    await admin.post(`/api/staff/seasons/${season!.id}/points`).send({ userId: receiver.id, delta: 1, reason: '測試', applyToTeam: false }).expect(201);
    expect((await request(app).get(`/api/dojo/players/${receiver.id}`)).body.equippedFrameId).toBe(frame.id);
    const ranking = await request(app).get(`/api/dojo/rankings?season=${season!.id}`).expect(200);
    expect(ranking.body.find((row: { userId: number }) => row.userId === receiver.id).equippedFrameId).toBe(frame.id);
    await admin.patch(`${base}/${frame.id}`).send({ enabled: false }).expect(200);
    expect((await request(app).get(`/api/dojo/players/${receiver.id}`)).body.equippedFrameId).toBeNull();
    await receiver.agent.put('/api/members/me/avatar-frame').send({ frameId: frame.id }).expect(400);
    await admin.put(`${recipients}/${other.id}`).expect(400);
    await admin.patch(`${base}/${frame.id}`).send({ enabled: true }).expect(200);
    expect((await request(app).get(`/api/dojo/players/${receiver.id}`)).body.equippedFrameId).toBe(frame.id);
    await admin.delete(`${recipients}/${receiver.id}`).expect(200);
    me = (await receiver.agent.get('/api/members/me')).body;
    expect(me.avatarFrames).toEqual([]);
    expect(me.equippedFrameId).toBeNull();
    expect((await request(app).get(`/api/dojo/players/${receiver.id}`)).body.equippedFrameId).toBeNull();
    await receiver.agent.put('/api/members/me/avatar-frame').send({ frameId: frame.id }).expect(400);
    const audit = await db.execute(sql`select action from audit_logs where entity_id = ${frame.id} and action in ('avatar-frame.grant', 'avatar-frame.revoke')`);
    expect(audit.rows.map((row) => row.action).sort()).toEqual(['avatar-frame.grant', 'avatar-frame.revoke']);
  });
  it('取下、切回原框與收回並行配戴都不會留下未授權框', async () => {
    const admin = await login();
    const frame = await customFrame(admin);
    const receiver = await player('自訂框切換測試');
    const recipient = `${base}/${frame.id}/recipients/${receiver.id}`;
    await admin.put(recipient).expect(200);
    await receiver.agent.put('/api/members/me/avatar-frame').send({ frameId: frame.id }).expect(200);
    const removed = await receiver.agent.put('/api/members/me/avatar-frame').send({ frameId: null }).expect(200);
    expect(removed.body.equippedFrameId).toBeNull();
    expect(removed.body.avatarFrames).toHaveLength(1);
    await receiver.agent.put('/api/members/me/avatar-frame').send({ frameId: frame.id }).expect(200);
    const switched = await receiver.agent.put('/api/members/me/frame').send({ teamFrame: false }).expect(200);
    expect(switched.body.equippedFrameId).toBeNull();
    await Promise.all([
      admin.delete(recipient).expect(200),
      receiver.agent.put('/api/members/me/avatar-frame').send({ frameId: frame.id }),
    ]);
    const me = await receiver.agent.get('/api/members/me').expect(200);
    expect(me.body.equippedFrameId).toBeNull();
    expect(me.body.avatarFrames).toEqual([]);
  });
  it('建立與發送的稽核失敗時完整回滾', async () => {
    const admin = await login();
    const beforeFiles = await files();
    const audit = vi.spyOn(auditService, 'writeAudit').mockRejectedValueOnce(new Error('create audit failure'));
    try {
      await admin.post(base).field('name', '不能建立').attach('image', gif, 'frame.gif').expect(500);
      expect(await files()).toEqual(beforeFiles);
      expect((await admin.get(base)).body.some((row: { kind: string }) => row.kind === 'custom')).toBe(false);
    } finally { audit.mockRestore(); }
    const frame = await customFrame(admin);
    const receiver = await player('自訂框回滾測試');
    const grantAudit = vi.spyOn(auditService, 'writeAudit').mockRejectedValueOnce(new Error('grant audit failure'));
    try {
      await admin.put(`${base}/${frame.id}/recipients/${receiver.id}`).expect(500);
      expect((await receiver.agent.get('/api/members/me')).body.avatarFrames).toEqual([]);
    } finally { grantAudit.mockRestore(); }
  });
});

 it('刪除頭像框會收回會員持有、清除配戴及圖片，且不可再次操作', async () => {
    const admin = await login();
    const decoration = await customFrame(admin);
    const receiver = await player('刪除頭像框測試');
    const target = `${base}/${decoration.id}`;
    await request(app).delete(target).expect(401);
    await (await login('staff')).delete(target).expect(403);
    await admin.put(`${target}/recipients/${receiver.id}`).expect(200);
    await receiver.agent.put('/api/members/me/avatar-frame').send({ frameId: decoration.id }).expect(200);
    await admin.delete(target).expect(200);
    expect((await admin.get(base).expect(200)).body.some((row: { id: string }) => row.id === decoration.id)).toBe(false);
    const me = (await receiver.agent.get('/api/members/me').expect(200)).body;
    expect(me.equippedFrameId).toBeNull();
    expect(me.avatarFrames.some((row: { id: string }) => row.id === decoration.id)).toBe(false);
    await admin.delete(target).expect(404);
    await admin.put(`${target}/recipients/${receiver.id}`).expect(404);
    await receiver.agent.put('/api/members/me/avatar-frame').send({ frameId: decoration.id }).expect(400);
    for (const url of [decoration.staticUrl, decoration.animatedUrl].filter(Boolean)) {
      await expect(readFile(path.join(env.uploadDir, path.basename(url)))).rejects.toThrow();
    }
 });

it('內建頭像框不可刪除', async () => {
  const admin = await login();
  await admin.delete(`${base}/captain`).expect(400);
  expect((await admin.get(base)).body.some((row: { id: string }) => row.id === 'captain')).toBe(true);
});
