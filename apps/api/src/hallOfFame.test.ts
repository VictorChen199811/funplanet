import { access, unlink } from 'node:fs/promises';
import path from 'node:path';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { hashPassword } from './auth/crypto.js';
import { db, pool } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { entries, events, hallOfFameEntries, hallOfFameFrames, hallOfFameSettings, seasons, staffAccounts, teams, users, venues } from './db/schema.js';
import { env } from './env.js';
import { moveToTeam } from './services/members.js';
/** 測試用：直接把選手放進戰隊（正式流程要隊長核准），回傳最新的 /me */
async function joinTeam(agent: ReturnType<typeof request.agent>, teamId: number) {
  const me = await agent.get('/api/members/me').expect(200);
  await moveToTeam(db, me.body.id, teamId);
  return agent.get('/api/members/me').expect(200);
}


const app = createApp();
const password = 'hall-of-fame-password';
let landscape: Buffer;
let tiny: Buffer;
let frameGif: Buffer;

const reset = sql`truncate hall_of_fame_entries, hall_of_fame_frames, hall_of_fame_settings, entries, events, season_point_adjustments, team_point_adjustments, audit_logs, sessions, oauth_accounts, users, teams, seasons, venues, staff_accounts restart identity cascade`;

/** 測試寫進上傳目錄的檔案，結束後刪掉 */
async function uploadedFiles() {
  const [entryRows, frameRows, settingRows] = await Promise.all([
    db.select().from(hallOfFameEntries),
    db.select().from(hallOfFameFrames),
    db.select().from(hallOfFameSettings),
  ]);
  return [
    ...entryRows.flatMap((row) => [row.photoPath, ...Object.values(row.placementPhotos)]),
    ...frameRows.flatMap((row) => [row.staticPath, row.animatedPath]),
    ...settingRows.map((row) => row.backgroundPath),
  ].filter((file): file is string => Boolean(file));
}

beforeAll(async () => {
  await runMigrations(db);
  landscape = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#335' } }).jpeg().toBuffer();
  tiny = await sharp({ create: { width: 200, height: 200, channels: 3, background: '#335' } }).png().toBuffer();
  // 中央透明的方框；兩格顏色不同才不會被合併成一格
  const cell = (color: string) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect x="20" y="20" width="260" height="260" fill="none" stroke="${color}" stroke-width="40"/></svg>`)).png().toBuffer();
  frameGif = await sharp([await cell('#f0c850'), await cell('#5ac850')], { join: { animated: true } }).gif({ delay: [100, 100] }).toBuffer();
});
beforeEach(async () => {
  await db.execute(reset);
  await db.insert(staffAccounts).values(await Promise.all((['admin', 'staff'] as const).map(async (role) => ({ username: role, displayName: role, role, passwordHash: await hashPassword(password), mustChangePassword: false }))));
});
afterEach(async () => {
  await Promise.all((await uploadedFiles()).map((file) => unlink(path.join(env.uploadDir, file)).catch(() => {})));
});
afterAll(async () => {
  await db.execute(reset);
  await pool.end();
});

async function login(role = 'admin') {
  const agent = request.agent(app);
  await agent.post('/api/staff/auth/login').send({ username: role, password }).expect(200);
  return agent;
}

async function player(name: string, teamId?: number) {
  const agent = request.agent(app);
  await agent.post('/api/members/dev-login').send({ name }).expect(200);
  if (teamId) await joinTeam(agent, teamId);
  const { body } = await agent.get('/api/members/me').expect(200);
  return body.id as number;
}

const base = '/api/staff/hall-of-fame';
const draft = (overrides: Record<string, unknown> = {}) => ({
  category: 'individual',
  kind: 'major_event',
  title: '2026 夏季盃',
  achievedOn: '2026-07-20',
  eventId: null,
  seasonId: null,
  frameId: null,
  description: '',
  published: false,
  placings: [],
  ...overrides,
});

describe('名人堂', () => {
  it('只有管理員能管理', async () => {
    await request(app).get(base).expect(401);
    const staff = await login('staff');
    await staff.get(base).expect(403);
    await staff.post(base).send(draft()).expect(403);
  });

  it('建立、上傳照片後公開；前台網格顯示賽事與冠軍名稱，草稿看不到', async () => {
    const admin = await login();
    const champ = await player('小明');
    const second = await player('阿華');

    const created = await admin.post(base).send(draft({
      placings: [
        { placement: 2, people: [{ userId: second }] },
        { placement: 1, people: [{ userId: champ }] },
        { placement: 3, people: [{ name: '  路過的高手  ' }] },
      ],
    })).expect(201);
    const id = created.body.id as number;
    expect(created.body.published).toBe(false);
    expect(created.body.frameId).toBe('classic');
    expect(created.body.placings.map((p: { placement: number; people: { name: string; userId: number | null }[] }) => [p.placement, p.people[0]!.name, p.people[0]!.userId]))
      .toEqual([[1, '小明', champ], [2, '阿華', second], [3, '路過的高手', null]]);

    // 沒有照片不能公開
    const publish = { ...draft({ placings: [{ placement: 1, people: [{ userId: champ }] }] }), published: true };
    expect((await admin.put(`${base}/${id}`).send(publish).expect(400)).body.error).toContain('照片');

    // 草稿在前台看不到
    expect((await request(app).get('/api/dojo/hall-of-fame').expect(200)).body.entries).toEqual([]);
    await request(app).get(`/api/dojo/hall-of-fame/${id}`).expect(404);

    // 照片裁成正方形
    await admin.put(`${base}/${id}/photo`).attach('image', tiny, 'small.png').expect(400);
    const photo = await admin.put(`${base}/${id}/photo`).attach('image', landscape, 'team.jpg').expect(200);
    const file = path.join(env.uploadDir, path.basename(photo.body.photoUrl));
    const meta = await sharp(file).metadata();
    expect([meta.width, meta.height, meta.format]).toEqual([600, 600, 'webp']);

    // 也接受 GIF、AVIF、TIFF，一律轉成 WebP；SVG 不收
    for (const [format, name] of [['gif', 'a.gif'], ['avif', 'a.avif'], ['tiff', 'a.tiff']] as const) {
      const converted = await admin.put(`${base}/${id}/photo`).attach('image', await sharp(landscape).toFormat(format).toBuffer(), name).expect(200);
      expect((await sharp(path.join(env.uploadDir, path.basename(converted.body.photoUrl))).metadata()).format).toBe('webp');
    }
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><rect width="600" height="600"/></svg>');
    await admin.put(`${base}/${id}/photo`).attach('image', svg, 'a.svg').expect(400);

    // 公開時更新名次：只剩冠軍，亞軍、季軍被移除
    const published = await admin.put(`${base}/${id}`).send(publish).expect(200);
    expect(published.body.published).toBe(true);
    expect(published.body.placings).toHaveLength(1);

    const board = await request(app).get('/api/dojo/hall-of-fame').expect(200);
    expect(board.body.entries).toEqual([expect.objectContaining({ id, title: '2026 夏季盃', champion: '小明', frameId: 'classic' })]);
    expect(board.body.frames.map((frame: { id: string }) => frame.id)).toEqual(['classic']);
    expect((await request(app).get('/api/dojo/hall-of-fame?category=team').expect(200)).body.entries).toEqual([]);

    const detail = await request(app).get(`/api/dojo/hall-of-fame/${id}`).expect(200);
    expect(detail.body).not.toHaveProperty('published');
    expect(detail.body.placings[0].people[0]).toMatchObject({ userId: champ, name: '小明' });

    // 改名後顯示目前名字；帳號刪除後保留當時的名字
    await db.update(users).set({ displayName: '小明明' }).where(sql`${users.id} = ${champ}`);
    expect((await request(app).get(`/api/dojo/hall-of-fame/${id}`).expect(200)).body.champion).toBe('小明明');
    await db.execute(sql`delete from oauth_accounts where user_id = ${champ}`);
    await db.execute(sql`delete from sessions where user_id = ${champ}`);
    await db.delete(users).where(sql`${users.id} = ${champ}`);
    const orphan = await request(app).get(`/api/dojo/hall-of-fame/${id}`).expect(200);
    expect(orphan.body.placings[0].people[0]).toMatchObject({ userId: null, name: '小明' });

    // 公開中不能拿掉照片；刪除項目會一併刪掉照片檔
    await admin.delete(`${base}/${id}/photo`).expect(400);
    await admin.delete(`${base}/${id}`).expect(200);
    await expect(access(file)).rejects.toThrow();
  });

  it('名次獨照為選填，名次移除時一併刪除', async () => {
    const admin = await login();
    const created = await admin.post(base).send(draft({ placings: [{ placement: 1, people: [{ name: '甲' }] }, { placement: 2, people: [{ name: '乙' }] }] })).expect(201);
    const id = created.body.id as number;
    await admin.put(`${base}/${id}/placement-photos/3`).attach('image', landscape, 'c.jpg').expect(400);
    const withPhoto = await admin.put(`${base}/${id}/placement-photos/2`).attach('image', landscape, 'b.jpg').expect(200);
    const file = path.join(env.uploadDir, path.basename(withPhoto.body.placementPhotos['2']));
    await access(file);
    const updated = await admin.put(`${base}/${id}`).send(draft({ placings: [{ placement: 1, people: [{ name: '甲' }] }] })).expect(200);
    expect(updated.body.placementPhotos).toEqual({});
    await expect(access(file)).rejects.toThrow();
  });

  it('戰隊類別沒有主照片：冠亞季軍照片都選填，沒上傳時用戰隊頭像', async () => {
    const admin = await login();
    const [gold, silver] = await db.insert(teams).values([{ name: '金隊', logoPath: 'team-gold.png' }, { name: '銀隊' }]).returning();
    const placings = [{ placement: 1, teamId: gold!.id, people: [] }, { placement: 2, teamId: silver!.id, people: [] }];
    const created = await admin.post(base).send(draft({ category: 'team', placings })).expect(201);
    const id = created.body.id as number;

    expect((await admin.put(`${base}/${id}/photo`).attach('image', landscape, 'a.jpg').expect(400)).body.error).toContain('冠亞季軍');
    // 沒有照片也能公開：冠軍用戰隊頭像，亞軍沒有頭像時為 null
    await admin.put(`${base}/${id}`).send({ ...draft({ category: 'team', placings }), published: true }).expect(200);
    const board = await request(app).get('/api/dojo/hall-of-fame?category=team').expect(200);
    expect(board.body.entries[0].photoUrl).toBe('/uploads/team-gold.png');
    expect(board.body.entries[0].placements.map((item: { photoUrl: string | null }) => item.photoUrl)).toEqual(['/uploads/team-gold.png', null]);

    // 上傳後改用上傳的照片；公開中也能移除，退回戰隊頭像
    const champ = await admin.put(`${base}/${id}/placement-photos/1`).attach('image', landscape, 'c.jpg').expect(200);
    expect(champ.body.photoUrl).toBe(champ.body.placementPhotos['1']);
    expect(champ.body.placements[0].photoUrl).toBe(champ.body.placementPhotos['1']);
    const removed = await admin.delete(`${base}/${id}/placement-photos/1`).expect(200);
    expect(removed.body.photoUrl).toBe('/uploads/team-gold.png');
  });

  it('個人與戰隊類別的名次檢查', async () => {
    const admin = await login();
    const [team] = await db.insert(teams).values({ name: '星河戰隊' }).returning();
    await admin.post(base).send(draft({ placings: [{ placement: 1, teamId: team!.id, people: [{ name: '甲' }] }] })).expect(400);
    await admin.post(base).send(draft({ placings: [{ placement: 1, people: [{ name: '甲' }, { name: '乙' }] }] })).expect(400);
    await admin.post(base).send(draft({ placings: [{ placement: 1, people: [{ name: '   ' }] }] })).expect(400);
    await admin.post(base).send(draft({ placings: [{ placement: 1, people: [{ userId: 9999 }] }] })).expect(400);
    await admin.post(base).send(draft({ category: 'team', placings: [{ placement: 1, people: [] }] })).expect(400);
    // 戰隊收錄全隊，不再限 8 位
    const twelve = Array.from({ length: 12 }, (_, i) => ({ name: `隊員${i + 1}` }));
    const whole = await admin.post(base).send(draft({ category: 'team', placings: [{ placement: 1, teamId: team!.id, people: twelve }] })).expect(201);
    expect(whole.body.placings[0].people).toHaveLength(12);
    await admin.post(base).send(draft({ frameId: 'nope' })).expect(400);

    const created = await admin.post(base).send(draft({
      category: 'team',
      kind: 'season_champion',
      placings: [{ placement: 1, teamId: team!.id, people: [{ name: '隊長' }] }, { placement: 2, teamName: '已解散的隊', people: [] }],
    })).expect(201);
    expect(created.body.champion).toBe('星河戰隊');
    expect(created.body.placings[1].team).toEqual({ id: null, name: '已解散的隊', logoUrl: null });
    // 戰隊類別每個名次一頁
    expect(created.body.placements).toEqual([
      { placement: 1, teamName: '星河戰隊', photoUrl: null },
      { placement: 2, teamName: '已解散的隊', photoUrl: null },
    ]);
  });

  it('從賽事帶入個人前三名（買命取最好名次），從賽季帶入戰隊前三名', async () => {
    const admin = await login();
    const [gold, silver] = await db.insert(teams).values([{ name: '金隊' }, { name: '銀隊' }]).returning();
    const a = await player('甲', gold!.id);
    const b = await player('乙', silver!.id);
    const c = await player('丙');
    const d = await player('丁');
    await db.insert(venues).values({ id: 'main', name: '道館' });
    const [season] = await db.insert(seasons).values({ name: '2026 冬季', startsAt: new Date('2026-01-01T00:00:00Z'), endsAt: new Date('2026-03-31T15:00:00Z') }).returning();
    const [event] = await db.insert(events).values({ name: '64 強大賽', venueId: 'main', seasonId: season!.id, startsAt: new Date('2026-02-14T06:00:00Z'), state: 'finished' }).returning();
    await db.insert(entries).values([
      { eventId: event!.id, userId: a, life: 1, status: 'confirmed', finalRank: 5, points: 1 },
      { eventId: event!.id, userId: a, life: 2, status: 'confirmed', finalRank: 1, points: 10 },
      { eventId: event!.id, userId: b, status: 'confirmed', finalRank: 2, points: 6 },
      { eventId: event!.id, userId: c, status: 'confirmed', finalRank: 3, points: 3 },
      { eventId: event!.id, userId: d, status: 'confirmed', finalRank: 4, points: 2 },
    ]);
    const individual = await admin.get(`/api/staff/hall-of-fame-prefill?category=individual&eventId=${event!.id}`).expect(200);
    expect(individual.body).toMatchObject({ title: '64 強大賽', achievedOn: '2026-02-14', participants: 4 });
    expect(individual.body.placings.map((p: { placement: number; people: { name: string }[] }) => [p.placement, p.people[0]!.name])).toEqual([[1, '甲'], [2, '乙'], [3, '丙']]);

    for (const [userId, delta] of [[a, 30], [b, 20]] as const) {
      await admin.post(`/api/staff/seasons/${season!.id}/points`).send({ userId, delta, reason: '補登', applyToTeam: true }).expect(201);
    }
    const team = await admin.get(`/api/staff/hall-of-fame-prefill?category=team&seasonId=${season!.id}`).expect(200);
    expect(team.body.achievedOn).toBe('2026-03-31');
    expect(team.body.placings.map((p: { placement: number; team: { name: string } }) => [p.placement, p.team.name])).toEqual([[1, '金隊'], [2, '銀隊']]);
    expect(team.body.placings[0].people.map((person: { name: string }) => person.name)).toContain('甲');

    await admin.get('/api/staff/hall-of-fame-prefill?category=team').expect(400);
  });

  it('未歸屬賽季的賽事：可以列出、帶入個人前三名並收錄；戰隊類別無法帶入', async () => {
    const admin = await login();
    const a = await player('甲');
    await db.insert(venues).values({ id: 'main', name: '道館' });
    const [season] = await db.insert(seasons).values({ name: '2026 冬季', startsAt: new Date('2026-01-01T00:00:00Z'), endsAt: new Date('2026-03-31T15:00:00Z') }).returning();
    const [, loose] = await db.insert(events).values([
      { name: '賽季賽', venueId: 'main', seasonId: season!.id, startsAt: new Date('2026-02-14T06:00:00Z'), state: 'finished' },
      { name: '邀請賽', venueId: 'main', seasonId: null, startsAt: new Date('2026-05-01T06:00:00Z'), state: 'finished' },
    ]).returning();
    await db.insert(entries).values({ eventId: loose!.id, userId: a, status: 'confirmed', finalRank: 1, points: 0 });

    const list = await admin.get('/api/staff/events?season=none').expect(200);
    expect(list.body.map((event: { name: string }) => event.name)).toEqual(['邀請賽']);

    const prefill = await admin.get(`/api/staff/hall-of-fame-prefill?category=individual&eventId=${loose!.id}`).expect(200);
    expect(prefill.body.placings.map((p: { people: { name: string }[] }) => p.people[0]!.name)).toEqual(['甲']);
    await admin.get(`/api/staff/hall-of-fame-prefill?category=team&eventId=${loose!.id}`).expect(400);

    const created = await admin
      .post('/api/staff/hall-of-fame')
      .send({ category: 'individual', kind: 'major_event', title: '邀請賽', achievedOn: '2026-05-01', eventId: loose!.id, seasonId: null, published: false, placings: [{ placement: 1, people: [{ userId: a }] }] })
      .expect(201);
    expect(created.body).toMatchObject({ event: { id: loose!.id }, season: null });
  });

  it('戰隊帶入全隊（隊長在前，其餘依貢獻度），標出貢獻度前三名；隊長與名次不能重複', async () => {
    const admin = await login();
    const [team] = await db.insert(teams).values({ name: '星河戰隊' }).returning();
    const members: number[] = [];
    for (let i = 1; i <= 10; i++) members.push(await player(`隊員${i}`, team!.id));
    const [season] = await db.insert(seasons).values({ name: '2026 冬季', startsAt: new Date('2026-01-01T00:00:00Z'), endsAt: new Date('2026-03-31T15:00:00Z') }).returning();
    // 貢獻度：隊員1 最高，隊員10 最低；隊長是貢獻第 2 名的隊員2
    for (const [index, userId] of members.entries()) {
      await admin.post(`/api/staff/seasons/${season!.id}/points`).send({ userId, delta: 100 - index * 10, reason: '補登', applyToTeam: true }).expect(201);
    }
    await db.update(teams).set({ captainUserId: members[1] }).where(eq(teams.id, team!.id));

    const prefill = await admin.get(`/api/staff/hall-of-fame-prefill?category=team&seasonId=${season!.id}`).expect(200);
    const people = prefill.body.placings[0].people as { name: string; captain: boolean; contributionRank: number | null }[];
    expect(people.map((person) => person.name)).toEqual(['隊員2', '隊員1', '隊員3', '隊員4', '隊員5', '隊員6', '隊員7', '隊員8', '隊員9', '隊員10']);
    expect(people.map((person) => [person.captain, person.contributionRank])).toEqual([
      [true, 2], [false, 1], [false, 3], [false, null], [false, null], [false, null], [false, null], [false, null], [false, null], [false, null],
    ]);

    // 存回去後保留標記
    const placing = (list: { name: string; captain?: boolean; contributionRank?: number | null }[]) => draft({ category: 'team', placings: [{ placement: 1, teamId: team!.id, people: list }] });
    const saved = await admin.post(base).send(placing([{ name: '甲', captain: true }, { name: '乙', contributionRank: 1 }])).expect(201);
    expect(saved.body.placings[0].people.map((person: { captain: boolean; contributionRank: number | null }) => [person.captain, person.contributionRank])).toEqual([[true, null], [false, 1]]);
    await admin.post(base).send(placing([{ name: '甲', captain: true }, { name: '乙', captain: true }])).expect(400);
    await admin.post(base).send(placing([{ name: '甲', contributionRank: 1 }, { name: '乙', contributionRank: 1 }])).expect(400);
    await admin.post(base).send(placing([{ name: '甲', contributionRank: 4 }])).expect(400);
    await admin.post(base).send(draft({ placings: [{ placement: 1, people: [{ name: '甲', captain: true }] }] })).expect(400);
  });

  it('外框可換圖（需正方形透明圖）與還原；背景可上傳與移除', async () => {
    const admin = await login();
    await admin.put('/api/staff/hall-of-fame-frames/classic/assets').attach('image', landscape, 'x.jpg').expect(400);
    const custom = await admin.put('/api/staff/hall-of-fame-frames/classic/assets').attach('image', frameGif, 'frame.gif').expect(200);
    expect(custom.body).toMatchObject({ id: 'classic', custom: true, shape: 'square' });
    expect(custom.body.animatedUrl).toMatch(/^\/uploads\/hofframe-.+\.gif$/);
    const file = path.join(env.uploadDir, path.basename(custom.body.staticUrl));
    await access(file);
    const reset = await admin.delete('/api/staff/hall-of-fame-frames/classic/assets').expect(200);
    expect(reset.body).toMatchObject({ custom: false, shape: 'chamfer', staticUrl: '/hall-of-fame/classic/frame.png' });
    await expect(access(file)).rejects.toThrow();
    await admin.put('/api/staff/hall-of-fame-frames/nope/assets').attach('image', frameGif, 'frame.gif').expect(404);

    const background = await admin.put('/api/staff/hall-of-fame-background').attach('image', landscape, 'bg.jpg').expect(200);
    expect(background.body.url).toMatch(/^\/uploads\/hofbg-.+\.webp$/);
    expect((await request(app).get('/api/dojo/hall-of-fame').expect(200)).body.backgroundUrl).toBe(background.body.url);
    await admin.delete('/api/staff/hall-of-fame-background').expect(200);
    expect((await request(app).get('/api/dojo/hall-of-fame').expect(200)).body.backgroundUrl).toBeNull();
  });
});
