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
import { rankingBars, seasons, staffAccounts, teams, userRankingBars, users } from './db/schema.js';
import { env } from './env.js';
import { awardEndedSeasonTeamBars } from './services/teamRankingBars.js';
import { moveToTeam } from './services/members.js';
/** 測試用：直接把選手放進戰隊（正式流程要隊長核准），回傳最新的 /me */
async function joinTeam(agent: ReturnType<typeof request.agent>, teamId: number) {
  const me = await agent.get('/api/members/me').expect(200);
  await moveToTeam(db, me.body.id, teamId);
  return agent.get('/api/members/me').expect(200);
}


const app = createApp();
const password = 'team-bar-award-password';
const saved: string[] = [];

beforeAll(async () => {
  await runMigrations(db);
});
beforeEach(async () => {
  await db.execute(sql`truncate ranking_bars, team_ranking_bars, season_point_adjustments, team_point_adjustments, audit_logs, sessions, oauth_accounts, users, teams, seasons, staff_accounts restart identity cascade`);
  await db.insert(staffAccounts).values({ username: 'admin', displayName: 'admin', role: 'admin', passwordHash: await hashPassword(password), mustChangePassword: false });
});
afterEach(async () => {
  const files = await db.select({ staticPath: rankingBars.staticPath, animatedPath: rankingBars.animatedPath }).from(rankingBars);
  saved.push(...files.flatMap((row) => [row.staticPath, row.animatedPath]).filter((file): file is string => Boolean(file)).map((file) => path.join(env.uploadDir, file)));
  await Promise.all(saved.splice(0).map((file) => unlink(file).catch(() => {})));
});
afterAll(async () => {
  await db.execute(sql`truncate ranking_bars, team_ranking_bars, users, teams, seasons, staff_accounts cascade`);
  await pool.end();
});

async function member(name: string, teamId: number) {
  const agent = request.agent(app);
  await agent.post('/api/members/dev-login').send({ name }).expect(200);
  const { body } = await joinTeam(agent, teamId);
  return { agent, id: body.id as number };
}

describe('賽季結束發放戰隊前三名姓名條', () => {
  it('發給季末仍在前三名戰隊的隊員，保留當季圖片，只發一次', async () => {
    const [gold, silver, bronze, fourth] = await db.insert(teams).values([{ name: '金隊' }, { name: '銀隊' }, { name: '銅隊' }, { name: '第四隊' }]).returning();
    const [season] = await db.insert(seasons).values({ name: '2026 秋季', startsAt: new Date(Date.now() - 30 * 86400000), endsAt: new Date(Date.now() + 86400000) }).returning();
    const champ = await member('金隊隊長', gold!.id);
    const champMate = await member('金隊隊員', gold!.id);
    const leaver = await member('離隊隊員', gold!.id);
    const runner = await member('銀隊隊員', silver!.id);
    const third = await member('銅隊隊員', bronze!.id);
    const outside = await member('第四隊隊員', fourth!.id);

    const admin = request.agent(app);
    await admin.post('/api/staff/auth/login').send({ username: 'admin', password }).expect(200);
    for (const [userId, delta] of [[champ.id, 30], [runner.id, 20], [third.id, 10], [outside.id, 5]] as const) {
      await admin.post(`/api/staff/seasons/${season!.id}/points`).send({ userId, delta, reason: '補登', applyToTeam: true }).expect(201);
    }
    // 冠軍換成自訂圖，季軍停用
    const gif = await sharp({ create: { width: 320, height: 80, channels: 4, background: 'gold' } }).gif().toBuffer();
    const custom = await admin.put('/api/staff/team-ranking-bars/1/assets').attach('image', gif, 'gold.gif').expect(200);
    await admin.patch('/api/staff/team-ranking-bars/3').send({ enabled: false }).expect(200);

    // 賽季還沒結束不發
    expect(await awardEndedSeasonTeamBars()).toBe(0);

    await db.update(seasons).set({ endsAt: new Date(Date.now() - 1000) }).where(eq(seasons.id, season!.id));
    await db.update(users).set({ teamId: null }).where(eq(users.id, leaver.id));
    expect(await awardEndedSeasonTeamBars()).toBe(1);
    expect(await awardEndedSeasonTeamBars()).toBe(0);

    const bars = await db.select().from(rankingBars);
    expect(bars.every((bar) => bar.seasonId === season!.id)).toBe(true);
    const listed = await admin.get('/api/staff/ranking-bars').expect(200);
    expect(listed.body.map((bar: { seasonAward: unknown }) => bar.seasonAward)).toEqual(expect.arrayContaining([{ seasonId: season!.id, rank: 1 }, { seasonId: season!.id, rank: 2 }]));
    expect(bars.map((bar) => bar.name).sort()).toEqual(['2026 秋季 戰隊亞軍姓名條', '2026 秋季 戰隊冠軍姓名條']);
    const grants = await db.select({ userId: userRankingBars.userId, name: rankingBars.name }).from(userRankingBars)
      .innerJoin(rankingBars, eq(rankingBars.id, userRankingBars.barId));
    const byUser = (id: number) => grants.filter((grant) => grant.userId === id).map((grant) => grant.name);
    expect(byUser(champ.id)).toEqual(['2026 秋季 戰隊冠軍姓名條']);
    expect(byUser(champMate.id)).toEqual(['2026 秋季 戰隊冠軍姓名條']);
    expect(byUser(runner.id)).toEqual(['2026 秋季 戰隊亞軍姓名條']);
    expect(byUser(leaver.id)).toEqual([]);
    expect(byUser(third.id)).toEqual([]);
    expect(byUser(outside.id)).toEqual([]);

    // 圖片是複製出來的：後台還原冠軍內建圖後，已發出的姓名條仍保留當季圖片
    saved.push(...[custom.body.staticUrl, custom.body.animatedUrl].map((url: string) => path.join(env.uploadDir, path.basename(url))));
    await admin.delete('/api/staff/team-ranking-bars/1/assets').expect(200);
    const goldBar = bars.find((bar) => bar.name.includes('冠軍'))!;
    expect(goldBar.animatedPath).toMatch(/\.gif$/);
    await access(path.join(env.uploadDir, goldBar.staticPath));
    await access(path.join(env.uploadDir, goldBar.animatedPath!));
    const silverBar = bars.find((bar) => bar.name.includes('亞軍'))!;
    await access(path.join(env.uploadDir, silverBar.staticPath));
    // 內建亞軍圖已改成動態 WebP，複製時沿用副檔名
    expect(silverBar.animatedPath).toMatch(/\.webp$/);
    await access(path.join(env.uploadDir, silverBar.animatedPath!));

    // 隊員可以自己配戴
    await champMate.agent.put('/api/members/me/ranking-bar').send({ barId: goldBar.id }).expect(200);
  });
});
