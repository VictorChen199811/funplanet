import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { checkInCode, hashPassword } from './auth/crypto.js';
import { db, pool } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { events, notifications, seasons, staffAccounts, teams, venues } from './db/schema.js';
import type { FormatOptions, MatchView, StaffEventDetail } from '@funplanet/shared';
import { moveToTeam } from './services/members.js';
/** 測試用：直接把選手放進戰隊（正式流程要隊長核准），回傳最新的 /me */
async function joinTeam(agent: ReturnType<typeof request.agent>, teamId: number) {
  const me = await agent.get('/api/members/me').expect(200);
  await moveToTeam(db, me.body.id, teamId);
  return agent.get('/api/members/me').expect(200);
}


const app = createApp();
const PASSWORD = 'test-password-123';

beforeAll(async () => {
  await runMigrations(db);
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await db.execute(
    sql`truncate user_titles, team_point_adjustments, season_point_adjustments, notifications, push_subscriptions, scores, matches, entries, event_squads, events, sessions, oauth_accounts, users, teams, seasons, staff_accounts, venues restart identity cascade`,
  );
  await db.insert(venues).values({ id: 'taipei', name: '台北' });
  await db.insert(staffAccounts).values([
    { username: 'admin', displayName: '站長', role: 'admin', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
    { username: 'ref1', displayName: '裁判一', role: 'referee', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
  ]);
});

async function staff(username: string) {
  const agent = request.agent(app);
  await agent.post('/api/staff/auth/login').send({ username, password: PASSWORD }).expect(200);
  return agent;
}

/** 開一場團體賽，報名並報到所有選手；回傳每位選手的報名 */
async function teamEvent(
  names: string[],
  options: Partial<FormatOptions> = {},
  clubId: number | null = null,
  teams = names.length,
  format: 'team' | 'team_round_robin' = 'team',
) {
  const [season] = await db
    .insert(seasons)
    .values({ name: '團體賽季', startsAt: new Date(Date.now() - 86400000), endsAt: new Date(Date.now() + 86400000) })
    .returning();
  const [event] = await db
    .insert(events)
    .values({
      name: '團體賽',
      venueId: 'taipei',
      seasonId: season!.id,
      startsAt: new Date(),
      capacity: teams,
      state: 'registration',
      format,
      pointsRule: { bands: [{ maxParticipants: null, table: [5, 3] }] },
      formatOptions: {
        seeding: 'registration',
        thirdPlaceMatch: false,
        swissRounds: 3,
        pointsToWin: 4,
        placings: null,
        playoffSize: null,
        maxEntries: 1,
        teamSize: 2,
        ...options,
      },
    })
    .returning();
  const admin = await staff('admin');
  const players = new Map<string, ReturnType<typeof request.agent>>();
  for (const name of names) {
    const agent = request.agent(app);
    players.set(name, agent);
    await agent.post('/api/members/dev-login').send({ name }).expect(200);
    await agent.patch('/api/members/me').send({ displayName: name }).expect(200);
    if (clubId !== null) await joinTeam(agent, clubId);
    await agent.post(`/api/members/events/${event!.id}/entries`).expect(201);
    const me = await agent.get('/api/members/me').expect(200);
    await admin.post(`/api/staff/events/${event!.id}/check-in`).send({ code: checkInCode(me.body.id) }).expect(200);
  }
  const detail = (await admin.get(`/api/staff/events/${event!.id}`).expect(200)).body as StaffEventDetail;
  const entryOf = (name: string) => detail.entries.find((e) => e.name === name)!.id;
  return { eventId: event!.id, seasonId: season!.id, admin, entryOf, player: (name: string) => players.get(name)! };
}

async function makeSquad(admin: Awaited<ReturnType<typeof staff>>, eventId: number, name: string, members: number[]) {
  const created = (await admin.post(`/api/staff/events/${eventId}/squads`).send({ name }).expect(201)).body as StaffEventDetail;
  const squad = created.squads.find((s) => s.name === name)!;
  for (const entryId of members) await admin.put(`/api/staff/events/${eventId}/entries/${entryId}/squad`).send({ squadId: squad.id }).expect(200);
  return squad.id;
}

describe('團體賽', () => {
  it('名額以隊伍計：可收人數是隊伍數乘每隊人數，超過才列候補', async () => {
    // 1 隊、每隊 2 人；用 helper 報名的 2 人剛好填滿
    const { eventId, admin } = await teamEvent(['阿光', '小明'], {}, null, 1);
    const summary = (await admin.get(`/api/staff/events/${eventId}`).expect(200)).body as StaffEventDetail;
    expect(summary).toMatchObject({ capacity: 1, seats: 2, teamSize: 2, confirmed: 2 });

    const late = request.agent(app);
    await late.post('/api/members/dev-login').send({ name: '小華' }).expect(200);
    await late.patch('/api/members/me').send({ displayName: '小華' }).expect(200);
    await late.post(`/api/members/events/${eventId}/entries`).expect(201);
    let detail = (await admin.get(`/api/staff/events/${eventId}`).expect(200)).body as StaffEventDetail;
    expect(detail.entries.find((e) => e.name === '小華')?.status).toBe('waitlisted');

    // 每隊改 3 人，1 隊就收得下 3 人，候補立刻轉正取
    await admin.patch(`/api/staff/events/${eventId}`).send({ formatOptions: { ...detail.formatOptions, teamSize: 3 } }).expect(200);
    detail = (await admin.get(`/api/staff/events/${eventId}`).expect(200)).body as StaffEventDetail;
    expect(detail).toMatchObject({ capacity: 1, seats: 3, confirmed: 3, waitlisted: 0 });

    // 改回每隊 2 人、維持 1 隊只收得下 2 人，少於目前 3 位正取，要擋下來且不改動設定
    const bad = await admin.patch(`/api/staff/events/${eventId}`).send({ formatOptions: { ...detail.formatOptions, teamSize: 2 } });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toContain('至少要 2 隊名額');
    detail = (await admin.get(`/api/staff/events/${eventId}`).expect(200)).body as StaffEventDetail;
    expect(detail.formatOptions.teamSize).toBe(3);

    // 同時改成 2 隊就可以
    await admin.patch(`/api/staff/events/${eventId}`).send({ capacity: 2, formatOptions: { ...detail.formatOptions, teamSize: 2 } }).expect(200);
    detail = (await admin.get(`/api/staff/events/${eventId}`).expect(200)).body as StaffEventDetail;
    expect(detail).toMatchObject({ capacity: 2, seats: 4, confirmed: 3 });
  });

  it('現場組隊、隊伍單淘汰、隊員各自得分累計到隊伍，結算時隊員拿隊伍名次與積分', async () => {
    const { eventId, seasonId, admin, entryOf } = await teamEvent(['A1', 'A2', 'B1', 'B2']);

    // 沒分隊不能開賽
    const unassigned = await admin.post(`/api/staff/events/${eventId}/start`).expect(400);
    expect(unassigned.body.error).toContain('還有選手沒有分隊');

    const red = await makeSquad(admin, eventId, '紅隊', [entryOf('A1'), entryOf('A2')]);
    await admin.post(`/api/staff/events/${eventId}/squads`).send({ name: '紅隊' }).expect(409);
    // 每隊上限 teamSize 人
    const blue = await makeSquad(admin, eventId, '藍隊', [entryOf('B1')]);
    const full = await admin.put(`/api/staff/events/${eventId}/entries/${entryOf('B2')}/squad`).send({ squadId: red }).expect(400);
    expect(full.body.error).toContain('每隊最多 2 人');
    await admin.put(`/api/staff/events/${eventId}/entries/${entryOf('B2')}/squad`).send({ squadId: blue }).expect(200);

    const pub = await request(app).get(`/api/dojo/events/${eventId}`).expect(200);
    expect(pub.body.squads.map((s: { name: string; members: { name: string }[] }) => [s.name, s.members.map((m) => m.name)])).toEqual([
      ['紅隊', ['A1', 'A2']],
      ['藍隊', ['B1', 'B2']],
    ]);

    await admin.post(`/api/staff/events/${eventId}/start`).expect(200);
    expect((await admin.get(`/api/staff/events/${eventId}`).expect(200)).body.participantCount).toBe(4);
    // 開賽後不能再調整隊伍
    await admin.put(`/api/staff/events/${eventId}/entries/${entryOf('B2')}/squad`).send({ squadId: null }).expect(400);

    const board = (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body;
    expect(board.format).toBe('team');
    expect(board.matches).toHaveLength(1);
    const final = board.matches[0] as MatchView;
    expect(final.player1!.name).toBe('紅隊');
    expect(final.player1!.members!.map((m) => m.name)).toEqual(['A1', 'A2']);
    expect(final.player2!.name).toBe('藍隊');

    const ref = await staff('ref1');
    await ref.post(`/api/staff/matches/${final.id}/take`).expect(200);
    const notes = await db.select().from(notifications);
    expect(notes).toHaveLength(4);
    expect(notes.map((n) => n.body)).toContain('「團體賽」紅隊對上藍隊，請全隊到場上準備。');

    const base = `/api/staff/matches/${final.id}/scores`;
    // 團體賽一定要指定得分隊員，而且要是這一隊的人
    await ref.post(base).send({ entryId: final.player1!.entryId, finish: 'spin' }).expect(400);
    await ref.post(base).send({ entryId: final.player1!.entryId, finish: 'spin', memberEntryId: entryOf('B1') }).expect(400);
    // 第一輪：A1 對 B1 → A1 旋轉 +1；A2 對 B2 → B2 爆裂 +2，沒人到 4 分
    await ref.post(base).send({ entryId: final.player1!.entryId, finish: 'spin', memberEntryId: entryOf('A1') }).expect(201);
    await ref.post(base).send({ entryId: final.player2!.entryId, finish: 'burst', memberEntryId: entryOf('B2') }).expect(201);
    await ref.post(`/api/staff/matches/${final.id}/complete`).expect(400);
    // 重新排出場順序：A2 對 B1 → A2 極限 +3，紅隊 4 分獲勝
    const scored = await ref.post(base).send({ entryId: final.player1!.entryId, finish: 'xtreme', memberEntryId: entryOf('A2') }).expect(201);
    expect(scored.body.score1).toBe(4);
    expect(scored.body.score2).toBe(2);
    expect(scored.body.scores.map((s: { memberEntryId: number }) => s.memberEntryId)).toEqual([entryOf('A1'), entryOf('B2'), entryOf('A2')]);
    const done = await ref.post(`/api/staff/matches/${final.id}/complete`).expect(200);
    expect(done.body.winnerEntryId).toBe(final.player1!.entryId);

    await ref.post(`/api/staff/events/${eventId}/finish`).expect(200);
    const detail = (await admin.get(`/api/staff/events/${eventId}`).expect(200)).body as StaffEventDetail;
    const result = Object.fromEntries(detail.entries.map((e) => [e.name, [e.finalRank, e.points]]));
    expect(result).toEqual({ A1: [1, 5], A2: [1, 5], B1: [2, 3], B2: [2, 3] });

    const rankings = await request(app).get(`/api/dojo/rankings?season=${seasonId}`).expect(200);
    expect(rankings.body.map((r: { name: string; points: number }) => [r.name, r.points]).sort()).toEqual([
      ['A1', 5],
      ['A2', 5],
      ['B1', 3],
      ['B2', 3],
    ]);
  });

  it('可以分別關掉個人積分與戰隊積分', async () => {
    const [club] = await db.insert(teams).values({ name: '星環戰隊' }).returning();
    const { eventId, seasonId, admin, entryOf } = await teamEvent(['A1', 'A2', 'B1', 'B2'], { teamIndividualPoints: false, teamClubPoints: true }, club!.id);
    await makeSquad(admin, eventId, '紅隊', [entryOf('A1'), entryOf('A2')]);
    await makeSquad(admin, eventId, '藍隊', [entryOf('B1'), entryOf('B2')]);
    await admin.post(`/api/staff/events/${eventId}/start`).expect(200);
    const [final] = (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body.matches as MatchView[];
    await admin.post(`/api/staff/matches/${final!.id}/take`).expect(200);
    await admin
      .post(`/api/staff/matches/${final!.id}/scores`)
      .send({ entryId: final!.player2!.entryId, finish: 'xtreme', memberEntryId: entryOf('B1') })
      .expect(201);
    await admin
      .post(`/api/staff/matches/${final!.id}/scores`)
      .send({ entryId: final!.player2!.entryId, finish: 'spin', memberEntryId: entryOf('B2') })
      .expect(201);
    await admin.post(`/api/staff/matches/${final!.id}/complete`).expect(200);
    await admin.post(`/api/staff/events/${eventId}/finish`).expect(200);

    // 個人排行榜不計，戰隊排行榜計入隊員的名次積分：藍隊 2×5 + 紅隊 2×3
    expect((await request(app).get(`/api/dojo/rankings?season=${seasonId}`).expect(200)).body).toEqual([]);
    const clubs = (await request(app).get(`/api/dojo/teams?season=${seasonId}`).expect(200)).body;
    expect(clubs).toHaveLength(1);
    expect(clubs[0].points).toBe(16);

    // 兩者都關掉時只記名次
    await db.update(events).set({ formatOptions: sql`format_options || '{"teamClubPoints": false}'::jsonb` });
    expect((await request(app).get(`/api/dojo/teams?season=${seasonId}`).expect(200)).body).toEqual([]);
  });

  it('隊伍人數不符時不能開賽，撤回賽程後可以重新分隊', async () => {
    const { eventId, admin, entryOf } = await teamEvent(['A1', 'A2', 'B1', 'B2', 'C1', 'C2']);
    await makeSquad(admin, eventId, '紅隊', [entryOf('A1'), entryOf('A2')]);
    await makeSquad(admin, eventId, '藍隊', [entryOf('B1'), entryOf('B2'), entryOf('C1')].slice(0, 2));
    const green = await makeSquad(admin, eventId, '綠隊', [entryOf('C1')]);
    await admin.put(`/api/staff/events/${eventId}/entries/${entryOf('C2')}/squad`).send({ squadId: null }).expect(200);
    const short = await admin.post(`/api/staff/events/${eventId}/start`).expect(400);
    expect(short.body.error).toContain('還有選手沒有分隊：C2');
    await admin.put(`/api/staff/events/${eventId}/entries/${entryOf('C2')}/squad`).send({ squadId: green }).expect(200);
    await admin.post(`/api/staff/events/${eventId}/start`).expect(200);
    // 3 隊：一隊輪空直接晉級
    const board = (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body;
    expect(board.matches.some((m: MatchView) => m.isBye)).toBe(true);

    await admin.post(`/api/staff/events/${eventId}/reopen-check-in`).expect(200);
    await admin.delete(`/api/staff/events/${eventId}/squads/${green}`).expect(200);
    const detail = (await admin.get(`/api/staff/events/${eventId}`).expect(200)).body as StaffEventDetail;
    expect(detail.squads.map((s) => s.name)).toEqual(['紅隊', '藍隊']);
    expect(detail.entries.find((e) => e.name === 'C1')!.squadId).toBeNull();
  });

  it('選手自己建隊、用代碼加入，隊長可以移出隊員與換代碼，退出時隊長交棒、最後一人退出隊伍解散', async () => {
    const { eventId, admin, player } = await teamEvent(['A1', 'A2', 'B1', 'B2']);
    const base = `/api/members/events/${eventId}/squads`;

    const created = await player('A1').post(base).send({ name: '火焰隊' }).expect(201);
    expect(created.body.mySquad.isCaptain).toBe(true);
    const code = created.body.mySquad.joinCode as string;
    expect(code).toMatch(/^[2-9A-HJ-NP-Z]{6}$/);
    await player('A1').post(base).send({ name: '第二隊' }).expect(400);

    // 公開的賽事頁不會帶出代碼；工作人員看得到
    const pub = await request(app).get(`/api/dojo/events/${eventId}`).expect(200);
    expect(pub.body.squads[0].joinCode).toBeUndefined();
    expect(pub.body.mySquad).toBeNull();
    const staffView = (await admin.get(`/api/staff/events/${eventId}`).expect(200)).body as StaffEventDetail;
    expect(staffView.squads[0]!.joinCode).toBe(code);

    // 代碼不分大小寫、可以夾空白或連字號
    await player('B1').post(`${base}/join`).send({ code: 'ZZZZZZ' }).expect(404);
    const joined = await player('A2').post(`${base}/join`).send({ code: `${code.slice(0, 3).toLowerCase()}-${code.slice(3)}` }).expect(200);
    expect(joined.body.mySquad).toMatchObject({ isCaptain: false, joinCode: code });
    const full = await player('B1').post(`${base}/join`).send({ code }).expect(400);
    expect(full.body.error).toContain('已經滿了');

    // 只有隊長能移出隊員、換代碼
    await player('A2').post(`${base}/code`).expect(403);
    const regenerated = await player('A1').post(`${base}/code`).expect(200);
    expect(regenerated.body.mySquad.joinCode).not.toBe(code);
    const a2 = joined.body.mySquad.entryId as number;
    await player('A2').post(`${base}/remove`).send({ entryId: created.body.mySquad.entryId }).expect(403);
    await player('A1').post(`${base}/remove`).send({ entryId: a2 }).expect(200);
    expect((await player('A2').get(`/api/dojo/events/${eventId}`).expect(200)).body.mySquad).toBeNull();

    // 最後一人退出，隊伍解散
    await player('A1').post(`${base}/leave`).expect(200);
    expect((await admin.get(`/api/staff/events/${eventId}`).expect(200)).body.squads).toEqual([]);

    // 隊長退出時由最早加入的隊員接任
    const b = await player('B1').post(base).send({ name: '雷霆隊' }).expect(201);
    await player('B2').post(`${base}/join`).send({ code: b.body.mySquad.joinCode }).expect(200);
    await player('B1').post(`${base}/leave`).expect(200);
    const handover = await player('B2').get(`/api/dojo/events/${eventId}`).expect(200);
    expect(handover.body.mySquad.isCaptain).toBe(true);
    expect(handover.body.squads.map((s: { name: string; members: unknown[] }) => [s.name, s.members.length])).toEqual([['雷霆隊', 1]]);

    // 取消報名就離開隊伍
    await player('B1').post(`${base}/join`).send({ code: b.body.mySquad.joinCode }).expect(200);
    const mine = (await player('B1').get(`/api/dojo/events/${eventId}`).expect(200)).body;
    await player('B1').post(`/api/members/entries/${mine.myEntries[0].id}/cancel`).expect(200);
    expect((await admin.get(`/api/staff/events/${eventId}`).expect(200)).body.entries.find((e: { name: string }) => e.name === 'B1').squadId).toBeNull();
  });

  it('沒報名不能組隊，開賽後隊伍鎖定', async () => {
    const { eventId, admin, player } = await teamEvent(['A1', 'A2', 'B1', 'B2']);
    const base = `/api/members/events/${eventId}/squads`;
    const outsider = request.agent(app);
    await outsider.post('/api/members/dev-login').send({ name: '路人' }).expect(200);
    await outsider.patch('/api/members/me').send({ displayName: '路人' }).expect(200);
    const blocked = await outsider.post(base).send({ name: '路人隊' }).expect(400);
    expect(blocked.body.error).toContain('請先報名');

    const red = await player('A1').post(base).send({ name: '紅隊' }).expect(201);
    await player('A2').post(`${base}/join`).send({ code: red.body.mySquad.joinCode }).expect(200);
    const blue = await player('B1').post(base).send({ name: '藍隊' }).expect(201);
    await player('B2').post(`${base}/join`).send({ code: blue.body.mySquad.joinCode }).expect(200);
    await admin.post(`/api/staff/events/${eventId}/start`).expect(200);

    const locked = await player('A2').post(`${base}/leave`).expect(400);
    expect(locked.body.error).toContain('隊伍不能再更動');
    const board = (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body;
    expect(board.matches.map((m: MatchView) => [m.player1!.name, m.player2!.name])).toEqual([['紅隊', '藍隊']]);
  });

  it('工作人員可以整隊報到與整隊取消報到', async () => {
    const { eventId, admin, entryOf } = await teamEvent(['A1', 'A2', 'B1', 'B2']);
    const red = await makeSquad(admin, eventId, '紅隊', [entryOf('A1'), entryOf('A2')]);
    const checked = (d: StaffEventDetail) => d.entries.filter((e) => e.squadId === red && e.checkedInAt !== null).length;

    let detail = (await admin.post(`/api/staff/events/${eventId}/squads/${red}/undo-check-in`).expect(200)).body as StaffEventDetail;
    expect(checked(detail)).toBe(0);
    // 其他隊不受影響
    expect(detail.entries.find((e) => e.name === 'B1')!.checkedInAt).not.toBeNull();

    detail = (await admin.post(`/api/staff/events/${eventId}/squads/${red}/check-in`).expect(200)).body as StaffEventDetail;
    expect(checked(detail)).toBe(2);
    // 重複按不會出錯
    await admin.post(`/api/staff/events/${eventId}/squads/${red}/check-in`).expect(200);

    const empty = await makeSquad(admin, eventId, '空隊', []);
    const none = await admin.post(`/api/staff/events/${eventId}/squads/${empty}/check-in`).expect(400);
    expect(none.body.error).toContain('還沒有隊員');

    await admin.post(`/api/staff/events/${eventId}/start`).expect(400);
    await admin.delete(`/api/staff/events/${eventId}/squads/${empty}`).expect(200);
    await makeSquad(admin, eventId, '藍隊', [entryOf('B1'), entryOf('B2')]);
    await admin.post(`/api/staff/events/${eventId}/start`).expect(200);
    const late = await admin.post(`/api/staff/events/${eventId}/squads/${red}/check-in`).expect(400);
    expect(late.body.error).toContain('不開放報到');
  });

  it('買命：隊長整隊再報名，組成新隊伍；首輪不碰到自己，積分依隊伍數計算並加總', async () => {
    const { eventId, seasonId, admin, entryOf, player } = await teamEvent(['A1', 'A2', 'B1', 'B2'], { maxEntries: 2 }, null, 4);
    const base = `/api/members/events/${eventId}/squads`;
    const red = await player('A1').post(base).send({ name: '紅隊' }).expect(201);
    await player('A2').post(`${base}/join`).send({ code: red.body.mySquad.joinCode }).expect(200);
    const blue = await makeSquad(admin, eventId, '藍隊', [entryOf('B1'), entryOf('B2')]);

    // 團體賽的買命要整隊來，選手不能自己再報名
    const solo = await player('A1').post(`/api/members/events/${eventId}/entries`).expect(409);
    expect(solo.body.error).toContain('隊長');
    // 只有隊長可以整隊再報名
    await player('A2').post(`${base}/rebuy`).expect(403);

    const again = (await player('A1').post(`${base}/rebuy`).expect(201)).body;
    expect(again.myEntries.map((e: { life: number }) => e.life)).toEqual([1, 2]);
    expect(again.mySquad.squad.name).toBe('紅隊');
    expect(again.mySquad.timesEntered).toBe(2);
    expect(again.mySquad.otherSquads.map((s: { name: string; members: { name: string }[] }) => [s.name, s.members.map((m) => m.name)])).toEqual([
      ['紅隊 #2', ['A1 #2', 'A2 #2']],
    ]);
    const teammate = (await player('A2').get(`/api/dojo/events/${eventId}`).expect(200)).body;
    expect(teammate.mySquad.otherSquads[0].captainEntryId).not.toBe(teammate.myEntries[1].id);

    const limit = await player('A1').post(`${base}/rebuy`).expect(409);
    expect(limit.body.error).toContain('達到上限');

    // 工作人員也可以替隊伍整隊再報名；隊伍要滿員
    const short = await makeSquad(admin, eventId, '缺人隊', []);
    expect((await admin.post(`/api/staff/events/${eventId}/squads/${short}/rebuy`).expect(400)).body.error).toContain('要滿 2 人');
    await admin.delete(`/api/staff/events/${eventId}/squads/${short}`).expect(200);
    let detail = (await admin.post(`/api/staff/events/${eventId}/squads/${blue}/rebuy`).expect(201)).body as StaffEventDetail;
    expect(detail.squads.map((s) => s.name)).toEqual(['紅隊', '藍隊', '紅隊 #2', '藍隊 #2']);
    expect(detail.entries.filter((e) => e.status === 'confirmed')).toHaveLength(8);

    // 新的報名還沒報到，整隊報到
    for (const squad of detail.squads.filter((s) => s.originSquadId !== null)) {
      detail = (await admin.post(`/api/staff/events/${eventId}/squads/${squad.id}/check-in`).expect(200)).body as StaffEventDetail;
    }
    expect(detail.entries.every((e) => e.checkedInAt !== null)).toBe(true);

    await admin.post(`/api/staff/events/${eventId}/start`).expect(200);
    const board = (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body;
    const firstRound = (board.matches as MatchView[]).filter((m) => m.round === 1 && m.bracket === 'main' && m.stage === 'main');
    const lineage = (name: string) => name.replace(/ #\d+$/, '');
    expect(firstRound).toHaveLength(2);
    for (const m of firstRound) expect(lineage(m.player1!.name)).not.toBe(lineage(m.player2!.name));

    // 積分表依「隊伍數」選檔：4 支籤位但只有 2 隊，套用 2 隊以下那一檔
    await db.update(events).set({ pointsRule: { bands: [{ maxParticipants: 2, table: [5, 3] }, { maxParticipants: null, table: [10, 6, 4, 2] }] } }).where(eq(events.id, eventId));
    // 每場都由第一方的第一位隊員極限加旋轉拿 4 分
    for (;;) {
      const now = (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body;
      const next = (now.matches as MatchView[]).find((m) => m.status !== 'done' && m.player1 && m.player2);
      if (!next) break;
      await admin.post(`/api/staff/matches/${next.id}/take`).expect(200);
      for (const finish of ['xtreme', 'spin']) {
        await admin
          .post(`/api/staff/matches/${next.id}/scores`)
          .send({ entryId: next.player1!.entryId, finish, memberEntryId: next.player1!.members![0]!.entryId })
          .expect(201);
      }
      await admin.post(`/api/staff/matches/${next.id}/complete`).expect(200);
    }
    const fin = await admin.post(`/api/staff/events/${eventId}/finish`);
    expect(fin.body.error ?? null).toBeNull();
    detail = (await admin.get(`/api/staff/events/${eventId}`).expect(200)).body as StaffEventDetail;
    const ranks = detail.squads.map((squad) => {
      const member = detail.entries.find((e) => e.squadId === squad.id)!;
      return [squad.name, member.finalRank, member.points] as const;
    });
    expect(ranks.map(([, rank]) => rank).sort()).toEqual([1, 2, 3, 4]);
    for (const [, rank, points] of ranks) expect(points).toBe(rank === 1 ? 5 : rank === 2 ? 3 : 0);
    // 個人積分是兩次報名的積分加總
    const total = (name: string) =>
      ranks.filter(([squad]) => lineage(squad) === name).reduce((sum, [, , points]) => sum + (points ?? 0), 0);
    const rankings = (await request(app).get(`/api/dojo/rankings?season=${seasonId}`).expect(200)).body as { name: string; points: number }[];
    expect(rankings.find((r) => r.name === 'A1')?.points ?? 0).toBe(total('紅隊'));
    expect(rankings.find((r) => r.name === 'B1')?.points ?? 0).toBe(total('藍隊'));
  });
  it('團體循環賽：每隊與其他隊各打一場，戰績表列隊名，隊員拿隊伍名次；可設決賽圈', async () => {
    const names = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
    const { eventId, admin, entryOf } = await teamEvent(names, {}, null, 3, 'team_round_robin');
    await makeSquad(admin, eventId, '紅隊', [entryOf('A1'), entryOf('A2')]);
    await makeSquad(admin, eventId, '藍隊', [entryOf('B1'), entryOf('B2')]);
    await makeSquad(admin, eventId, '綠隊', [entryOf('C1'), entryOf('C2')]);
    await admin.post(`/api/staff/events/${eventId}/start`).expect(200);

    const board = (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body;
    const matches = board.matches as MatchView[];
    // 3 隊：每隊打 2 場，共 3 場、3 輪（每輪一隊休息）
    expect(matches).toHaveLength(3);
    expect(new Set(matches.map((m) => m.round)).size).toBe(3);
    const pairs = matches.map((m) => [m.player1!.name, m.player2!.name].sort().join('-')).sort();
    expect(pairs).toEqual([['紅隊', '藍隊'], ['紅隊', '綠隊'], ['藍隊', '綠隊']].map((p) => p.sort().join('-')).sort());

    // 紅隊全勝、藍隊勝綠隊：用名字決定勝方
    const strength: Record<string, number> = { 紅隊: 3, 藍隊: 2, 綠隊: 1 };
    const win = async (m: MatchView) => {
      const side = strength[m.player1!.name]! > strength[m.player2!.name]! ? m.player1! : m.player2!;
      await admin.post(`/api/staff/matches/${m.id}/take`).expect(200);
      const base = `/api/staff/matches/${m.id}/scores`;
      await admin.post(base).send({ entryId: side.entryId, finish: 'xtreme', memberEntryId: side.members![0]!.entryId }).expect(201);
      await admin.post(base).send({ entryId: side.entryId, finish: 'spin', memberEntryId: side.members![1]!.entryId }).expect(201);
      await admin.post(`/api/staff/matches/${m.id}/complete`).expect(200);
    };
    for (const m of matches) await win(m);

    const after = (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body;
    expect(after.standings.map((s: { name: string; teamName: string; wins: number }) => [s.name, s.teamName, s.wins])).toEqual([
      ['紅隊', 'A1、A2', 2],
      ['藍隊', 'B1、B2', 1],
      ['綠隊', 'C1、C2', 0],
    ]);
    await admin.post(`/api/staff/events/${eventId}/finish`).expect(200);
    const detail = (await admin.get(`/api/staff/events/${eventId}`).expect(200)).body as StaffEventDetail;
    expect(Object.fromEntries(detail.entries.map((e) => [e.name, e.finalRank]))).toEqual({ A1: 1, A2: 1, B1: 2, B2: 2, C1: 3, C2: 3 });

    // 取前 2 隊打決賽圈：循環賽打完後才產生，決賽結果決定冠亞軍
    const playoff = await teamEvent(names.map((n) => `${n}x`), { playoffSize: 2 }, null, 3, 'team_round_robin');
    await makeSquad(playoff.admin, playoff.eventId, '紅隊', [playoff.entryOf('A1x'), playoff.entryOf('A2x')]);
    await makeSquad(playoff.admin, playoff.eventId, '藍隊', [playoff.entryOf('B1x'), playoff.entryOf('B2x')]);
    await makeSquad(playoff.admin, playoff.eventId, '綠隊', [playoff.entryOf('C1x'), playoff.entryOf('C2x')]);
    await playoff.admin.post(`/api/staff/events/${playoff.eventId}/start`).expect(200);
    const groups = (await playoff.admin.get(`/api/staff/events/${playoff.eventId}/board`).expect(200)).body.matches as MatchView[];
    for (const m of groups) await win(m);
    const stage = (await playoff.admin.get(`/api/staff/events/${playoff.eventId}/board`).expect(200)).body.matches as MatchView[];
    const final = stage.filter((m) => m.stage === 'playoff');
    expect(final).toHaveLength(1);
    expect([final[0]!.player1!.name, final[0]!.player2!.name]).toEqual(['紅隊', '藍隊']);
    // 決賽藍隊爆冷
    strength['藍隊'] = 4;
    await win(final[0]!);
    await playoff.admin.post(`/api/staff/events/${playoff.eventId}/finish`).expect(200);
    const ranks = (await playoff.admin.get(`/api/staff/events/${playoff.eventId}`).expect(200)).body as StaffEventDetail;
    expect(Object.fromEntries(ranks.entries.map((e) => [e.name, e.finalRank]))).toEqual({ A1x: 2, A2x: 2, B1x: 1, B2x: 1, C1x: 3, C2x: 3 });
  });

  it('團體循環賽：隊伍完全同分時和單人循環賽一樣打加賽，加賽打完才能結算', async () => {
    const names = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
    const { eventId, admin, entryOf } = await teamEvent(names, {}, null, 3, 'team_round_robin');
    await makeSquad(admin, eventId, '紅隊', [entryOf('A1'), entryOf('A2')]);
    await makeSquad(admin, eventId, '藍隊', [entryOf('B1'), entryOf('B2')]);
    await makeSquad(admin, eventId, '綠隊', [entryOf('C1'), entryOf('C2')]);
    await admin.post(`/api/staff/events/${eventId}/start`).expect(200);

    const play = async (m: MatchView, winner: string) => {
      const side = m.player1!.name === winner ? m.player1! : m.player2!;
      await admin.post(`/api/staff/matches/${m.id}/take`).expect(200);
      const base = `/api/staff/matches/${m.id}/scores`;
      await admin.post(base).send({ entryId: side.entryId, finish: 'xtreme', memberEntryId: side.members![0]!.entryId }).expect(201);
      await admin.post(base).send({ entryId: side.entryId, finish: 'spin', memberEntryId: side.members![1]!.entryId }).expect(201);
      await admin.post(`/api/staff/matches/${m.id}/complete`).expect(200);
    };
    const board = async () => (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body as { matches: MatchView[]; canFinish: boolean; standings: { name: string }[] };

    // 紅勝藍、藍勝綠、綠勝紅，比分都一樣：三隊勝場、得失分、總得分完全相同
    const cycle: Record<string, string> = { '紅隊-藍隊': '紅隊', '綠隊-藍隊': '藍隊', '紅隊-綠隊': '綠隊' };
    const key = (m: MatchView) => [m.player1!.name, m.player2!.name].sort().join('-');
    for (const m of (await board()).matches) await play(m, cycle[key(m)]!);

    let state = await board();
    const tiebreak = state.matches.filter((m) => m.stage === 'tiebreak');
    expect(tiebreak.map(key).sort()).toEqual(['紅隊-綠隊', '紅隊-藍隊', '綠隊-藍隊']);
    expect(tiebreak.every((m) => m.player1!.members?.length === 2 && m.player2!.members?.length === 2)).toBe(true);
    expect(state.canFinish).toBe(false);
    expect((await admin.post(`/api/staff/events/${eventId}/finish`)).status).toBe(400);

    // 小循環分出高下：藍隊全勝、紅隊勝綠隊
    const order = ['藍隊', '紅隊', '綠隊'];
    for (const m of tiebreak) await play(m, order.find((n) => n === m.player1!.name || n === m.player2!.name)!);
    state = await board();
    expect(state.canFinish).toBe(true);
    expect(state.standings.map((s) => s.name)).toEqual(order);
    await admin.post(`/api/staff/events/${eventId}/finish`).expect(200);
    const detail = (await admin.get(`/api/staff/events/${eventId}`).expect(200)).body as StaffEventDetail;
    expect(Object.fromEntries(detail.entries.map((e) => [e.name, e.finalRank]))).toEqual({ A1: 2, A2: 2, B1: 1, B2: 1, C1: 3, C2: 3 });
  });

  it('團體循環賽不開放買命', async () => {
    const { eventId, admin } = await teamEvent(['A1', 'A2'], {}, null, 2, 'team_round_robin');
    const detail = (await admin.get(`/api/staff/events/${eventId}`).expect(200)).body as StaffEventDetail;
    const res = await admin.patch(`/api/staff/events/${eventId}`).send({ formatOptions: { ...detail.formatOptions, maxEntries: 2 } });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('買命');
  });
});
