import type { BettingSummary, EventBets, StaffEventBets } from '@funplanet/shared';
import { and, asc, eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { hashPassword } from './auth/crypto.js';
import { db, pool } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { entries, events, featureFlags, guardianships, matchBets, matches, notifications, oauthAccounts, podiumBets, pointLedger, staffAccounts, users, venues } from './db/schema.js';
import { cancelEntry, staffAddEntry } from './services/entries.js';
import { applyPoints, verifyLedger } from './services/rewards.js';

const app = createApp();
const PASSWORD = 'test-password-123';
type Agent = ReturnType<typeof request.agent>;

beforeAll(async () => {
  await runMigrations(db);
});

afterAll(async () => {
  await db.delete(featureFlags);
  await pool.end();
});

beforeEach(async () => {
  await db.execute(
    sql`truncate match_bets, podium_bets, guardianships, events, point_ledger, audit_logs, notifications, sessions, oauth_accounts, users, staff_accounts, venues restart identity cascade`,
  );
  await db.delete(featureFlags);
  await db.insert(featureFlags).values({ id: 1, betting: true });
  await db.insert(venues).values({ id: 'home', name: '場地' });
  const passwordHash = await hashPassword(PASSWORD);
  await db.insert(staffAccounts).values([
    { username: 'admin', displayName: '站長', role: 'admin', passwordHash, mustChangePassword: false },
    { username: 'boss', displayName: '店長', role: 'admin', passwordHash, mustChangePassword: false },
    { username: 'desk', displayName: '櫃台', role: 'staff', passwordHash, mustChangePassword: false },
  ]);
});

async function staff(username = 'admin') {
  const agent = request.agent(app);
  await agent.post('/api/staff/auth/login').send({ username, password: PASSWORD }).expect(200);
  return agent;
}

const formatOptions = { seeding: 'registration' as const, thirdPlaceMatch: false, swissRounds: 3, pointsToWin: 4, placings: null, playoffSize: null, maxEntries: 1 };

/** 登入的會員，有 points 點 */
async function bettor(admin: Agent, name: string, { points = 100 } = {}) {
  const agent = request.agent(app);
  await agent.post('/api/members/dev-login').send({ name }).expect(200);
  const id = (await agent.get('/api/members/me').expect(200)).body.id as number;
  if (points) await admin.post('/api/staff/points/adjust').send({ userId: id, delta: points, reason: '測試' }).expect(201);
  return { agent, id };
}

/** 開賽中的單淘汰 */
async function running(admin: Agent, players = 4, betting = true) {
  const people = await db.insert(users).values(Array.from({ length: players }, (_, i) => ({ displayName: `選手${i + 1}`, memberNo: `P${i + 1}` }))).returning();
  const [event] = await db.insert(events).values({ name: '週六賽', venueId: 'home', startsAt: new Date(), state: 'check_in', capacity: 8, formatOptions }).returning();
  await db.insert(entries).values(people.map((p) => ({ eventId: event!.id, userId: p.id, status: 'confirmed' as const, checkedInAt: new Date() })));
  if (betting) await admin.put(`/api/staff/events/${event!.id}/betting`).send({ enabled: true }).expect(200);
  await admin.post(`/api/staff/events/${event!.id}/start`).expect(200);
  return { id: event!.id, people };
}

const games = (eventId: number) => db.select().from(matches).where(eq(matches.eventId, eventId)).orderBy(asc(matches.bracket), asc(matches.round), asc(matches.slot));
const balance = async (id: number) => (await db.select({ b: users.pointBalance }).from(users).where(eq(users.id, id)))[0]!.b;
/** [商城點數, 獎勵點數] */
const wallets = async (id: number) => {
  const [u] = await db.select({ shop: users.pointBalance, bonus: users.bonusBalance }).from(users).where(eq(users.id, id));
  return [u!.shop, u!.bonus];
};
const bet = (agent: Agent, eventId: number, m: { id: number }, entryId: number | null, amount: number, status = 201) =>
  agent.post(`/api/members/events/${eventId}/bets`).send({ matchId: m.id, entryId, amount, adult: true }).expect((r) => expect(r.status, JSON.stringify(r.body)).toBe(status));

async function win(admin: Agent, matchId: number, entryId: number) {
  await admin.post(`/api/staff/matches/${matchId}/take`).expect(200);
  for (let i = 0; i < 2; i++) await admin.post(`/api/staff/matches/${matchId}/scores`).send({ entryId, finish: 'burst' }).expect((r) => expect(r.status).toBeLessThan(300));
  await admin.post(`/api/staff/matches/${matchId}/complete`).expect(200);
}

describe('單場下注', () => {
  it('雙方都沒有戰績時是 2 倍：下注立即扣點，完賽才派彩，帳本對得上', async () => {
    const admin = await staff();
    const [a, b, c] = [await bettor(admin, '甲'), await bettor(admin, '乙'), await bettor(admin, '丙')];
    const e = await running(admin);
    const [m1, m2] = await games(e.id);
    await bet(a.agent, e.id, m1!, m1!.player1EntryId, 20);
    await bet(b.agent, e.id, m1!, m1!.player1EntryId, 10);
    const view = (await bet(c.agent, e.id, m1!, m1!.player2EntryId, 30)).body as EventBets;
    expect(view.markets.find((m) => m.matchId === m1!.id)).toMatchObject({ open: true, player1: { pool: 30, odds: 200 }, player2: { pool: 30, odds: 200 }, mine: { amount: 30, odds: 200, status: 'open' } });
    expect(view.viewer).toMatchObject({ balance: 70, usedToday: 30, needsAdult: false, blocked: null });
    // 沒登入也看得到賠率，看不到別人押多少
    const guest = (await request(app).get(`/api/members/events/${e.id}/bets`).expect(200)).body as EventBets;
    expect(guest.viewer).toBeNull();
    expect(guest.markets.every((m) => m.mine === null)).toBe(true);

    await win(admin, m1!.id, m1!.player1EntryId!);
    expect(await balance(a.id)).toBe(80); // 打完那場還不派彩
    await win(admin, m2!.id, m2!.player1EntryId!);
    const final = (await games(e.id)).find((m) => m.round === 2)!;
    await bet(a.agent, e.id, final, final.player1EntryId, 5); // 只有一方有人押，猜錯歸莊家
    await win(admin, final.id, final.player2EntryId!);
    // 有名次賽時一併打完
    for (const m of (await games(e.id)).filter((x) => x.winnerEntryId === null)) await win(admin, m.id, m.player1EntryId!);
    await admin.post(`/api/staff/events/${e.id}/finish`).expect(200);

    // 猜中時本金退回商城點數，贏的部分發成獎勵點數
    expect([await wallets(a.id), await wallets(b.id), await wallets(c.id)]).toEqual([[95, 20], [100, 10], [70, 0]]);
    const rows = await db.select().from(matchBets).orderBy(asc(matchBets.id));
    expect(rows.map((r) => [r.status, r.payout])).toEqual([['won', 40], ['won', 20], ['lost', 0], ['lost', 0]]);
    expect((await verifyLedger()).ok).toBe(true);
    const notes = await db.select().from(notifications).where(eq(notifications.title, '猜誰贏已結算'));
    expect(notes.map((n) => n.userId).sort()).toEqual([a.id, b.id, c.id].sort());
    const report = (await admin.get(`/api/staff/events/${e.id}/bets`).expect(200)).body as StaffEventBets;
    expect(report.bets).toHaveLength(4);

    // 昨天以前的下注不算進今日
    const summary = async () => (await admin.get('/api/staff/bets/summary?period=today').expect(200)).body as BettingSummary;
    const s = await summary();
    expect(s).toMatchObject({ count: 4, bettors: 3, staked: 65, payout: 60, profit: 30, open: 0, refunded: 0 });
    expect(s.members.map((m) => [m.id, m.staked, m.payout, m.net, m.won, m.settled])).toEqual([[a.id, 25, 40, 15, 1, 2], [b.id, 10, 20, 10, 1, 1], [c.id, 30, 0, -30, 0, 1]]);
    expect(s.events).toMatchObject([{ id: e.id, bettors: 3, staked: 65, payout: 60, open: 0 }]);
    await db.update(matchBets).set({ createdAt: sql`now() - interval '2 days'` }).where(eq(matchBets.userId, c.id));
    expect(await summary()).toMatchObject({ count: 3, staked: 35 });
    // 其他管理員也能看下注統計，櫃台不行
    await (await staff('boss')).get('/api/staff/bets/summary').expect(200);
    await (await staff('desk')).get('/api/staff/bets/summary').expect(403);
  });

  it('賠率依過去的戰績計算，下注時鎖定；之後的戰績不影響派彩', async () => {
    const admin = await staff();
    const [a, b] = [await bettor(admin, '甲'), await bettor(admin, '乙')];
    const e = await running(admin);
    const [m1] = await games(e.id);
    const userOf = async (entryId: number) => (await db.select().from(entries).where(eq(entries.id, entryId)))[0]!.userId;
    const strong = await userOf(m1!.player1EntryId!);
    const [other] = await db.insert(users).values({ displayName: '陪練', memberNo: 'X1' }).returning();
    /** strong 對陪練連勝 wins 場的舊賽事 */
    const history = async (wins: number, values: Partial<typeof events.$inferInsert> = {}) => {
      const [old] = await db.insert(events).values({ name: '舊賽事', venueId: 'home', startsAt: new Date(Date.now() - 86_400_000), state: 'finished', format: 'round_robin', formatOptions, ...values }).returning();
      const [x, y] = await db.insert(entries).values([strong, other!.id].map((userId) => ({ eventId: old!.id, userId, status: 'confirmed' as const }))).returning();
      await db.insert(matches).values(
        Array.from({ length: wins }, (_, i) => ({ eventId: old!.id, round: 1, slot: i, player1EntryId: x!.id, player2EntryId: y!.id, winnerEntryId: x!.id, status: 'done' as const })),
      );
      await db.insert(matches).values({ eventId: old!.id, round: 2, slot: 0, player1EntryId: x!.id, winnerEntryId: x!.id, isBye: true, status: 'done' });
    };
    const odds = async () => {
      const market = ((await a.agent.get(`/api/members/events/${e.id}/bets`).expect(200)).body as EventBets).markets.find((m) => m.matchId === m1!.id)!;
      return [market.player1.odds, market.player2.odds];
    };
    const records = async () => {
      const market = ((await a.agent.get(`/api/members/events/${e.id}/bets`).expect(200)).body as EventBets).markets.find((m) => m.matchId === m1!.id)!;
      return [market.player1.record, market.player2.record];
    };
    // 進行中、之後才開賽與其他遊戲的場次都不算
    await history(5, { state: 'running' });
    await history(5, { startsAt: new Date(Date.now() + 86_400_000) });
    await history(5, { game: 'mini4wd' });
    expect(await odds()).toEqual([200, 200]);
    // 5 勝 0 敗加上 5 勝 5 敗，是 10/15；輪空不算
    await history(5);
    expect(await odds()).toEqual([150, 300]);

    // 兩條命都進前三名只算一次，第 4 名與還沒結束的賽事不算：11 勝 5 敗
    const podium = async (ranks: number[], state: 'finished' | 'running' = 'finished') => {
      const [old] = await db.insert(events).values({ name: '舊賽事', venueId: 'home', startsAt: new Date(Date.now() - 86_400_000), state, formatOptions }).returning();
      await db.insert(entries).values(ranks.map((finalRank, i) => ({ eventId: old!.id, userId: strong, life: i + 1, status: 'confirmed' as const, finalRank })));
    };
    await podium([1, 3]);
    await podium([4]);
    await podium([1], 'running');
    expect(await odds()).toEqual([145, 320]);
    expect(await records()).toEqual([{ won: 5, played: 5, podiums: 1 }, { won: 0, played: 0, podiums: 0 }]);

    await bet(a.agent, e.id, m1!, m1!.player1EntryId, 15);
    await history(20);
    expect((await odds())[0]).toBeLessThan(145);
    await bet(b.agent, e.id, m1!, m1!.player2EntryId, 10);
    for (let m; (m = (await games(e.id)).find((x) => x.winnerEntryId === null && x.player1EntryId && x.player2EntryId)); ) await win(admin, m.id, m.player1EntryId!);
    await admin.post(`/api/staff/events/${e.id}/finish`).expect(200);
    expect((await db.select().from(matchBets).orderBy(asc(matchBets.id))).map((r) => [r.status, r.odds, r.payout])).toEqual([['won', 145, 21], ['lost', 720, 0]]);
    expect([await wallets(a.id), await wallets(b.id)]).toEqual([[100, 6], [90, 0]]);
    expect((await verifyLedger()).ok).toBe(true);
  });

  it('裁判接手就截止，放棄判分後也不再開放', async () => {
    const admin = await staff();
    const a = await bettor(admin, '甲');
    const e = await running(admin);
    const [m] = await games(e.id);
    await admin.post(`/api/staff/matches/${m!.id}/take`).expect(200);
    await bet(a.agent, e.id, m!, m!.player1EntryId, 5, 400);
    await admin.post(`/api/staff/matches/${m!.id}/release`).send({ clearScores: true }).expect(200);
    expect((await games(e.id))[0]!.status).toBe('ready');
    await bet(a.agent, e.id, m!, m!.player1EntryId, 5, 400);
    expect(await balance(a.id)).toBe(100);
  });

  it('更正前一場讓後面的對戰組合改變時退點，可以重新下注', async () => {
    const admin = await staff();
    const a = await bettor(admin, '甲');
    const e = await running(admin);
    const [m1, m2] = await games(e.id);
    await bet(a.agent, e.id, m1!, m1!.player1EntryId, 10);
    await win(admin, m1!.id, m1!.player1EntryId!);
    await win(admin, m2!.id, m2!.player1EntryId!);
    const final = (await games(e.id)).find((m) => m.round === 2)!;
    await bet(a.agent, e.id, final, final.player1EntryId, 20);
    expect(await balance(a.id)).toBe(70);
    await admin.post(`/api/staff/matches/${m1!.id}/reopen`).expect(200);
    // 決賽退點；第一場對戰組合沒變，保留
    expect(await balance(a.id)).toBe(90);
    expect((await db.select().from(matchBets).orderBy(asc(matchBets.id))).map((r) => r.status)).toEqual(['open', 'refunded']);
    await admin.post(`/api/staff/matches/${m1!.id}/complete`).expect(200);
    await bet(a.agent, e.id, final, final.player1EntryId, 15);
    expect(await balance(a.id)).toBe(75);
  });

  it('下注先扣獎勵點數，退點照原本的錢包退回', async () => {
    const admin = await staff();
    const a = await bettor(admin, '甲');
    await db.transaction((tx) => applyPoints(tx, { userId: a.id, delta: 15, wallet: 'bonus', source: 'bet_payout', refKey: 'test:bonus', reason: '測試派彩' }));
    const e = await running(admin);
    const [m1, m2] = await games(e.id);
    const view = (await bet(a.agent, e.id, m1!, m1!.player1EntryId, 20)).body as EventBets;
    expect(view.viewer).toMatchObject({ balance: 95, bonusBalance: 0 });
    await bet(a.agent, e.id, m2!, m2!.player1EntryId, 10);
    expect(await wallets(a.id)).toEqual([85, 0]);
    expect((await db.select().from(matchBets).orderBy(asc(matchBets.id))).map((b) => b.bonusAmount)).toEqual([15, 0]);
    const [sub] = await db.insert(users).values({ displayName: '替補', memberNo: 'S1' }).returning();
    await admin.post(`/api/staff/events/${e.id}/replace-entry`).send({ outgoingEntryId: m1!.player1EntryId, userId: sub!.id }).expect((r) => expect(r.status, JSON.stringify(r.body)).toBeLessThan(300));
    // 第一場 20 點：獎勵點數 15、商城點數 5 各自退回
    expect(await wallets(a.id)).toEqual([90, 15]);
    expect((await verifyLedger()).ok).toBe(true);
  });

  it('猜中時本金照原本的錢包退回，贏的部分才是獎勵點數', async () => {
    const admin = await staff();
    const a = await bettor(admin, '甲');
    await db.transaction((tx) => applyPoints(tx, { userId: a.id, delta: 15, wallet: 'bonus', source: 'bet_payout', refKey: 'test:bonus', reason: '測試派彩' }));
    const e = await running(admin);
    const [m1] = await games(e.id);
    await bet(a.agent, e.id, m1!, m1!.player1EntryId, 20); // 獎勵點數 15 + 商城點數 5
    expect(await wallets(a.id)).toEqual([95, 0]);
    for (let left = await games(e.id); left.some((m) => m.winnerEntryId === null); left = await games(e.id)) {
      const m = left.find((x) => x.winnerEntryId === null && x.player1EntryId !== null && x.player2EntryId !== null)!;
      await win(admin, m.id, m.player1EntryId!);
    }
    await admin.post(`/api/staff/events/${e.id}/finish`).expect(200);
    // 2 倍拿回 40：本金 15 回獎勵點數、5 回商城點數，贏的 20 是獎勵點數
    expect(await wallets(a.id)).toEqual([100, 35]);
    const credited = await db.select().from(pointLedger).where(and(eq(pointLedger.userId, a.id), eq(pointLedger.source, 'bet_payout'))).orderBy(asc(pointLedger.id));
    expect(credited.slice(1).map((l) => [l.wallet, l.delta])).toEqual([['bonus', 15], ['shop', 5], ['bonus', 20]]);
    expect((await verifyLedger()).ok).toBe(true);
    const [note] = await db.select().from(notifications).where(and(eq(notifications.userId, a.id), eq(notifications.title, '猜誰贏已結算')));
    expect(note!.body).toContain('退回本金 20 點，另得獎勵點數 20 點');
  });

  it('撤回賽程、換選手都退點', async () => {
    const admin = await staff();
    const a = await bettor(admin, '甲');
    const e = await running(admin);
    const [m1, m2] = await games(e.id);
    await bet(a.agent, e.id, m1!, m1!.player1EntryId, 10);
    await bet(a.agent, e.id, m2!, m2!.player1EntryId, 10);
    const [sub] = await db.insert(users).values({ displayName: '替補', memberNo: 'S1' }).returning();
    await admin.post(`/api/staff/events/${e.id}/replace-entry`).send({ outgoingEntryId: m1!.player1EntryId, userId: sub!.id }).expect((r) => expect(r.status, JSON.stringify(r.body)).toBeLessThan(300));
    expect(await balance(a.id)).toBe(90);
    await admin.post(`/api/staff/events/${e.id}/reopen-check-in`).expect(200);
    expect(await balance(a.id)).toBe(100);
    expect((await db.select().from(matchBets)).every((b) => b.status === 'refunded' && b.matchId !== undefined)).toBe(true);
    expect((await verifyLedger()).ok).toBe(true);
  });

  it('上限、重複下注與餘額', async () => {
    const admin = await staff();
    const a = await bettor(admin, '甲');
    const e = await running(admin);
    const [m1, m2] = await games(e.id);
    await bet(a.agent, e.id, m1!, m1!.player1EntryId, 51, 400);
    await bet(a.agent, e.id, m1!, 9999, 5, 400);
    await admin.patch('/api/staff/features/bet-limits').send({ betMatchLimit: 50, betDailyLimit: 40 }).expect(400);
    await admin.patch('/api/staff/features/bet-limits').send({ betMatchLimit: 50, betDailyLimit: 60 }).expect(200);
    // 其他管理員也能查看與調整上限，只拿到上限、看不到其他功能開關；櫃台不行
    const boss = await staff('boss');
    expect((await boss.get('/api/staff/features/bet-limits').expect(200)).body).toEqual({ betMatchLimit: 50, betDailyLimit: 60 });
    expect((await boss.patch('/api/staff/features/bet-limits').send({ betMatchLimit: 50, betDailyLimit: 60 }).expect(200)).body).toEqual({ betMatchLimit: 50, betDailyLimit: 60 });
    await boss.get('/api/staff/features').expect(403);
    await (await staff('desk')).get('/api/staff/features/bet-limits').expect(403);
    // 同時送出兩次只成立一筆
    const twice = await Promise.all([5, 5].map((amount) => a.agent.post(`/api/members/events/${e.id}/bets`).send({ matchId: m1!.id, entryId: m1!.player1EntryId, amount, adult: true })));
    expect(twice.map((r) => r.status).sort()).toEqual([201, 400]);
    await bet(a.agent, e.id, m2!, m2!.player1EntryId, 50);
    const poor = await bettor(admin, '乙', { points: 3 });
    await bet(poor.agent, e.id, m1!, m1!.player2EntryId, 4, 400);
    expect(await balance(poor.id)).toBe(3);
    expect(await db.select().from(matchBets).where(eq(matchBets.userId, poor.id))).toEqual([]);
    await admin.patch('/api/staff/features/bet-limits').send({ betMatchLimit: 50, betDailyLimit: 54 }).expect(200);
    expect(await balance(a.id)).toBe(45);
  });

  it('每日上限跨場次累計', async () => {
    const admin = await staff();
    const a = await bettor(admin, '甲');
    await admin.patch('/api/staff/features/bet-limits').send({ betMatchLimit: 20, betDailyLimit: 30 }).expect(200);
    const e = await running(admin);
    const [m1, m2] = await games(e.id);
    await bet(a.agent, e.id, m1!, m1!.player1EntryId, 20);
    await bet(a.agent, e.id, m2!, m2!.player1EntryId, 11, 400);
    await bet(a.agent, e.id, m2!, m2!.player1EntryId, 10);
  });

  it('小孩、自己與自家小孩的場次不能下注，工作人員與沒參賽過的人可以；第一次要聲明成年', async () => {
    const admin = await staff();
    const e = await running(admin);
    const [m1, m2] = await games(e.id);
    const ownerOf = async (entryId: number) => (await db.select().from(entries).where(eq(entries.id, entryId)))[0]!.userId;

    const rookie = await bettor(admin, '新人');
    await bet(rookie.agent, e.id, m1!, m1!.player1EntryId, 5);

    const parent = await bettor(admin, '家長');
    await db.insert(guardianships).values({ guardianUserId: parent.id, childUserId: await ownerOf(m1!.player1EntryId!) });
    await bet(parent.agent, e.id, m1!, m1!.player2EntryId, 5, 403);
    await parent.agent.post(`/api/members/events/${e.id}/bets`).send({ matchId: m2!.id, entryId: m2!.player1EntryId, amount: 5 }).expect(400);
    await bet(parent.agent, e.id, m2!, m2!.player1EntryId, 5);

    const child = await bettor(admin, '小孩');
    await db.insert(guardianships).values({ guardianUserId: parent.id, childUserId: child.id });
    await bet(child.agent, e.id, m1!, m1!.player1EntryId, 5, 403);

    const clerk = await bettor(admin, '店員');
    await db.insert(oauthAccounts).values({ provider: 'google', subject: 'g-1', userId: clerk.id });
    await db.update(staffAccounts).set({ googleSub: 'g-1' }).where(eq(staffAccounts.username, 'desk'));
    await bet(clerk.agent, e.id, m1!, m1!.player1EntryId, 5);
    await request(app).post(`/api/members/events/${e.id}/bets`).send({ matchId: m1!.id, entryId: m1!.player1EntryId, amount: 5 }).expect(401);
    expect(await db.select().from(pointLedger).where(eq(pointLedger.source, 'bet'))).toHaveLength(3);
  });

  it('總開關、單場開關、管理員權限，以及和指定冠亞戰對手互斥', async () => {
    const admin = await staff();
    const boss = await staff('boss');
    const desk = await staff('desk');
    const a = await bettor(admin, '甲');
    const closed = await running(admin, 4, false);
    const [m] = await games(closed.id);
    await bet(a.agent, closed.id, m!, m!.player1EntryId, 5, 400);
    await desk.put(`/api/staff/events/${closed.id}/betting`).send({ enabled: true }).expect(403);
    await desk.get(`/api/staff/events/${closed.id}/bets`).expect(403);

    const [draft] = await db.insert(events).values({ name: '指定賽', venueId: 'home', startsAt: new Date(), state: 'registration', formatOptions }).returning();
    const ids = closed.people.slice(0, 2).map((p) => p.id);
    await db.insert(entries).values(ids.map((userId) => ({ eventId: draft!.id, userId, status: 'confirmed' as const })));
    await admin.put(`/api/staff/events/${draft!.id}/final-pair`).send({ userIds: ids }).expect(200);
    await admin.put(`/api/staff/events/${draft!.id}/betting`).send({ enabled: true }).expect(400);
    const hidden = await boss.put(`/api/staff/events/${draft!.id}/betting`).send({ enabled: true }).expect(400);
    expect(hidden.body.error).not.toContain('冠亞');
    await admin.put(`/api/staff/events/${draft!.id}/final-pair`).send({ userIds: null }).expect(200);
    await boss.put(`/api/staff/events/${draft!.id}/betting`).send({ enabled: true }).expect(200);
    await admin.put(`/api/staff/events/${draft!.id}/final-pair`).send({ userIds: ids }).expect(400);

    await admin.put(`/api/staff/events/${closed.id}/betting`).send({ enabled: true }).expect(200);
    await admin.patch('/api/staff/features').send({ key: 'betting', enabled: false }).expect(200);
    await a.agent.get(`/api/members/events/${closed.id}/bets`).expect(404);
    await bet(a.agent, closed.id, m!, m!.player1EntryId, 5, 404);
    await boss.get(`/api/staff/events/${closed.id}/bets`).expect(404);
  });
});

describe('猜前三名', () => {
  /** 報到中、已開放下注；players 位都報到了 */
  async function checkIn(admin: Agent, players = 5) {
    const people = await db.insert(users).values(Array.from({ length: players }, (_, i) => ({ displayName: `選手${i + 1}`, memberNo: `P${i + 1}` }))).returning();
    const [event] = await db.insert(events).values({ name: '週六賽', venueId: 'home', startsAt: new Date(), state: 'check_in', capacity: 8, formatOptions }).returning();
    await db.insert(entries).values(people.map((p) => ({ eventId: event!.id, userId: p.id, status: 'confirmed' as const, checkedInAt: new Date() })));
    await admin.put(`/api/staff/events/${event!.id}/betting`).send({ enabled: true }).expect(200);
    return { id: event!.id, people };
  }
  const guess = (agent: Agent, eventId: number, userId: number, amount: number, status = 201) =>
    agent.post(`/api/members/events/${eventId}/podium-bets`).send({ userId, amount, adult: true }).expect((r) => expect(r.status, JSON.stringify(r.body)).toBe(status));
  const podiumRows = () => db.select().from(podiumBets).orderBy(asc(podiumBets.id));
  const entryOf = async (eventId: number, userId: number) => (await db.select().from(entries).where(and(eq(entries.eventId, eventId), eq(entries.userId, userId))))[0]!;
  /** 打完整場，每場由先報名的選手獲勝 */
  async function playOut(admin: Agent, eventId: number) {
    for (let m; (m = (await games(eventId)).find((x) => x.winnerEntryId === null && x.player1EntryId && x.player2EntryId)); ) await win(admin, m.id, Math.min(m.player1EntryId!, m.player2EntryId!));
    await admin.post(`/api/staff/events/${eventId}/finish`).expect(200);
  }

  it('報到開始就能押，第一場被接手後截止，完賽照名次派彩', async () => {
    const admin = await staff();
    const [a, b, c] = [await bettor(admin, '甲'), await bettor(admin, '乙'), await bettor(admin, '丙')];
    const e = await checkIn(admin);
    const id = (n: number) => e.people[n - 1]!.id;
    const view = (await guess(a.agent, e.id, id(1), 20)).body as EventBets;
    expect(view.podium).toMatchObject({ open: true, mine: [{ userId: id(1), amount: 20, status: 'open' }] });
    expect(view.podium!.players).toHaveLength(5);
    await guess(b.agent, e.id, id(1), 10);
    await admin.post(`/api/staff/events/${e.id}/start`).expect(200);
    await guess(b.agent, e.id, id(2), 10); // 開賽後、第一場接手前還能押
    await guess(c.agent, e.id, id(5), 30);
    // 還沒結算的不算淨輸贏
    const waiting = (await admin.get('/api/staff/bets/summary').expect(200)).body as BettingSummary;
    expect(waiting).toMatchObject({ count: 4, bettors: 3, staked: 70, payout: 0, open: 70 });
    expect(waiting.members.every((m) => m.net === 0 && m.settled === 0)).toBe(true);

    const first = (await games(e.id)).find((m) => m.status === 'ready')!;
    await admin.post(`/api/staff/matches/${first.id}/take`).expect(200);
    await guess(c.agent, e.id, id(4), 5, 400);
    await playOut(admin, e.id);

    const top = new Set((await db.select().from(entries).where(eq(entries.eventId, e.id))).filter((x) => x.finalRank !== null && x.finalRank <= 3).map((x) => x.userId));
    expect(top.size).toBe(3);
    expect([top.has(id(1)), top.has(id(2)), top.has(id(5))]).toEqual([true, true, false]);
    // 5 號的 30 點分兩份：1 號那份不到 2 倍，補到 2 倍；2 號分到 15 點，是 2.5 倍
    expect((await podiumRows()).map((r) => [r.status, r.payout])).toEqual([['won', 40], ['won', 20], ['won', 25], ['lost', 0]]);
    expect([await wallets(a.id), await wallets(b.id), await wallets(c.id)]).toEqual([[100, 20], [100, 25], [70, 0]]);
    expect((await verifyLedger()).ok).toBe(true);
    expect(await db.select().from(notifications).where(eq(notifications.title, '猜誰贏已結算'))).toHaveLength(3);
    const report = (await admin.get(`/api/staff/events/${e.id}/bets`).expect(200)).body as StaffEventBets;
    expect(report.bets.filter((r) => r.kind === 'podium')).toHaveLength(4);
    const after = (await a.agent.get(`/api/members/events/${e.id}/bets`).expect(200)).body as EventBets;
    expect(after.podium).toMatchObject({ open: false, mine: [{ status: 'won', payout: 40 }] });
  });

  it('最多押 3 位、同一位不能重複、合計受每場上限，和單場共用每日上限', async () => {
    const admin = await staff();
    const a = await bettor(admin, '甲');
    const e = await checkIn(admin);
    const id = (n: number) => e.people[n - 1]!.id;
    await admin.patch('/api/staff/features/bet-limits').send({ betMatchLimit: 30, betDailyLimit: 35 }).expect(200);
    const twice = await Promise.all([1, 1].map((n) => a.agent.post(`/api/members/events/${e.id}/podium-bets`).send({ userId: id(n), amount: 10, adult: true })));
    expect(twice.map((r) => r.status).sort()).toEqual([201, 400]);
    await guess(a.agent, e.id, id(2), 21, 400);
    await guess(a.agent, e.id, id(2), 10);
    await guess(a.agent, e.id, id(3), 5);
    await guess(a.agent, e.id, id(4), 5, 400);
    await guess(a.agent, e.id, 99999, 1, 400);
    await admin.post(`/api/staff/events/${e.id}/start`).expect(200);
    const m = (await games(e.id)).find((x) => x.status === 'ready')!;
    await bet(a.agent, e.id, m, m.player1EntryId, 11, 400);
    await bet(a.agent, e.id, m, m.player1EntryId, 10);
    expect(await balance(a.id)).toBe(65);
  });

  it('參賽者可以押自己或別人，家長可以押自家小孩；開賽後照樣保留', async () => {
    const admin = await staff();
    const [player, parent] = [await bettor(admin, '參賽者'), await bettor(admin, '家長')];
    const e = await checkIn(admin);
    await db.insert(entries).values({ eventId: e.id, userId: player.id, status: 'confirmed', checkedInAt: new Date() });
    await db.insert(guardianships).values({ guardianUserId: parent.id, childUserId: e.people[0]!.id });
    await guess(player.agent, e.id, player.id, 5);
    await guess(player.agent, e.id, e.people[1]!.id, 5);
    await guess(parent.agent, e.id, e.people[0]!.id, 5);
    await admin.post(`/api/staff/events/${e.id}/start`).expect(200);
    expect((await podiumRows()).map((r) => r.status)).toEqual(['open', 'open', 'open']);
    expect(await balance(player.id)).toBe(90);
  });

  it('沒上場、被換下的選手與賽事取消都退點；撤回賽程時保留', async () => {
    const admin = await staff();
    const a = await bettor(admin, '甲');
    const e = await checkIn(admin);
    const id = (n: number) => e.people[n - 1]!.id;
    for (const n of [1, 2, 3]) await guess(a.agent, e.id, id(n), 10);
    await db.update(entries).set({ checkedInAt: null }).where(eq(entries.id, (await entryOf(e.id, id(1))).id));
    await admin.post(`/api/staff/events/${e.id}/start`).expect(200);
    expect(await balance(a.id)).toBe(80);
    const [sub] = await db.insert(users).values({ displayName: '替補', memberNo: 'S1' }).returning();
    await admin.post(`/api/staff/events/${e.id}/replace-entry`).send({ outgoingEntryId: (await entryOf(e.id, id(2))).id, userId: sub!.id }).expect((r) => expect(r.status).toBeLessThan(300));
    expect(await balance(a.id)).toBe(90);
    await admin.post(`/api/staff/events/${e.id}/reopen-check-in`).expect(200);
    expect(await balance(a.id)).toBe(90);
    await admin.post(`/api/staff/events/${e.id}/state`).send({ state: 'cancelled' }).expect(200);
    expect(await balance(a.id)).toBe(100);
    expect((await podiumRows()).every((r) => r.status === 'refunded')).toBe(true);
    expect((await verifyLedger()).ok).toBe(true);
  });

  it('不公開名單的賽事報到時不露出選手；有人下注後不能指定冠亞戰對手', async () => {
    const admin = await staff();
    const a = await bettor(admin, '甲');
    const e = await checkIn(admin);
    await db.update(events).set({ publicRoster: false }).where(eq(events.id, e.id));
    expect(((await request(app).get(`/api/members/events/${e.id}/bets`).expect(200)).body as EventBets).podium).toBeNull();
    await guess(a.agent, e.id, e.people[0]!.id, 5, 400);
    await db.update(events).set({ publicRoster: true }).where(eq(events.id, e.id));
    await guess(a.agent, e.id, e.people[0]!.id, 5);
    await admin.put(`/api/staff/events/${e.id}/betting`).send({ enabled: false }).expect(200);
    await admin.put(`/api/staff/events/${e.id}/final-pair`).send({ userIds: [e.people[0]!.id, e.people[1]!.id] }).expect(400);
  });

  it('單場下注退點後，選手取消再重新加入不會被舊下注擋住', async () => {
    const admin = await staff();
    const a = await bettor(admin, '甲');
    const e = await running(admin);
    const [m] = await games(e.id);
    await bet(a.agent, e.id, m!, m!.player1EntryId, 5);
    await admin.post(`/api/staff/events/${e.id}/reopen-check-in`).expect(200);
    const [entry] = await db.select().from(entries).where(eq(entries.id, m!.player1EntryId!));
    await cancelEntry(entry!.id, { staff: true });
    await staffAddEntry(e.id, entry!.userId, false);
    expect(await balance(a.id)).toBe(100);
    await admin.get(`/api/staff/events/${e.id}/bets`).expect(200);
  });
});
