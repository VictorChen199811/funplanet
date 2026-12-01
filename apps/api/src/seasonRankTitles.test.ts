import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { hashPassword } from './auth/crypto.js';
import { db, pool } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { notifications, seasons, staffAccounts, teams, users, userTitles } from './db/schema.js';
import { moveToTeam } from './services/members.js';
import { awardEndedSeasonRankTitles } from './services/seasonRankTitles.js';

const app = createApp();
const password = 'season-rank-title-password';

beforeAll(async () => {
  await runMigrations(db);
});
beforeEach(async () => {
  await db.execute(sql`truncate user_titles, notifications, season_point_adjustments, team_point_adjustments, audit_logs, sessions, oauth_accounts, users, teams, seasons, staff_accounts restart identity cascade`);
  await db.insert(staffAccounts).values({ username: 'admin', displayName: 'admin', role: 'admin', passwordHash: await hashPassword(password), mustChangePassword: false });
});
afterAll(async () => {
  await db.execute(sql`truncate user_titles, notifications, users, teams, seasons, staff_accounts cascade`);
  await pool.end();
});

async function member(name: string, teamId: number) {
  const agent = request.agent(app);
  await agent.post('/api/members/dev-login').send({ name }).expect(200);
  const me = await agent.get('/api/members/me').expect(200);
  await moveToTeam(db, me.body.id, teamId);
  return { agent, id: me.body.id as number };
}

describe('賽季結束發放前三名稱號', () => {
  it('個人前三與戰隊前三的出力隊員各取得一次，名稱用賽季簡稱', async () => {
    const [gold, silver, bronze, fourth] = await db.insert(teams).values([{ name: '金隊' }, { name: '銀隊' }, { name: '銅隊' }, { name: '第四隊' }]).returning();
    const [season] = await db.insert(seasons).values({ name: '第二屆積分榮譽戰', startsAt: new Date(Date.now() - 30 * 86400000), endsAt: new Date(Date.now() + 86400000) }).returning();
    const featured = await member('特別展示', gold!.id);
    const leaver = await member('離隊功臣', gold!.id);
    const latecomer = await member('最後才加入', gold!.id);
    const ace = await member('第四隊王牌', fourth!.id);
    const runner = await member('銀隊隊員', silver!.id);
    const third = await member('銅隊隊員', bronze!.id);

    const admin = request.agent(app);
    await admin.post('/api/staff/auth/login').send({ username: 'admin', password }).expect(200);
    for (const [userId, delta] of [[featured.id, 30], [ace.id, 25], [runner.id, 20], [third.id, 10], [leaver.id, 5]] as const) {
      await admin.post(`/api/staff/seasons/${season!.id}/points`).send({ userId, delta, reason: '補登', applyToTeam: true }).expect(201);
    }
    // 特別展示（第 0 名）不算名次；離隊的人仍算替金隊出過力
    await db.update(seasons).set({ rankZeroUserId: featured.id }).where(eq(seasons.id, season!.id));
    await db.update(users).set({ teamId: null }).where(eq(users.id, leaver.id));
    const saved = await admin.patch(`/api/staff/seasons/${season!.id}`).send({ titleShortName: ' 榮譽戰Ⅱ ' }).expect(200);
    expect(saved.body.titleShortName).toBe('榮譽戰Ⅱ');

    // 賽季還沒結束不發
    expect(await awardEndedSeasonRankTitles()).toBe(0);
    await db.update(seasons).set({ endsAt: new Date(Date.now() - 1000) }).where(eq(seasons.id, season!.id));
    expect(await awardEndedSeasonRankTitles()).toBe(1);
    expect(await awardEndedSeasonRankTitles()).toBe(0);

    const rows = await db.select().from(userTitles);
    const held = (id: number) => rows.filter((row) => row.userId === id && /-[pt]\d$/.test(row.titleId)).map((row) => row.titleId).sort();
    const id = (suffix: string) => `season-${season!.id}-${suffix}`;
    expect(held(featured.id)).toEqual([id('t1')]);
    expect(held(ace.id)).toEqual([id('p1'), id('t2')]);
    expect(held(runner.id)).toEqual([id('p2'), id('t3')]);
    expect(held(third.id)).toEqual([id('p3')]);
    expect(held(leaver.id)).toEqual([id('t1')]);
    expect(held(latecomer.id)).toEqual([]);
    const [ended] = await db.select({ endsAt: seasons.endsAt }).from(seasons).where(eq(seasons.id, season!.id));
    expect(rows.find((row) => row.titleId === id('p1'))!.unlockedAt).toEqual(ended!.endsAt);

    const notes = await db.select().from(notifications).where(eq(notifications.userId, ace.id));
    expect(notes.filter((n) => n.title === '取得新稱號').map((n) => n.body)).toContainEqual(expect.stringContaining('「榮譽戰Ⅱ 冠軍」「榮譽戰Ⅱ 戰隊亞軍」'));

    const board = await ace.agent.get('/api/dojo/titles').expect(200);
    const titles = board.body.titles as { id: string; name: string; tier: number; unlocked: boolean }[];
    expect(titles.find((t) => t.id === id('p1'))).toMatchObject({ name: '榮譽戰Ⅱ 冠軍', tier: 5, unlocked: true });
    expect(titles.find((t) => t.id === id('t3'))).toMatchObject({ name: '榮譽戰Ⅱ 戰隊季軍', tier: 4, unlocked: false });
    expect(titles.find((t) => t.id === id('1'))).toMatchObject({ name: '榮譽戰Ⅱ Lv.1' });

    const worn = await ace.agent.put('/api/members/me/title').send({ titleId: id('p1') }).expect(200);
    expect(worn.body.title).toEqual({ id: id('p1'), name: '榮譽戰Ⅱ 冠軍', category: 'season', tier: 5 });
    await latecomer.agent.put('/api/members/me/title').send({ titleId: id('t1') }).expect(400);
    await ace.agent.put('/api/members/me/title-frame').send({ titleId: id('p1') }).expect(400);

    // 簡稱清空就改回賽季名稱
    await admin.patch(`/api/staff/seasons/${season!.id}`).send({ titleShortName: '' }).expect(200);
    expect((await ace.agent.get('/api/members/me').expect(200)).body.title.name).toBe('第二屆積分榮譽戰 冠軍');
  });
});
