import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { checkInCode, hashPassword } from './auth/crypto.js';
import { db, pool } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { auditLogs, entries, events, matches, notifications, seasons, staffAccounts, teams, users, userTitles, venues } from './db/schema.js';
import type { FormatOptions, MatchView } from '@funplanet/shared';
import { moveToTeam } from './services/members.js';
import { grantTitles } from './services/titles.js';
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
    sql`truncate site_notice, team_announcements, point_ledger, redemptions, products, missions, user_titles, audit_logs, team_join_requests, team_point_adjustments, season_point_adjustments, notifications, push_subscriptions, scores, matches, entries, event_photos, events, sessions, oauth_accounts, users, teams, seasons, staff_accounts, venues restart identity cascade`,
  );
  await db.insert(venues).values({ id: 'taipei', name: '台北' });
  await db.insert(staffAccounts).values([
    { username: 'admin', displayName: '站長', role: 'admin', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
    // ref1 已被開放幫選手報到；ref2 維持預設（不能報到）
    { username: 'ref1', displayName: '裁判一', role: 'referee', canCheckIn: true, passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
    { username: 'ref2', displayName: '裁判二', role: 'referee', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false },
  ]);
});

async function member(name: string) {
  const agent = request.agent(app);
  await agent.post('/api/members/dev-login').send({ name }).expect(200);
  await agent.patch('/api/members/me').send({ displayName: name }).expect(200);
  return agent;
}

async function staff(username: string) {
  const agent = request.agent(app);
  await agent.post('/api/staff/auth/login').send({ username, password: PASSWORD }).expect(200);
  return agent;
}

type EventValues = typeof events.$inferInsert;

async function openEvent(capacity: number, pointsToWin = 4, values: Partial<EventValues> = {}, options: Partial<FormatOptions> = {}) {
  const [event] = await db
    .insert(events)
    .values({
      name: '測試賽',
      venueId: 'taipei',
      startsAt: new Date(),
      capacity,
      state: 'registration',
      formatOptions: { seeding: 'registration', thirdPlaceMatch: false, swissRounds: 3, pointsToWin, placings: null, playoffSize: null, maxEntries: 1, ...options },
      ...values,
    })
    .returning();
  return event!.id;
}

describe('報名', () => {
  it('同時搶報名時正取不超過名額，其餘進候補', async () => {
    const eventId = await openEvent(4);
    const players = await Promise.all(Array.from({ length: 10 }, (_, i) => member(`選手${i}`)));
    const results = await Promise.all(players.map((p) => p.post(`/api/members/events/${eventId}/entries`)));
    expect(results.every((r) => r.status === 201)).toBe(true);
    const detail = await request(app).get(`/api/dojo/events/${eventId}`).expect(200);
    expect(detail.body.confirmed).toBe(4);
    expect(detail.body.waitlisted).toBe(6);
  });

  it('未填選手資料不能報名，重複報名會被拒絕', async () => {
    const eventId = await openEvent(4);
    const fresh = request.agent(app);
    await fresh.post('/api/members/dev-login').send({ name: '新來的' }).expect(200);
    const blocked = await fresh.post(`/api/members/events/${eventId}/entries`);
    expect(blocked.status).toBe(400);

    const p = await member('阿光');
    await p.post(`/api/members/events/${eventId}/entries`).expect(201);
    const again = await p.post(`/api/members/events/${eventId}/entries`);
    expect(again.status).toBe(409);
  });

  it('正取取消後，第一順位候補轉正取並收到通知', async () => {
    const eventId = await openEvent(1);
    const a = await member('甲');
    const b = await member('乙');
    const first = await a.post(`/api/members/events/${eventId}/entries`).expect(201);
    const second = await b.post(`/api/members/events/${eventId}/entries`).expect(201);
    expect(second.body.myEntries[0].status).toBe('waitlisted');
    expect(second.body.myEntries[0].waitlistPosition).toBe(1);

    await a.post(`/api/members/entries/${first.body.myEntries[0].id}/cancel`).expect(200);
    const after = await b.get(`/api/dojo/events/${eventId}`).expect(200);
    expect(after.body.myEntries[0].status).toBe('confirmed');
    const notes = await b.get('/api/members/notifications').expect(200);
    expect(notes.body[0].title).toBe('候補轉正取');
    expect(await db.select().from(notifications)).toHaveLength(1);
  });
});

describe('工作人員帳號管理', () => {
  it('管理員可以變更帳號名稱，舊帳號不能再登入、新帳號可以', async () => {
    const admin = await staff('admin');
    const list = (await admin.get('/api/staff/accounts').expect(200)).body as { id: number; username: string }[];
    const ref1 = list.find((a) => a.username === 'ref1')!;
    await admin.patch(`/api/staff/accounts/${ref1.id}`).send({ username: 'ref2' }).expect(409);
    await admin.patch(`/api/staff/accounts/${ref1.id}`).send({ username: 'Bad Name' }).expect(400);
    await admin.patch(`/api/staff/accounts/${ref1.id}`).send({ username: 'deleted.x' }).expect(400);
    const renamed = await admin.patch(`/api/staff/accounts/${ref1.id}`).send({ username: 'judge.one' }).expect(200);
    expect(renamed.body.username).toBe('judge.one');
    await request(app).post('/api/staff/auth/login').send({ username: 'ref1', password: PASSWORD }).expect(401);
    await staff('judge.one');
  });

  it('刪除帳號後登入狀態失效、從列表消失，原帳號名稱可以再用，不能刪自己', async () => {
    const admin = await staff('admin');
    const ref = await staff('ref1');
    const list = (await admin.get('/api/staff/accounts').expect(200)).body as { id: number; username: string }[];
    const me = list.find((a) => a.username === 'admin')!;
    const ref1 = list.find((a) => a.username === 'ref1')!;
    await admin.delete(`/api/staff/accounts/${me.id}`).expect(403);
    await ref.delete(`/api/staff/accounts/${ref1.id}`).expect(403);

    await admin.delete(`/api/staff/accounts/${ref1.id}`).expect(204);
    await ref.get('/api/staff/events').expect(401);
    await request(app).post('/api/staff/auth/login').send({ username: 'ref1', password: PASSWORD }).expect(401);
    const after = (await admin.get('/api/staff/accounts').expect(200)).body as { username: string }[];
    expect(after.map((a) => a.username)).toEqual(['admin', 'ref2']);
    await admin.delete(`/api/staff/accounts/${ref1.id}`).expect(404);
    await admin.patch(`/api/staff/accounts/${ref1.id}`).send({ active: true }).expect(404);
    await admin.post(`/api/staff/accounts/${ref1.id}/reset-password`).expect(404);

    await admin.post('/api/staff/accounts').send({ username: 'ref1', displayName: '新裁判', role: 'referee' }).expect(201);
  });
});

describe('工作人員權限', () => {
  it('未登入或權限不足時擋下', async () => {
    await request(app).get('/api/staff/events').expect(401);
    const ref = await staff('ref1');
    await ref.post('/api/staff/events').send({}).expect(403);
    await ref.get('/api/staff/accounts').expect(403);
  });

  it('裁判可報到與取消報到，仍不能變更其他賽事設定', async () => {
    const eventId = await openEvent(1);
    const ref = await staff('ref1');
    const first = await member('正取選手');
    const second = await member('候補選手');
    const registered = await first.post(`/api/members/events/${eventId}/entries`).expect(201);
    const entryId = registered.body.myEntries[0].id;
    await second.post(`/api/members/events/${eventId}/entries`).expect(201);
    const me = await second.get('/api/members/me').expect(200);
    const code = checkInCode(me.body.id);

    await request(app).post(`/api/staff/entries/${entryId}/check-in`).expect(401);
    await first.post(`/api/staff/events/${eventId}/check-in`).send({ code }).expect(401);
    await ref.get(`/api/staff/events/${eventId}`).expect(200);
    const checked = await ref.post(`/api/staff/entries/${entryId}/check-in`).expect(200);
    expect(checked.body.entries.find((e: { id: number }) => e.id === entryId).checkedInAt).toBeTruthy();
    const [saved] = await db.select().from(entries).where(eq(entries.id, entryId));
    const [refAccount] = await db.select().from(staffAccounts).where(eq(staffAccounts.username, 'ref1'));
    expect(saved!.checkedInBy).toBe(refAccount!.id);

    await db.update(events).set({ state: 'check_in' }).where(eq(events.id, eventId));
    const scanned = await ref.post(`/api/staff/events/${eventId}/check-in`).send({ code }).expect(200);
    expect(scanned.body).toMatchObject({ status: 'waitlisted', checkedInCount: 1, alreadyCheckedIn: false });
    const repeated = await ref.post(`/api/staff/events/${eventId}/check-in`).send({ code }).expect(200);
    expect(repeated.body).toMatchObject({ checkedInCount: 0, alreadyCheckedIn: true });
    await ref.post(`/api/staff/events/${eventId}/check-in`).send({ code: 'FP1.1.forged' }).expect(400);

    const undone = await ref.post(`/api/staff/entries/${entryId}/undo-check-in`).expect(200);
    expect(undone.body.entries.find((e: { id: number }) => e.id === entryId).checkedInAt).toBeNull();
    const [cleared] = await db.select().from(entries).where(eq(entries.id, entryId));
    expect(cleared!.checkedInBy).toBeNull();
    await ref.post(`/api/staff/entries/${entryId}/reserve`).send({ reserved: true }).expect(200);
    await ref.post(`/api/staff/events/${eventId}/entries`).send({ userId: me.body.id, reserved: true }).expect(409);
    await ref.post(`/api/staff/events/${eventId}/state`).send({ state: 'cancelled' }).expect(403);
    await ref.post(`/api/staff/events/${eventId}/reopen-check-in`).expect(403);
    await ref.post(`/api/staff/events/${eventId}/start`).expect(400);

    await db.update(events).set({ state: 'running' }).where(eq(events.id, eventId));
    await ref.post(`/api/staff/entries/${entryId}/undo-check-in`).expect(400);
    await ref.post(`/api/staff/entries/${entryId}/check-in`).expect(400);
    await ref.post(`/api/staff/events/${eventId}/check-in`).send({ code }).expect(400);
  });

  it('裁判預設不能幫選手報到，管理員開放後才可以', async () => {
    const eventId = await openEvent(2);
    const admin = await staff('admin');
    const ref = await staff('ref2');
    const player = await member('選手');
    const entryId = (await player.post(`/api/members/events/${eventId}/entries`).expect(201)).body.myEntries[0].id;
    const playerId = (await player.get('/api/members/me').expect(200)).body.id;
    const code = checkInCode(playerId);

    expect((await ref.get('/api/staff/me').expect(200)).body.canCheckIn).toBe(false);
    await ref.post(`/api/staff/entries/${entryId}/check-in`).expect(403);
    await ref.post(`/api/staff/events/${eventId}/check-in`).send({ code }).expect(403);
    // 其他裁判權限不受影響
    await ref.post(`/api/staff/entries/${entryId}/reserve`).send({ reserved: true }).expect(200);

    // 只有管理員能開放
    const list = (await admin.get('/api/staff/accounts').expect(200)).body as { id: number; username: string; canCheckIn: boolean }[];
    const ref2 = list.find((a) => a.username === 'ref2')!;
    expect(ref2.canCheckIn).toBe(false);
    await ref.patch(`/api/staff/accounts/${ref2.id}`).send({ canCheckIn: true }).expect(403);
    const opened = await admin.patch(`/api/staff/accounts/${ref2.id}`).send({ canCheckIn: true }).expect(200);
    expect(opened.body.canCheckIn).toBe(true);

    expect((await ref.get('/api/staff/me').expect(200)).body.canCheckIn).toBe(true);
    await ref.post(`/api/staff/entries/${entryId}/check-in`).expect(200);
    await ref.post(`/api/staff/entries/${entryId}/undo-check-in`).expect(200);
    await ref.post(`/api/staff/events/${eventId}/check-in`).send({ code }).expect(200);

    // 關閉後立即生效，取消報到也一起擋下
    await admin.patch(`/api/staff/accounts/${ref2.id}`).send({ canCheckIn: false }).expect(200);
    await ref.post(`/api/staff/entries/${entryId}/undo-check-in`).expect(403);

    // 新建的裁判預設關閉；工作人員不需要開放就能報到
    const created = await admin.post('/api/staff/accounts').send({ username: 'ref3', displayName: '裁判三', role: 'referee' }).expect(201);
    expect(created.body.account.canCheckIn).toBe(false);
    await admin.post(`/api/staff/entries/${entryId}/undo-check-in`).expect(200);
  });

  it('新密碼至少 8 碼，7 碼拒絕且 8 碼可以登入', async () => {
    const admin = await staff('admin');
    const rejected = await admin.post('/api/staff/auth/password').send({ currentPassword: PASSWORD, newPassword: 'abc1234' }).expect(400);
    expect(rejected.body.error).toContain('新密碼至少 8 個字元');
    await admin.post('/api/staff/auth/password').send({ currentPassword: PASSWORD, newPassword: 'abc12345' }).expect(200);
    await request(app).post('/api/staff/auth/login').send({ username: 'admin', password: 'abc12345' }).expect(200);
    await request(app).post('/api/staff/auth/login').send({ username: 'admin', password: PASSWORD }).expect(401);
  });

  it('裁判可開始比賽，開賽後不能取消報到或再次開賽', async () => {
    const eventId = await openEvent(2);
    const ref = await staff('ref1');
    const entryIds: number[] = [];
    for (const name of ['開賽甲', '開賽乙']) {
      const player = await member(name);
      const result = await player.post(`/api/members/events/${eventId}/entries`).expect(201);
      const entryId = result.body.myEntries[0].id;
      entryIds.push(entryId);
      await ref.post(`/api/staff/entries/${entryId}/check-in`).expect(200);
    }
    await request(app).post(`/api/staff/events/${eventId}/start`).expect(401);
    await request(app).post(`/api/staff/entries/${entryIds[0]}/undo-check-in`).expect(401);
    const started = await ref.post(`/api/staff/events/${eventId}/start`).expect(200);
    expect(started.body.state).toBe('running');
    const board = await ref.get(`/api/staff/events/${eventId}/board`).expect(200);
    expect(board.body.matches.length).toBeGreaterThan(0);
    await ref.post(`/api/staff/events/${eventId}/start`).expect(400);
    await ref.post(`/api/staff/entries/${entryIds[0]}/undo-check-in`).expect(400);
    const [entry] = await db.select().from(entries).where(eq(entries.id, entryIds[0]!));
    expect(entry!.checkedInAt).not.toBeNull();
  });

  it('裁判可搜尋會員代報名，額滿轉候補且不能修改會員', async () => {
    const eventId = await openEvent(1);
    const ref = await staff('ref1');
    const userIds: number[] = [];
    for (const name of ['代報甲', '代報乙']) {
      const player = await member(name);
      const me = await player.get('/api/members/me').expect(200);
      userIds.push(me.body.id);
      const found = await ref.get('/api/staff/players').query({ q: name }).expect(200);
      expect(found.body).toEqual([expect.objectContaining({ id: me.body.id, displayName: name })]);
      expect(found.body[0]).not.toHaveProperty('email');
      const added = await ref.post(`/api/staff/events/${eventId}/entries`).send({ userId: me.body.id }).expect(201);
      expect(added.body.entries.find((e: { userId: number }) => e.userId === me.body.id).status).toBe(userIds.length === 1 ? 'confirmed' : 'waitlisted');
      await ref.post(`/api/staff/events/${eventId}/entries`).send({ userId: me.body.id }).expect(409);
    }
    await ref.get('/api/staff/players').expect(400);
    await request(app).get('/api/staff/players').query({ q: '代報' }).expect(401);
    await request(app).post(`/api/staff/events/${eventId}/entries`).send({ userId: userIds[0] }).expect(401);
    await ref.patch(`/api/staff/players/${userIds[0]}`).send({ displayName: '修改' }).expect(403);
    await ref.post(`/api/staff/events/${eventId}/entries`).send({ userId: userIds[0], reserved: true }).expect(409);
    await db.update(events).set({ state: 'running' }).where(eq(events.id, eventId));
    await ref.post(`/api/staff/events/${eventId}/entries`).send({ userId: userIds[0] }).expect(400);
  });

  it('裁判可保留與取消保留正取席位，代報名可保留席位並開賽', async () => {
    const eventId = await openEvent(2);
    const ref = await staff('ref1');
    const ids: number[] = [];
    for (const name of ['保留甲', '保留乙']) {
      const player = await member(name);
      const me = await player.get('/api/members/me').expect(200);
      const added = await ref.post(`/api/staff/events/${eventId}/entries`).send({ userId: me.body.id, reserved: true }).expect(201);
      const entry = added.body.entries.find((e: { userId: number }) => e.userId === me.body.id);
      expect(entry).toMatchObject({ reserved: true, checkedInAt: null, status: 'confirmed' });
      ids.push(entry.id);
    }
    const entryId = ids[0]!;
    await request(app).post(`/api/staff/entries/${entryId}/reserve`).send({ reserved: false }).expect(401);
    const unreserved = await ref.post(`/api/staff/entries/${entryId}/reserve`).send({ reserved: false }).expect(200);
    expect(unreserved.body.entries.find((e: { id: number }) => e.id === entryId).reserved).toBe(false);
    await ref.post(`/api/staff/events/${eventId}/start`).expect(400);
    await ref.post(`/api/staff/entries/${entryId}/reserve`).send({ reserved: true }).expect(200);

    const waiting = await member('保留候補');
    const registration = await waiting.post(`/api/members/events/${eventId}/entries`).expect(201);
    const waitingId = registration.body.myEntries[0].id;
    await ref.post(`/api/staff/entries/${waitingId}/reserve`).send({ reserved: true }).expect(400);
    const started = await ref.post(`/api/staff/events/${eventId}/start`).expect(200);
    expect(started.body.state).toBe('running');
    await ref.post(`/api/staff/entries/${entryId}/reserve`).send({ reserved: false }).expect(400);
    const [saved] = await db.select().from(entries).where(eq(entries.id, entryId));
    expect(saved!.reserved).toBe(true);
  });

  it('裁判取消報名後清除報到與保留席位、遞補候補，開賽後禁止取消', async () => {
    const eventId = await openEvent(1);
    const ref = await staff('ref1');
    const entryIds: number[] = [];
    for (const name of ['取消甲', '遞補乙', '候補丙']) {
      const player = await member(name);
      const result = await player.post(`/api/members/events/${eventId}/entries`).expect(201);
      entryIds.push(result.body.myEntries[0].id);
    }
    const [first, second, third] = entryIds;
    await ref.post(`/api/staff/entries/${first}/check-in`).expect(200);
    await ref.post(`/api/staff/entries/${first}/reserve`).send({ reserved: true }).expect(200);
    await request(app).post(`/api/staff/entries/${first}/cancel`).expect(401);
    const cancelled = await ref.post(`/api/staff/entries/${first}/cancel`).expect(200);
    expect(cancelled.body.entries.find((e: { id: number }) => e.id === first)).toMatchObject({ status: 'cancelled', checkedInAt: null, reserved: false });
    expect(cancelled.body.entries.find((e: { id: number }) => e.id === second).status).toBe('confirmed');
    expect(cancelled.body.entries.find((e: { id: number }) => e.id === third).status).toBe('waitlisted');
    const [saved] = await db.select().from(entries).where(eq(entries.id, first!));
    expect(saved!.cancelledAt).not.toBeNull();
    await ref.post(`/api/staff/entries/${first}/cancel`).expect(200);
    expect(await db.select().from(notifications)).toHaveLength(1);
    const waitingCancelled = await ref.post(`/api/staff/entries/${third}/cancel`).expect(200);
    expect(waitingCancelled.body.entries.find((e: { id: number }) => e.id === third).status).toBe('cancelled');
    await db.update(events).set({ state: 'running' }).where(eq(events.id, eventId));
    await ref.post(`/api/staff/entries/${second}/cancel`).expect(400);
    const [remaining] = await db.select().from(entries).where(eq(entries.id, second!));
    expect(remaining!.status).toBe('confirmed');
  });

  it('今日公告只列報名中與報到中的賽事，排除已取消、進行中、已結束', async () => {
    const admin = await staff('admin');
    const names = { registration: '報名中賽', check_in: '報到中賽', running: '進行中賽', finished: '已結束賽', cancelled: '已取消賽' } as const;
    for (const [state, name] of Object.entries(names)) await openEvent(8, 4, { name, state: state as EventValues['state'] });
    const res = await admin.get('/api/staff/announcement').expect(200);
    expect(res.body.text).toContain('報名中賽');
    expect(res.body.text).toContain('報到中賽');
    for (const name of [names.running, names.finished, names.cancelled]) expect(res.body.text).not.toContain(name);
    expect(res.body.events.map((e: { name: string }) => e.name).sort()).toEqual(['報到中賽', '報名中賽'].sort());
  });

  it('錯誤密碼不能登入', async () => {
    await request(app).post('/api/staff/auth/login').send({ username: 'admin', password: 'wrong' }).expect(401);
  });
});

describe('比賽當天', () => {
  async function runningEvent(pointsToWin = 4) {
    const eventId = await openEvent(4, pointsToWin);
    const players = await Promise.all(['A', 'B', 'C', 'D'].map((n) => member(n)));
    for (const p of players) await p.post(`/api/members/events/${eventId}/entries`).expect(201);
    const admin = await staff('admin');
    for (const p of players) {
      const me = await p.get('/api/members/me').expect(200);
      const res = await admin.post(`/api/staff/events/${eventId}/check-in`).send({ code: checkInCode(me.body.id) });
      expect(res.status).toBe(200);
    }
    await admin.post(`/api/staff/events/${eventId}/start`).expect(200);
    const board = await admin.get(`/api/staff/events/${eventId}/board`).expect(200);
    return { eventId, admin, board: board.body };
  }

  it('抽獎：從參賽人員抽出、存檔給前台播放動畫，已中獎不再抽，可清除', async () => {
    const { eventId, admin } = await runningEvent();
    const ref = await staff('ref1');
    const first = await ref.post(`/api/staff/events/${eventId}/draws`).send({ count: 3, excludeWon: true }).expect(201);
    expect(first.body).toHaveLength(1);
    expect(first.body[0].winners).toHaveLength(3);
    expect(first.body[0].poolSize).toBe(4);
    const second = await ref.post(`/api/staff/events/${eventId}/draws`).send({ count: 3, excludeWon: true }).expect(201);
    // 只剩一人沒中，抽 3 位也只會抽出那一位
    expect(second.body[0].winners).toHaveLength(1);
    const all = new Set([...first.body[0].winners, ...second.body[0].winners].map((w: { userId: number }) => w.userId));
    expect(all.size).toBe(4);
    const none = await ref.post(`/api/staff/events/${eventId}/draws`).send({ count: 1, excludeWon: true });
    expect(none.status).toBe(400);
    await ref.post(`/api/staff/events/${eventId}/draws`).send({ count: 2, excludeWon: false, perEntry: true }).expect(201);
    await ref.post(`/api/staff/events/${eventId}/draws`).send({ count: 0 }).expect(400);

    const pub = await request(app).get(`/api/dojo/events/${eventId}/draws`).expect(200);
    expect(pub.body.draws).toHaveLength(3);
    expect(pub.body.draws[0].pool).toHaveLength(4);
    expect(pub.body.draws[0].winners[0]).not.toHaveProperty('memberNo');
    expect(pub.body.draws[0].winners[0]).not.toHaveProperty('userId');
    expect(typeof pub.body.now).toBe('string');

    await request(app).post(`/api/staff/events/${eventId}/draws`).send({ count: 1 }).expect(401);
    // 清除只有管理員可以
    await ref.delete(`/api/staff/events/${eventId}/draws`).expect(403);
    const cleared = await admin.delete(`/api/staff/events/${eventId}/draws`).expect(200);
    expect(cleared.body).toHaveLength(0);
    expect((await request(app).get(`/api/dojo/events/${eventId}/draws`).expect(200)).body.draws).toHaveLength(0);
  });

  it('還沒開放報名的賽事不能抽獎', async () => {
    const eventId = await openEvent(4);
    const admin = await staff('admin');
    await admin.post(`/api/staff/events/${eventId}/state`).send({ state: 'draft' });
    const res = await admin.post(`/api/staff/events/${eventId}/draws`).send({ count: 1 });
    expect(res.status).toBe(400);
  });

  it('偽造的報到碼會被拒絕', async () => {
    const eventId = await openEvent(4);
    const admin = await staff('admin');
    const res = await admin.post(`/api/staff/events/${eventId}/check-in`).send({ code: 'FP1.1.forged' });
    expect(res.status).toBe(400);
  });

  it('同一場只能由一位裁判判分', async () => {
    const { board } = await runningEvent();
    const match = board.matches.find((m: { round: number }) => m.round === 1);
    const ref1 = await staff('ref1');
    const ref2 = await staff('ref2');
    await ref1.post(`/api/staff/matches/${match.id}/take`).expect(200);
    const notes = await db.select().from(notifications);
    expect(notes.map((n) => n.title).sort()).toEqual(['開始對戰', '開始對戰']);
    expect(notes.map((n) => n.body).sort()).toEqual(
      [`「測試賽」對上${match.player2.name}，請到場上準備。`, `「測試賽」對上${match.player1.name}，請到場上準備。`].sort(),
    );
    await ref1.post(`/api/staff/matches/${match.id}/take`).expect(200);
    expect(await db.select().from(notifications)).toHaveLength(2);
    const blocked = await ref2.post(`/api/staff/matches/${match.id}/take`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error).toContain('裁判一');
    const score = await ref2.post(`/api/staff/matches/${match.id}/scores`).send({ entryId: match.player1.entryId, finish: 'xtreme' });
    expect(score.status).toBe(409);
  });

  it('裁判判分、晉級與結算名次積分；未完賽或重複結算會被拒絕', async () => {
    const { eventId, admin, board } = await runningEvent(3);
    expect((await admin.get(`/api/staff/events/${eventId}`).expect(200)).body.participantCount).toBe(4);
    await admin.patch(`/api/staff/events/${eventId}`).send({ pointsRule: { bands: [{ maxParticipants: null, table: [17, 8] }] } }).expect(200);
    const ref = await staff('ref1');
    await request(app).post(`/api/staff/events/${eventId}/finish`).expect(401);
    const earlyFinish = await ref.post(`/api/staff/events/${eventId}/finish`).expect(400);
    expect(earlyFinish.body.error).toContain('還有場次未完賽');
    expect((await ref.get(`/api/staff/events/${eventId}`).expect(200)).body.state).toBe('running');
    const [m1, m2] = board.matches.filter((m: { round: number; bracket: string }) => m.bracket === 'main' && m.round === 1);

    await ref.post(`/api/staff/matches/${m1.id}/take`).expect(200);
    await ref.post(`/api/staff/matches/${m1.id}/scores`).send({ entryId: m1.player1.entryId, finish: 'spin' }).expect(201);
    const early = await ref.post(`/api/staff/matches/${m1.id}/complete`);
    expect(early.status).toBe(400);
    await ref.post(`/api/staff/matches/${m1.id}/scores`).send({ entryId: m1.player1.entryId, finish: 'burst' }).expect(201);
    const done = await ref.post(`/api/staff/matches/${m1.id}/complete`).expect(200);
    expect(done.body.winnerEntryId).toBe(m1.player1.entryId);
    expect(done.body.canCorrect).toBe(true);

    // 取消已完賽的判分：勝負與得分全清，回到等待裁判，再重新判一次
    const cancelled = await ref.post(`/api/staff/matches/${m1.id}/cancel`).expect(200);
    expect(cancelled.body.winnerEntryId).toBeNull();
    expect(cancelled.body.status).toBe('ready');
    expect(cancelled.body.score1 + cancelled.body.score2).toBe(0);
    expect(cancelled.body.scores).toHaveLength(0);
    expect(cancelled.body.lockedByStaffId).toBeNull();
    await ref.post(`/api/staff/matches/${m1.id}/cancel`).expect(400);

    // 判分中取消：解除接手並清空比分
    await ref.post(`/api/staff/matches/${m1.id}/take`).expect(200);
    await ref.post(`/api/staff/matches/${m1.id}/scores`).send({ entryId: m1.player2.entryId, finish: 'spin' }).expect(201);
    const liveCancel = await ref.post(`/api/staff/matches/${m1.id}/cancel`).expect(200);
    expect(liveCancel.body.status).toBe('ready');
    expect(liveCancel.body.scores).toHaveLength(0);

    await ref.post(`/api/staff/matches/${m1.id}/take`).expect(200);
    await ref.post(`/api/staff/matches/${m1.id}/scores`).send({ entryId: m1.player1.entryId, finish: 'xtreme' }).expect(201);
    await ref.post(`/api/staff/matches/${m1.id}/scores`).send({ entryId: m1.player1.entryId, finish: 'burst' }).expect(201);
    const judged = await ref.post(`/api/staff/matches/${m1.id}/complete`).expect(200);

    // 已完賽刪除單筆判分：退回判分中、由刪除的人接手，其他裁判不能刪
    const lastScore = judged.body.scores.at(-1).id;
    const other = await staff('ref2');
    await other.delete(`/api/staff/matches/${m1.id}/scores/${lastScore}`).expect(403);
    const removed = await ref.delete(`/api/staff/matches/${m1.id}/scores/${lastScore}`).expect(200);
    expect(removed.body.winnerEntryId).toBeNull();
    expect(removed.body.status).toBe('live');
    expect(removed.body.scores).toHaveLength(1);
    expect(removed.body.score1).toBe(judged.body.score1 - judged.body.scores.at(-1).points);
    await other.delete(`/api/staff/matches/${m1.id}/scores/${removed.body.scores[0].id}`).expect(409);
    await ref.post(`/api/staff/matches/${m1.id}/scores`).send({ entryId: m1.player1.entryId, finish: 'burst' }).expect(201);
    await ref.post(`/api/staff/matches/${m1.id}/complete`).expect(200);

    await ref.post(`/api/staff/matches/${m2.id}/take`).expect(200);
    await ref.post(`/api/staff/matches/${m2.id}/scores`).send({ entryId: m2.player2.entryId, finish: 'xtreme' }).expect(201);
    await ref.post(`/api/staff/matches/${m2.id}/complete`).expect(200);

    const after = await admin.get(`/api/staff/events/${eventId}/board`).expect(200);
    const final = after.body.matches.find((m: { round: number; bracket: string }) => m.bracket === 'main' && m.round === 2);
    expect(final.player1.entryId).toBe(m1.player1.entryId);
    expect(final.player2.entryId).toBe(m2.player2.entryId);
    expect(final.status).toBe('ready');

    const selfFix = await ref.post(`/api/staff/matches/${m1.id}/reopen`);
    expect(selfFix.status).toBe(403);

    await ref.post(`/api/staff/matches/${final.id}/take`).expect(200);
    const adminFix = await admin.post(`/api/staff/matches/${m1.id}/reopen`);
    expect(adminFix.status).toBe(403);

    await ref.post(`/api/staff/matches/${final.id}/scores`).send({ entryId: final.player1.entryId, finish: 'xtreme' }).expect(201);
    await ref.post(`/api/staff/matches/${final.id}/complete`).expect(200);
    // 每場至少分出前 4 名：4 人賽也要打季軍賽才能結算
    expect((await ref.get(`/api/staff/events/${eventId}/board`).expect(200)).body.canFinish).toBe(false);
    const thirdPlace = (await ref.get(`/api/staff/events/${eventId}/board`).expect(200)).body.matches.find(
      (m: { bracket: string }) => m.bracket !== 'main',
    );
    await ref.post(`/api/staff/matches/${thirdPlace.id}/take`).expect(200);
    await ref.post(`/api/staff/matches/${thirdPlace.id}/scores`).send({ entryId: thirdPlace.player1.entryId, finish: 'xtreme' }).expect(201);
    await ref.post(`/api/staff/matches/${thirdPlace.id}/complete`).expect(200);
    expect((await ref.get(`/api/staff/events/${eventId}/board`).expect(200)).body.canFinish).toBe(true);
    await ref.post(`/api/staff/events/${eventId}/finish`).expect(200);
    await ref.post(`/api/staff/events/${eventId}/finish`).expect(400);
    expect((await ref.get(`/api/staff/events/${eventId}/board`).expect(200)).body.canFinish).toBe(false);

    const rankings = await request(app).get(`/api/dojo/events/${eventId}`).expect(200);
    expect(rankings.body.state).toBe('finished');
    const champion = rankings.body.roster.find((r: { finalRank: number }) => r.finalRank === 1);
    expect(champion.entryId).toBe(m1.player1.entryId);
    const detail = await admin.get(`/api/staff/events/${eventId}`).expect(200);
    expect(detail.body.entries.find((e: { finalRank: number }) => e.finalRank === 1).points).toBe(17);
    expect(detail.body.entries.find((e: { finalRank: number }) => e.finalRank === 2).points).toBe(8);

    // 賽事結束後：只有管理員能刪判分紀錄，只扣回比分、勝負與積分不變；刪掉後勝負會改變就擋下
    const m1Done = (await admin.get(`/api/staff/matches/${m1.id}`).expect(200)).body;
    expect(m1Done.canDeleteAfterFinish).toBe(true);
    expect((await ref.get(`/api/staff/matches/${m1.id}`).expect(200)).body.canDeleteAfterFinish).toBe(false);
    expect(m1Done.scores.map((s: { points: number }) => s.points)).toEqual([3, 2]);
    await ref.delete(`/api/staff/matches/${m1.id}/scores/${m1Done.scores[1].id}`).expect(403);
    const trimmed = await admin.delete(`/api/staff/matches/${m1.id}/scores/${m1Done.scores[1].id}`).expect(200);
    expect(trimmed.body.scores).toHaveLength(1);
    expect(trimmed.body.score1).toBe(3);
    expect(trimmed.body.winnerEntryId).toBe(m1.player1.entryId);
    expect(trimmed.body.status).toBe('done');
    const flip = await admin.delete(`/api/staff/matches/${m1.id}/scores/${m1Done.scores[0].id}`);
    expect(flip.status).toBe(409);
    expect(flip.body.error).toContain('勝負會改變');
    expect((await admin.get(`/api/staff/matches/${m1.id}`).expect(200)).body.scores).toHaveLength(1);
    const unchanged = await admin.get(`/api/staff/events/${eventId}`).expect(200);
    expect(unchanged.body.state).toBe('finished');
    expect(unchanged.body.entries.find((e: { finalRank: number }) => e.finalRank === 1).points).toBe(17);
    await admin.patch(`/api/staff/events/${eventId}`).send({ pointsRule: { bands: [{ maxParticipants: null, table: [99] }] } }).expect(400);
  });
});

describe('名次與決賽圈', () => {
  async function startWith(names: string[], values: Partial<EventValues>, options: Partial<FormatOptions>) {
    const eventId = await openEvent(names.length, 3, values, options);
    const admin = await staff('admin');
    for (const name of names) {
      const p = await member(name);
      await p.post(`/api/members/events/${eventId}/entries`).expect(201);
      const me = await p.get('/api/members/me').expect(200);
      await admin.post(`/api/staff/events/${eventId}/check-in`).send({ code: checkInCode(me.body.id) }).expect(200);
    }
    await admin.post(`/api/staff/events/${eventId}/start`).expect(200);
    return { eventId, admin };
  }

  /** 把所有可以打的場次打完，種子（entryId）小的一方獲勝 */
  async function playAll(eventId: number, admin: Awaited<ReturnType<typeof staff>>) {
    for (let guard = 0; guard < 100; guard++) {
      const board = await admin.get(`/api/staff/events/${eventId}/board`).expect(200);
      const ready = (board.body.matches as MatchView[]).find((m) => m.status === 'ready');
      if (!ready) return board.body.matches as MatchView[];
      const winner = Math.min(ready.player1!.entryId, ready.player2!.entryId);
      await admin.post(`/api/staff/matches/${ready.id}/take`).expect(200);
      await admin.post(`/api/staff/matches/${ready.id}/scores`).send({ entryId: winner, finish: 'xtreme' }).expect(201);
      await admin.post(`/api/staff/matches/${ready.id}/complete`).expect(200);
    }
    throw new Error('場次打不完');
  }

  async function ranks(eventId: number) {
    const detail = await request(app).get(`/api/dojo/events/${eventId}`).expect(200);
    return new Map((detail.body.roster as { entryId: number; finalRank: number | null }[]).map((r) => [r.entryId, r.finalRank] as const));
  }

  it('循環賽人數為奇數：第一輪休息的選手也列入戰績、名次與決賽圈', async () => {
    const { eventId, admin } = await startWith(['A', 'B', 'C'], { format: 'round_robin' }, {});
    const matches = await playAll(eventId, admin);
    expect(matches).toHaveLength(3);
    const board = await admin.get(`/api/staff/events/${eventId}/board`).expect(200);
    expect(board.body.standings).toHaveLength(3);
    for (const row of board.body.standings as { wins: number; losses: number }[]) expect(row.wins + row.losses).toBe(2);
    await admin.post(`/api/staff/events/${eventId}/finish`).expect(200);
    expect([...(await ranks(eventId)).values()].sort()).toEqual([1, 2, 3]);

    // 5 人取 4 進決賽圈：第一輪休息的是種子最小的選手，他全勝，必須晉級
    const playoff = await startWith(['D', 'E', 'F', 'G', 'H'], { format: 'round_robin' }, { playoffSize: 4 });
    const all = await playAll(playoff.eventId, playoff.admin);
    const ids = (ms: MatchView[]) => ms.flatMap((m) => [m.player1?.entryId, m.player2?.entryId]);
    const main = all.filter((m) => m.stage === 'main');
    const resting = Math.min(...(ids(main) as number[]));
    expect(ids(main.filter((m) => m.round === 1))).not.toContain(resting);
    expect(ids(all.filter((m) => m.stage === 'playoff' && m.round === 1))).toContain(resting);
  });

  /** 把可以打的場次打完，勝方由 pick 決定；比分都是 3:0 */
  async function playWith(eventId: number, admin: Awaited<ReturnType<typeof staff>>, pick: (m: MatchView) => number, only?: MatchView['stage'] | ((m: MatchView) => boolean)) {
    const wanted = (m: MatchView) => !only || (typeof only === 'function' ? only(m) : m.stage === only);
    for (let guard = 0; guard < 100; guard++) {
      const board = await admin.get(`/api/staff/events/${eventId}/board`).expect(200);
      const ready = (board.body.matches as MatchView[]).find((m) => m.status === 'ready' && wanted(m));
      if (!ready) return board.body;
      await admin.post(`/api/staff/matches/${ready.id}/take`).expect(200);
      await admin.post(`/api/staff/matches/${ready.id}/scores`).send({ entryId: pick(ready), finish: 'xtreme' }).expect(201);
      await admin.post(`/api/staff/matches/${ready.id}/complete`).expect(200);
    }
    throw new Error('場次打不完');
  }

  /** 三角循環：種子小的贏下一位，最後一位贏種子最小的；比分一樣，所以三人完全同分 */
  const cycleWinner = (ids: number[]) => (m: MatchView) => {
    const a = m.player1!.entryId;
    const b = m.player2!.entryId;
    const [i, j] = [ids.indexOf(a), ids.indexOf(b)];
    if (i === -1 || j === -1) return i === -1 ? b : a;
    return (i + 1) % ids.length === j ? a : (j + 1) % ids.length === i ? b : Math.min(a, b);
  };

  it('循環賽完全同分：先打小循環，小循環又同分再打淘汰賽，打完才能結算，名次照加賽結果', async () => {
    const { eventId, admin } = await startWith(['A', 'B', 'C'], { format: 'round_robin' }, {});
    const detail = await admin.get(`/api/staff/events/${eventId}`).expect(200);
    const ids = (detail.body.entries as { id: number }[]).map((e) => e.id).sort((x, y) => x - y);
    const tied = await playWith(eventId, admin, cycleWinner(ids), 'main');
    const roundRobin = (tied.matches as MatchView[]).filter((m) => m.stage === 'tiebreak');
    expect(roundRobin).toHaveLength(3);
    expect(roundRobin.every((m) => m.bracket === 't1-3:rr')).toBe(true);
    for (const row of tied.standings as { wins: number }[]) expect(row.wins).toBe(1);

    // 加賽沒打完不能結算，主賽程也不能再改
    expect((await admin.post(`/api/staff/events/${eventId}/finish`)).status).toBe(400);
    const mainMatch = (tied.matches as MatchView[]).find((m) => m.stage === 'main')!;
    expect((await admin.post(`/api/staff/matches/${mainMatch.id}/reopen`)).status).toBe(403);

    // 小循環又打成三角循環 → 三人再打淘汰賽：報名最早的輪空，另外兩人先打
    const again = await playWith(eventId, admin, cycleWinner(ids), (m) => m.bracket === 't1-3:rr');
    const elimination = (again.matches as MatchView[]).filter((m) => m.bracket.startsWith('t1-3:x1-3'));
    expect(elimination.filter((m) => !m.isBye)).toHaveLength(2);
    const rrMatch = roundRobin[0]!;
    expect((await admin.post(`/api/staff/matches/${rrMatch.id}/reopen`)).status).toBe(403);

    // 淘汰賽：報名最晚的全勝
    const last = ids[2]!;
    const done = await playWith(eventId, admin, (m) => (m.player1!.entryId === last || m.player2!.entryId === last ? last : Math.min(m.player1!.entryId, m.player2!.entryId)));
    expect((done.standings as { entryId: number }[]).map((r) => r.entryId)).toEqual([last, ids[0], ids[1]]);
    await admin.post(`/api/staff/events/${eventId}/finish`).expect(200);
    const final = await ranks(eventId);
    expect([final.get(last), final.get(ids[0]!), final.get(ids[1]!)]).toEqual([1, 2, 3]);
  });

  it('循環賽同分卡在決賽圈晉級線：先打資格賽，打完才產生決賽圈', async () => {
    const { eventId, admin } = await startWith(['A', 'B', 'C', 'D'], { format: 'round_robin' }, { playoffSize: 2 });
    const detail = await admin.get(`/api/staff/events/${eventId}`).expect(200);
    const ids = (detail.body.entries as { id: number }[]).map((e) => e.id).sort((x, y) => x - y);
    // 前三人三角循環、都贏第四人 → 三人同分搶兩個決賽圈名額
    const cycle = cycleWinner(ids.slice(0, 3));
    const afterMain = await playWith(eventId, admin, cycle, 'main');
    const matchesNow = afterMain.matches as MatchView[];
    expect(matchesNow.some((m) => m.stage === 'playoff')).toBe(false);
    expect(matchesNow.filter((m) => m.stage === 'tiebreak').every((m) => m.bracket === 'q1-3:rr')).toBe(true);

    // 資格賽小循環：種子最小的全勝、第二小的勝一場，分出高下；打完後決賽圈才出現，晉級的是前兩名
    const done = await playWith(eventId, admin, (m) => Math.min(m.player1!.entryId, m.player2!.entryId));
    const playoff = (done.matches as MatchView[]).filter((m) => m.stage === 'playoff');
    expect(playoff).toHaveLength(1);
    const finalists = [playoff[0]!.player1!.entryId, playoff[0]!.player2!.entryId].sort((x, y) => x - y);
    expect(finalists).toEqual([ids[0], ids[1]]);
    await admin.post(`/api/staff/events/${eventId}/finish`).expect(200);
    const final = await ranks(eventId);
    expect(final.get(ids[2]!)).toBe(3);
    expect(final.get(ids[3]!)).toBe(4);
  });

  it('買命：同一人可報名到上限，一次掃碼全部報到，首輪不打自己，每條命的積分都加總', async () => {
    const eventId = await openEvent(8, 3, {}, { maxEntries: 2 });
    const admin = await staff('admin');
    const a = await member('A');
    await a.post(`/api/members/events/${eventId}/entries`).expect(201);
    const twice = await a.post(`/api/members/events/${eventId}/entries`).expect(201);
    expect(twice.body.myEntries.map((e: { life: number }) => e.life)).toEqual([1, 2]);
    expect(twice.body.roster.map((r: { name: string }) => r.name)).toEqual(['A', 'A #2']);
    const third = await a.post(`/api/members/events/${eventId}/entries`);
    expect(third.status).toBe(409);
    for (const name of ['B', 'C']) await (await member(name)).post(`/api/members/events/${eventId}/entries`).expect(201);

    const me = await a.get('/api/members/me').expect(200);
    const scan = await admin.post(`/api/staff/events/${eventId}/check-in`).send({ code: checkInCode(me.body.id) }).expect(200);
    expect(scan.body.checkedInCount).toBe(2);
    const detail = await admin.get(`/api/staff/events/${eventId}`).expect(200);
    for (const entry of detail.body.entries as { id: number; checkedInAt: string | null }[]) {
      if (!entry.checkedInAt) await admin.post(`/api/staff/entries/${entry.id}/check-in`).expect(200);
    }
    await admin.post(`/api/staff/events/${eventId}/start`).expect(200);
    expect((await admin.get(`/api/staff/events/${eventId}`).expect(200)).body.participantCount).toBe(3);

    const owner = new Map((detail.body.entries as { id: number; userId: number }[]).map((e) => [e.id, e.userId] as const));
    const board = await admin.get(`/api/staff/events/${eventId}/board`).expect(200);
    for (const m of (board.body.matches as MatchView[]).filter((x) => x.bracket === 'main' && x.round === 1 && !x.isBye)) {
      expect(owner.get(m.player1!.entryId)).not.toBe(owner.get(m.player2!.entryId));
    }
    // 有人買命：開賽時鎖定分半區，A 在上半區，A #2 在下半區
    const [started] = await db.select().from(events).where(eq(events.id, eventId));
    expect(started!.formatOptions.lifeHalves).toBe(true);
    const entryOf = (name: string) => (detail.body.entries as { id: number; name: string }[]).find((e) => e.name === name)!.id;
    const inSlot = (slot: number) => {
      const m = (board.body.matches as MatchView[]).find((x) => x.bracket === 'main' && x.round === 1 && x.slot === slot)!;
      return [m.player1?.entryId, m.player2?.entryId];
    };
    expect(inSlot(0)).toContain(entryOf('A'));
    expect(inSlot(1)).toContain(entryOf('A #2'));

    await playAll(eventId, admin);
    await admin.post(`/api/staff/events/${eventId}/finish`).expect(200);
    const rows = await db.select().from(entries).where(eq(entries.eventId, eventId));
    const lives = rows.filter((r) => r.userId === me.body.id).sort((x, y) => x.life - y.life);
    expect(lives.map((r) => r.finalRank)).toEqual([1, 2]);
    expect(lives[0]!.points).toBeGreaterThan(lives[1]!.points!);
    expect(lives[1]!.points).toBeGreaterThan(0);
  });

  it('現場補報：單淘汰開賽後補進首輪輪空位，未到的報名直接沿用，已打的場次不變，籤表滿了就不能補', async () => {
    const eventId = await openEvent(8, 3);
    const admin = await staff('admin');
    const agents = new Map<string, Awaited<ReturnType<typeof member>>>();
    for (const name of ['A', 'B', 'C', 'D', 'E', 'F']) {
      const agent = await member(name);
      agents.set(name, agent);
      await agent.post(`/api/members/events/${eventId}/entries`).expect(201);
    }
    const userId = async (name: string) => (await agents.get(name)!.get('/api/members/me').expect(200)).body.id as number;
    const detail = await admin.get(`/api/staff/events/${eventId}`).expect(200);
    const late = await userId('F');
    for (const entry of detail.body.entries as { id: number; userId: number }[]) {
      if (entry.userId !== late) await admin.post(`/api/staff/entries/${entry.id}/check-in`).expect(200);
    }
    await admin.post(`/api/staff/events/${eventId}/start`).expect(200);

    // 先打完首輪一場真的比賽
    let board = (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body;
    expect(board.lateEntry).toMatchObject({ available: true, reason: null });
    const played = (board.matches as MatchView[]).find((m) => m.round === 1 && m.status === 'ready')!;
    await admin.post(`/api/staff/matches/${played.id}/take`).expect(200);
    await admin.post(`/api/staff/matches/${played.id}/scores`).send({ entryId: played.player1!.entryId, finish: 'xtreme' }).expect(201);
    await admin.post(`/api/staff/matches/${played.id}/complete`).expect(200);
    const opponent = (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body.lateEntry.opponent;

    // F 報名了但開賽時沒到，補報沿用那筆報名
    const added = await admin.post(`/api/staff/events/${eventId}/late-entry`).send({ userId: late }).expect(201);
    const lateEntries = (added.body.entries as { userId: number; status: string; checkedInAt: string | null }[]).filter((x) => x.userId === late);
    expect(lateEntries).toHaveLength(1);
    expect(lateEntries[0]).toMatchObject({ status: 'confirmed' });
    expect(lateEntries[0]!.checkedInAt).not.toBeNull();
    board = (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body;
    const filled = (board.matches as MatchView[]).find((m) => m.round === 1 && m.player2?.name === 'F')!;
    expect(filled).toMatchObject({ isBye: false, status: 'ready' });
    expect(filled.player1!.name).toBe(opponent);
    expect((board.matches as MatchView[]).find((m) => m.id === played.id)!.status).toBe('done');
    const [audit] = await db.select().from(auditLogs).where(eq(auditLogs.action, 'event.late-entry'));
    const [eventRow] = await db.select().from(events).where(eq(events.id, eventId));
    expect(audit!.summary).toBe(eventRow!.name);
    expect(audit!.payload).toMatchObject({ playerName: 'F', opponentName: opponent });

    // 沒報名的 G 也能補，新增一筆已報到的報名
    const g = await member('G');
    const gId = (await g.get('/api/members/me').expect(200)).body.id as number;
    await admin.post(`/api/staff/events/${eventId}/late-entry`).send({ userId: gId }).expect(201);
    await admin.post(`/api/staff/events/${eventId}/late-entry`).send({ userId: gId }).expect(409);
    const h = await member('H');
    const hId = (await h.get('/api/members/me').expect(200)).body.id as number;
    await admin.post(`/api/staff/events/${eventId}/late-entry`).send({ userId: hId }).expect(201);

    // 8 人籤表滿了
    board = (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body;
    expect(board.lateEntry).toMatchObject({ available: false });
    const i = await member('I');
    const iId = (await i.get('/api/members/me').expect(200)).body.id as number;
    const full = await admin.post(`/api/staff/events/${eventId}/late-entry`).send({ userId: iId }).expect(400);
    expect(full.body.error).toContain('籤表已滿');

    await playAll(eventId, admin);
    await admin.post(`/api/staff/events/${eventId}/finish`).expect(200);
    const final = await ranks(eventId);
    expect([...final.values()].filter((r) => r !== null)).toHaveLength(8);
    const notes = await agents.get('F')!.get('/api/members/notifications').expect(200);
    expect(notes.body.some((n: { title: string }) => n.title === '已補進賽程')).toBe(true);
  });

  it('現場補報：取前 8 名時排位賽跟著人數重排，每個名次都分得出來', async () => {
    const eventId = await openEvent(8, 3, {}, { placings: 8, thirdPlaceMatch: true });
    const admin = await staff('admin');
    for (const name of ['A', 'B', 'C', 'D', 'E']) await (await member(name)).post(`/api/members/events/${eventId}/entries`).expect(201);
    const detail = await admin.get(`/api/staff/events/${eventId}`).expect(200);
    for (const entry of detail.body.entries as { id: number }[]) await admin.post(`/api/staff/entries/${entry.id}/check-in`).expect(200);
    await admin.post(`/api/staff/events/${eventId}/start`).expect(200);
    for (const name of ['F', 'G']) {
      const agent = await member(name);
      const id = (await agent.get('/api/members/me').expect(200)).body.id as number;
      await admin.post(`/api/staff/events/${eventId}/late-entry`).send({ userId: id }).expect(201);
    }
    await playAll(eventId, admin);
    await admin.post(`/api/staff/events/${eventId}/finish`).expect(200);
    const final = [...(await ranks(eventId)).values()].sort((a, b) => a! - b!);
    expect(final).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it('買命多到原本的下半區放不下：買的命全在下半區，補報時第一條命補上半區、買的命補下半區，打完排得出名次', async () => {
    // 6 人各 3 條命、5 人 1 條命，共 23 筆：32 籤。買的命 12 條，原本的下半區只放得下 8 條
    const eventId = await openEvent(32, 3, {}, { maxEntries: 3, placings: 8, thirdPlaceMatch: true });
    const admin = await staff('admin');
    const agents = new Map<string, Awaited<ReturnType<typeof member>>>();
    for (const name of ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K']) {
      const agent = await member(name);
      agents.set(name, agent);
      const lives = 'ABCDEF'.includes(name) ? 3 : 1;
      for (let l = 0; l < lives; l++) await agent.post(`/api/members/events/${eventId}/entries`).expect(201);
    }
    let detail = await admin.get(`/api/staff/events/${eventId}`).expect(200);
    for (const entry of detail.body.entries as { id: number }[]) await admin.post(`/api/staff/entries/${entry.id}/check-in`).expect(200);
    await admin.post(`/api/staff/events/${eventId}/start`).expect(200);

    const lifeOf = async () => {
      const rows = await db.select().from(entries).where(eq(entries.eventId, eventId));
      return { life: new Map(rows.map((r) => [r.id, r.life] as const)), owner: new Map(rows.map((r) => [r.id, r.userId] as const)) };
    };
    let { life, owner } = await lifeOf();
    let board = (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body;
    const firstRound = () => (board.matches as MatchView[]).filter((m) => m.stage === 'main' && m.bracket === 'main' && m.round === 1);
    const side = (top: boolean) => firstRound().filter((m) => (m.slot < 8) === top);
    const lives = (ms: MatchView[]) => ms.flatMap((m) => [m.player1?.entryId, m.player2?.entryId]).filter((x): x is number => x != null);
    expect(lives(side(true)).every((id) => life.get(id) === 1)).toBe(true);
    expect(lives(side(false)).every((id) => life.get(id)! > 1)).toBe(true);
    expect(lives(side(false))).toHaveLength(12);
    for (const m of firstRound().filter((x) => !x.isBye)) expect(owner.get(m.player1!.entryId)).not.toBe(owner.get(m.player2!.entryId));

    // 工作台分別列出新選手與買命補進來會對上誰
    expect(board.lateEntry).toMatchObject({ available: true, reason: null });
    expect(board.lateEntry.opponent).not.toBe(board.lateEntry.repeatOpponent);

    // G 已在賽程裡，再補一條命：補到下半區的輪空位，對上的是買的命
    const gId = (await agents.get('G')!.get('/api/members/me').expect(200)).body.id as number;
    await admin.post(`/api/staff/events/${eventId}/late-entry`).send({ userId: gId }).expect(201);
    // 新選手 L：補到上半區
    const l = await member('L');
    const lId = (await l.get('/api/members/me').expect(200)).body.id as number;
    await admin.post(`/api/staff/events/${eventId}/late-entry`).send({ userId: lId }).expect(201);
    ({ life, owner } = await lifeOf());
    board = (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body;
    const slotOf = (userId: number, lifeNo: number) =>
      firstRound().find((m) => [m.player1?.entryId, m.player2?.entryId].some((id) => id != null && owner.get(id) === userId && life.get(id) === lifeNo))!;
    const gSecond = slotOf(gId, 2);
    expect(gSecond.slot).toBeGreaterThanOrEqual(8);
    expect(life.get(gSecond.player1!.entryId)).toBeGreaterThan(1);
    expect(slotOf(lId, 1).slot).toBeLessThan(8);
    expect(lives(side(true)).every((id) => life.get(id) === 1)).toBe(true);

    await playAll(eventId, admin);
    await admin.post(`/api/staff/events/${eventId}/finish`).expect(200);
    const final = [...(await ranks(eventId)).values()].filter((r): r is number => r !== null).sort((x, y) => x - y);
    expect(final).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect((await ranks(eventId)).size).toBe(25);
    detail = await admin.get(`/api/staff/events/${eventId}`).expect(200);
    expect(detail.body.participantCount).toBe(12);
  });

  it('現場補報：輪空選手的下一場已經開打就不能補；其他賽制不提供', async () => {
    const eventId = await openEvent(8, 3);
    const admin = await staff('admin');
    for (const name of ['A', 'B', 'C']) await (await member(name)).post(`/api/members/events/${eventId}/entries`).expect(201);
    const detail = await admin.get(`/api/staff/events/${eventId}`).expect(200);
    for (const entry of detail.body.entries as { id: number }[]) await admin.post(`/api/staff/entries/${entry.id}/check-in`).expect(200);
    await admin.post(`/api/staff/events/${eventId}/start`).expect(200);
    // 3 人：1 號輪空直接進決賽，2、3 號打首輪；首輪打完後裁判拿走決賽，輪空選手的下一場就算開打
    let board = (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body;
    expect(board.lateEntry).toMatchObject({ available: true });
    const first = (board.matches as MatchView[]).find((m) => m.round === 1 && m.status === 'ready')!;
    await admin.post(`/api/staff/matches/${first.id}/take`).expect(200);
    await admin.post(`/api/staff/matches/${first.id}/scores`).send({ entryId: first.player1!.entryId, finish: 'xtreme' }).expect(201);
    await admin.post(`/api/staff/matches/${first.id}/complete`).expect(200);
    board = (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body;
    expect(board.lateEntry).toMatchObject({ available: true });
    const final = (board.matches as MatchView[]).find((m) => m.bracket === 'main' && m.round === 2 && m.status === 'ready')!;
    await admin.post(`/api/staff/matches/${final.id}/take`).expect(200);
    board = (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body;
    expect(board.lateEntry).toMatchObject({ available: false });
    const d = await member('D');
    const dId = (await d.get('/api/members/me').expect(200)).body.id as number;
    const res = await admin.post(`/api/staff/events/${eventId}/late-entry`).send({ userId: dId }).expect(400);
    expect(res.body.error).toContain('已經開打');

    const swiss = await openEvent(8, 3, { format: 'swiss' });
    for (const name of ['E', 'F']) await (await member(name)).post(`/api/members/events/${swiss}/entries`).expect(201);
    const sd = await admin.get(`/api/staff/events/${swiss}`).expect(200);
    for (const entry of sd.body.entries as { id: number }[]) await admin.post(`/api/staff/entries/${entry.id}/check-in`).expect(200);
    await admin.post(`/api/staff/events/${swiss}/start`).expect(200);
    expect((await admin.get(`/api/staff/events/${swiss}/board`).expect(200)).body.lateEntry).toBeNull();
    await admin.post(`/api/staff/events/${swiss}/late-entry`).send({ userId: dId }).expect(400);
  });

  it('替換選手：還沒開打的選手可換成報名但不在賽程的人，接手所有場次，換下的人記為未到', async () => {
    const eventId = await openEvent(8, 3);
    const admin = await staff('admin');
    const agents = new Map<string, Awaited<ReturnType<typeof member>>>();
    for (const name of ['A', 'B', 'C', 'D', 'E']) {
      const agent = await member(name);
      agents.set(name, agent);
      await agent.post(`/api/members/events/${eventId}/entries`).expect(201);
    }
    const idOf = async (name: string) => (await agents.get(name)!.get('/api/members/me').expect(200)).body.id as number;
    const sub = await idOf('E');
    const detail = await admin.get(`/api/staff/events/${eventId}`).expect(200);
    for (const entry of detail.body.entries as { id: number; userId: number }[]) {
      if (entry.userId !== sub) await admin.post(`/api/staff/entries/${entry.id}/check-in`).expect(200);
    }
    await admin.post(`/api/staff/events/${eventId}/start`).expect(200);

    // 4 人兩場首輪：先打完一場，那兩位就不能再換
    let board = (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body;
    expect(board.replacement.outgoing).toHaveLength(4);
    expect(board.replacement.candidates).toEqual([expect.objectContaining({ userId: sub, name: 'E', status: 'no_show' })]);
    const [played, other] = (board.matches as MatchView[]).filter((m) => m.round === 1 && m.status === 'ready');
    await admin.post(`/api/staff/matches/${played!.id}/take`).expect(200);
    await admin.post(`/api/staff/matches/${played!.id}/scores`).send({ entryId: played!.player1!.entryId, finish: 'xtreme' }).expect(201);
    await admin.post(`/api/staff/matches/${played!.id}/complete`).expect(200);
    board = (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body;
    expect((board.replacement.outgoing as { entryId: number }[]).map((x) => x.entryId).sort()).toEqual([other!.player1!.entryId, other!.player2!.entryId].sort());
    const blocked = await admin.post(`/api/staff/events/${eventId}/replace-entry`).send({ outgoingEntryId: played!.player2!.entryId, userId: sub }).expect(400);
    expect(blocked.body.error).toContain('已有場次開打');

    // E 換下 other 的一號位：沿用 E 的報名，原選手記為未到
    const outgoing = other!.player1!;
    const replaced = await admin.post(`/api/staff/events/${eventId}/replace-entry`).send({ outgoingEntryId: outgoing.entryId, userId: sub }).expect(200);
    const rows = replaced.body.entries as { id: number; userId: number; status: string; checkedInAt: string | null }[];
    expect(rows.filter((x) => x.userId === sub)).toEqual([expect.objectContaining({ status: 'confirmed' })]);
    expect(rows.find((x) => x.userId === sub)!.checkedInAt).not.toBeNull();
    expect(rows.find((x) => x.id === outgoing.entryId)!.status).toBe('no_show');
    board = (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body;
    const swapped = (board.matches as MatchView[]).find((m) => m.id === other!.id)!;
    expect(swapped.player1!.name).toBe('E');
    expect(swapped.player2!.entryId).toBe(other!.player2!.entryId);
    expect(board.replacement.candidates).toEqual([expect.objectContaining({ name: outgoing.name, status: 'no_show' })]);
    const [audit] = await db.select().from(auditLogs).where(eq(auditLogs.action, 'event.replace-entry'));
    expect(audit!.payload).toMatchObject({ outgoingName: outgoing.name, playerName: 'E', reusedEntry: true });

    // 沒報名的人也能換上，新增一筆已報到的報名；已在賽程中的人不能重複上
    const f = await member('F');
    const fId = (await f.get('/api/members/me').expect(200)).body.id as number;
    await admin.post(`/api/staff/events/${eventId}/replace-entry`).send({ outgoingEntryId: other!.player2!.entryId, userId: sub }).expect(400);
    await admin.post(`/api/staff/events/${eventId}/replace-entry`).send({ outgoingEntryId: other!.player2!.entryId, userId: fId }).expect(200);

    await playAll(eventId, admin);
    await admin.post(`/api/staff/events/${eventId}/finish`).expect(200);
    const final = await ranks(eventId);
    expect([...final.values()].filter((r) => r !== null)).toHaveLength(4);
    const notes = await agents.get('E')!.get('/api/members/notifications').expect(200);
    expect(notes.body.some((n: { title: string }) => n.title === '已替補進賽程')).toBe(true);
  });

  it('替換選手：循環賽換上的人接手每一輪的場次；團體賽不提供', async () => {
    const eventId = await openEvent(8, 3, { format: 'round_robin' });
    const admin = await staff('admin');
    for (const name of ['A', 'B', 'C']) await (await member(name)).post(`/api/members/events/${eventId}/entries`).expect(201);
    const detail = await admin.get(`/api/staff/events/${eventId}`).expect(200);
    for (const entry of detail.body.entries as { id: number }[]) await admin.post(`/api/staff/entries/${entry.id}/check-in`).expect(200);
    await admin.post(`/api/staff/events/${eventId}/start`).expect(200);
    const target = (detail.body.entries as { id: number; name: string }[]).find((x) => x.name === 'A')!.id;
    const d = await member('D');
    const dId = (await d.get('/api/members/me').expect(200)).body.id as number;
    await admin.post(`/api/staff/events/${eventId}/replace-entry`).send({ outgoingEntryId: target, userId: dId }).expect(200);
    const board = (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body;
    const names = (board.matches as MatchView[]).flatMap((m) => [m.player1?.name, m.player2?.name]);
    expect(names).not.toContain('A');
    expect(names.filter((n) => n === 'D')).toHaveLength(2);

    const team = await openEvent(8, 3, { format: 'team' });
    await admin.post(`/api/staff/events/${team}/replace-entry`).send({ outgoingEntryId: target, userId: dId }).expect(400);
  });

  it('參賽積分：每位參賽者不論名次都加，買幾次命就加幾次，名次範圍外的選手也計入排行榜', async () => {
    const [season] = await db
      .insert(seasons)
      .values({ name: '衝刺賽季', startsAt: new Date(Date.now() - 86400000), endsAt: new Date(Date.now() + 86400000) })
      .returning();
    const table = [10, 6];
    const eventId = await openEvent(8, 3, { seasonId: season!.id, attendancePoints: 2, pointsRule: { bands: [{ maxParticipants: null, table }] } }, { maxEntries: 2, placings: 2 });
    const admin = await staff('admin');
    const a = await member('A');
    await a.post(`/api/members/events/${eventId}/entries`).expect(201);
    await a.post(`/api/members/events/${eventId}/entries`).expect(201);
    for (const name of ['B', 'C', 'D', 'E']) await (await member(name)).post(`/api/members/events/${eventId}/entries`).expect(201);
    const detail = await admin.get(`/api/staff/events/${eventId}`).expect(200);
    for (const entry of detail.body.entries as { id: number }[]) await admin.post(`/api/staff/entries/${entry.id}/check-in`).expect(200);
    await admin.post(`/api/staff/events/${eventId}/start`).expect(200);
    await playAll(eventId, admin);
    await admin.post(`/api/staff/events/${eventId}/finish`).expect(200);

    const rows = await db.select().from(entries).where(eq(entries.eventId, eventId));
    const totals = new Map<number, number>();
    for (const r of rows) {
      const ranked = r.finalRank === null ? 0 : table[r.finalRank - 1] ?? 0;
      expect(r.points).toBe(ranked + 2);
      totals.set(r.userId, (totals.get(r.userId) ?? 0) + ranked + 2);
    }
    const me = await a.get('/api/members/me').expect(200);
    const myLives = rows.filter((r) => r.userId === me.body.id);
    expect(myLives).toHaveLength(2);
    expect(rows.filter((r) => r.finalRank === null).length).toBeGreaterThan(0);

    const ranking = await request(app).get(`/api/dojo/rankings?season=${season!.id}`).expect(200);
    const board = new Map((ranking.body as { userId: number; points: number }[]).map((r) => [r.userId, r.points] as const));
    expect(board.size).toBe(5);
    for (const [userId, total] of totals) expect(board.get(userId)).toBe(total);

    const unranked = [...totals.keys()].find((userId) => rows.every((r) => r.userId !== userId || r.finalRank === null))!;
    const player = await request(app).get(`/api/dojo/players/${unranked}`).expect(200);
    expect(player.body.seasonRecords[0]).toMatchObject({ points: 2, events: 1 });
    expect(player.body.seasonRecords[0].records[0]).toMatchObject({ eventId, rank: 0, points: 2, placings: [{ rank: 0, points: 2, rankPoints: 0, attendancePoints: 2 }] });

    // 買命的兩條命仍併成一場，但每條命的名次與積分逐筆列出，名次好的在前、沒名次的最後
    const mine = (await request(app).get(`/api/dojo/players/${me.body.id}`).expect(200)).body.seasonRecords[0];
    expect(mine.events).toBe(1);
    const record = mine.records.find((r: { eventId: number | null }) => r.eventId === eventId);
    const expected = myLives
      // 參賽積分每條命 2 分，其餘是名次積分
      .map((r) => ({ rank: r.finalRank ?? 0, points: r.points, rankPoints: r.points! - 2, attendancePoints: 2 }))
      .sort((x, y) => (x.rank || Infinity) - (y.rank || Infinity));
    expect(record.placings).toEqual(expected);
    expect(record.points).toBe(expected.reduce((n, p) => n + p.points!, 0));
  });

  it('8 人賽事結算後解鎖稱號，可以配戴並顯示在排名；未取得的不能配戴', async () => {
    const [season] = await db
      .insert(seasons)
      .values({ name: '稱號賽季', startsAt: new Date(Date.now() - 86400000), endsAt: new Date(Date.now() + 86400000) })
      .returning();
    const eventId = await openEvent(8, 3, { seasonId: season!.id });
    const admin = await staff('admin');
    const players: { agent: Awaited<ReturnType<typeof member>>; id: number }[] = [];
    for (const name of ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']) {
      const agent = await member(name);
      await agent.post(`/api/members/events/${eventId}/entries`).expect(201);
      const me = await agent.get('/api/members/me').expect(200);
      await admin.post(`/api/staff/events/${eventId}/check-in`).send({ code: checkInCode(me.body.id) }).expect(200);
      players.push({ agent, id: me.body.id });
    }
    await admin.post(`/api/staff/events/${eventId}/start`).expect(200);
    await playAll(eventId, admin);
    await admin.post(`/api/staff/events/${eventId}/finish`).expect(200);

    const rows = await db.select().from(entries).where(eq(entries.eventId, eventId));
    const byRank = (rank: number) => players.find((p) => p.id === rows.find((r) => r.finalRank === rank)!.userId)!;
    const champion = byRank(1);
    const fifth = players.find((p) => (rows.find((r) => r.userId === p.id)!.finalRank ?? 99) > 3)!;

    const unlocked = async (agent: typeof champion.agent) => {
      const board = await agent.get('/api/dojo/titles').expect(200);
      return board.body.titles as { id: string; unlocked: boolean; current: number }[];
    };
    const won = await unlocked(champion.agent);
    expect(won.filter((t) => t.unlocked).map((t) => t.id)).toEqual(expect.arrayContaining(['events-1', 'podium-1', 'champion-1']));
    expect(won.find((t) => t.id === 'xtreme-10')!.current).toBe(3);
    const other = await unlocked(fifth.agent);
    expect(other.find((t) => t.id === 'events-1')!.unlocked).toBe(true);
    expect(other.find((t) => t.id === 'podium-1')!.unlocked).toBe(false);

    const guest = await request(app).get('/api/dojo/titles').expect(200);
    expect(guest.body.signedIn).toBe(false);
    expect(guest.body.titles[0].current).toBeNull();

    await champion.agent.put('/api/members/me/title').send({ titleId: 'events-10' }).expect(400);
    const worn = await champion.agent.put('/api/members/me/title').send({ titleId: 'champion-1' }).expect(200);
    expect(worn.body.title).toEqual({ id: 'champion-1', name: '第一座獎盃', category: 'placing', tier: 2 });
    const ranking = await request(app).get(`/api/dojo/rankings?season=${season!.id}`).expect(200);
    expect(ranking.body.find((r: { userId: number }) => r.userId === champion.id).title).toEqual({ id: 'champion-1', name: '第一座獎盃', category: 'placing', tier: 2 });

    const notes = await champion.agent.get('/api/members/notifications').expect(200);
    const notice = notes.body.find((n: { title: string }) => n.title === '取得新稱號');
    expect(notice.body).toContain('「第一座獎盃」');
    expect(await db.select().from(userTitles).where(eq(userTitles.userId, champion.id))).not.toHaveLength(0);
    expect((await unlocked(champion.agent)).find((t) => t.id === 'champion-1')).toMatchObject({ unlocked: true, holders: 1 });

    // 成績更正後名次不見了，已取得的稱號仍然保留，也不會重發通知
    await db.update(entries).set({ finalRank: null }).where(eq(entries.userId, champion.id));
    const kept = await champion.agent.get('/api/members/me').expect(200);
    expect(kept.body.title).toEqual({ id: 'champion-1', name: '第一座獎盃', category: 'placing', tier: 2 });
    expect((await unlocked(champion.agent)).find((t) => t.id === 'champion-1')!.unlocked).toBe(true);

    // 頭像框和稱號分開設定
    expect(kept.body.titleFrameId).toBeNull();
    await champion.agent.put('/api/members/me/title-frame').send({ titleId: 'events-10' }).expect(400);
    await champion.agent.put('/api/members/me/title-frame').send({ titleId: 'team-rank-1' }).expect(400);
    await request(app).put('/api/members/me/title-frame').send({ titleId: 'events-1' }).expect(401);
    const framed = await champion.agent.put('/api/members/me/title-frame').send({ titleId: 'podium-1' }).expect(200);
    expect(framed.body).toMatchObject({ equippedTitleFrameId: 'podium-1', titleFrameId: 'podium-1', title: { id: 'champion-1' } });
    const switched = await champion.agent.put('/api/members/me/title').send({ titleId: 'events-1' }).expect(200);
    expect(switched.body).toMatchObject({ titleFrameId: 'podium-1', title: { id: 'events-1' } });

    const removed = await champion.agent.put('/api/members/me/title').send({ titleId: null }).expect(200);
    expect(removed.body).toMatchObject({ title: null, titleFrameId: 'podium-1' });
    expect((await request(app).get(`/api/dojo/players/${champion.id}`)).body).toMatchObject({ title: null, titleFrameId: 'podium-1' });
    const framedBoard = await request(app).get(`/api/dojo/rankings?season=${season!.id}`).expect(200);
    expect(framedBoard.body.find((r: { userId: number }) => r.userId === champion.id)).toMatchObject({ title: null, titleFrameId: 'podium-1' });

    await champion.agent.put('/api/members/me/title').send({ titleId: 'champion-1' }).expect(200);
    const bare = await champion.agent.put('/api/members/me/title-frame').send({ titleId: null }).expect(200);
    expect(bare.body).toMatchObject({ equippedTitleFrameId: null, titleFrameId: null, title: { id: 'champion-1' } });

    // 夜貓子：最後一場對戰在台北時間 23:59 完成不算，隔天 0 點以後才算
    const ids = players.map((p) => p.id);
    await db.update(events).set({ startsAt: new Date('2026-03-10T11:00:00.000Z') }).where(eq(events.id, eventId));
    await db.update(matches).set({ completedAt: new Date('2026-03-10T15:59:00.000Z') }).where(eq(matches.eventId, eventId));
    expect((await grantTitles(db, ids)).filter((g) => g.titleId === 'night-1')).toHaveLength(0);
    await db.update(matches).set({ completedAt: new Date('2026-03-10T16:20:00.000Z') }).where(eq(matches.eventId, eventId));
    expect((await grantTitles(db, ids)).filter((g) => g.titleId === 'night-1').map((g) => g.userId).sort()).toEqual([...ids].sort());
    expect((await unlocked(champion.agent)).find((t) => t.id === 'night-1')).toMatchObject({ unlocked: true, holders: 8 });

    // 賽季紀念稱號：在這個賽季打了 1 場，取得 Lv.1；只能配戴稱號，沒有頭像框
    const seasonTitle = `season-${season!.id}-1`;
    expect((await unlocked(champion.agent)).find((t) => t.id === seasonTitle)).toMatchObject({ unlocked: true, holders: 8, name: '稱號賽季 Lv.1', category: 'season' });
    expect((await unlocked(champion.agent)).find((t) => t.id === `season-${season!.id}-2`)).toMatchObject({ unlocked: false, current: 1 });
    expect(notice.body).toContain('「稱號賽季 Lv.1」');
    const seasonWorn = await champion.agent.put('/api/members/me/title').send({ titleId: seasonTitle }).expect(200);
    expect(seasonWorn.body.title).toEqual({ id: seasonTitle, name: '稱號賽季 Lv.1', category: 'season', tier: 1 });
    await champion.agent.put('/api/members/me/title').send({ titleId: `season-${season!.id}-2` }).expect(400);
    await champion.agent.put('/api/members/me/title-frame').send({ titleId: seasonTitle }).expect(400);
    // 賽季改名，稱號名稱跟著改
    await db.update(seasons).set({ name: '第二屆積分榮譽戰' }).where(eq(seasons.id, season!.id));
    expect((await champion.agent.get('/api/members/me').expect(200)).body.title).toMatchObject({ id: seasonTitle, name: '第二屆積分榮譽戰 Lv.1' });
  });

  it('手動調整戰隊積分達標時取得稱號並收到通知', async () => {
    const [red] = await db.insert(teams).values([{ name: '紅隊' }]).returning();
    const [season] = await db
      .insert(seasons)
      .values({ name: '調分賽季', startsAt: new Date(Date.now() - 86400000), endsAt: new Date(Date.now() + 86400000) })
      .returning();
    const player = await member('阿光');
    const me = await joinTeam(player, red!.id);
    const admin = await staff('admin');
    const adjust = (delta: number, applyToTeam: boolean) =>
      admin.post(`/api/staff/seasons/${season!.id}/points`).send({ userId: me.body.id, delta, reason: '補登', applyToTeam }).expect(201);

    await adjust(5, false);
    expect(await db.select().from(userTitles)).toHaveLength(0);
    await adjust(5, true);
    const rows = await db.select().from(userTitles).where(eq(userTitles.userId, me.body.id));
    expect(rows.map((r) => r.titleId)).toEqual(['team-points-5']);
    const notes = await player.get('/api/members/notifications').expect(200);
    expect(notes.body[0]).toMatchObject({ title: '取得新稱號', eventId: null });
    expect(notes.body[0].body).toContain('「戰隊推進器」');
  });

  it('只有單淘汰與團體賽可以開放買命', async () => {
    const admin = await staff('admin');
    const res = await admin.post('/api/staff/events').send({
      name: '瑞士買命',
      venueId: 'taipei',
      seasonId: null,
      startsAt: new Date().toISOString(),
      capacity: 8,
      entryFee: 0,
      format: 'swiss',
      formatOptions: { seeding: 'random', thirdPlaceMatch: false, swissRounds: 3, pointsToWin: 4, placings: null, playoffSize: null, maxEntries: 2 },
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('只有單淘汰與團體賽可以開放買命');
  });

  it('3 人單淘汰加季軍賽可以完賽，首輪敗者第三名', async () => {
    const { eventId, admin } = await startWith(['A', 'B', 'C'], {}, { thirdPlaceMatch: true });
    const played = await playAll(eventId, admin);
    expect(played.every((m) => m.status === 'done')).toBe(true);
    await admin.post(`/api/staff/events/${eventId}/finish`).expect(200);
    expect([...(await ranks(eventId)).values()].sort()).toEqual([1, 2, 3]);
  });

  it('單淘汰取前 6 名：加打排位賽，每個名次都分出來', async () => {
    const { eventId, admin } = await startWith(['A', 'B', 'C', 'D', 'E', 'F'], {}, { placings: 6 });
    const played = await playAll(eventId, admin);
    expect(played.filter((m) => m.bracket === 'p5-6')).toHaveLength(1);
    expect(played.filter((m) => m.bracket === 'p3-4')).toHaveLength(1);
    await admin.post(`/api/staff/events/${eventId}/finish`).expect(200);
    const r = await ranks(eventId);
    expect([...r.entries()].sort((a, b) => a[0] - b[0]).map(([, rank]) => rank)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('瑞士制打完自動產生決賽圈；取前 4 名時第 5 名以後沒有名次', async () => {
    const { eventId, admin } = await startWith(['A', 'B', 'C', 'D', 'E', 'F'], { format: 'swiss' }, { swissRounds: 2, playoffSize: 4, placings: 4 });
    const played = await playAll(eventId, admin);
    const playoff = played.filter((m) => m.stage === 'playoff');
    expect(playoff.filter((m) => m.bracket === 'main')).toHaveLength(3);
    expect(playoff.filter((m) => m.bracket === 'p3-4')).toHaveLength(1);
    await admin.post(`/api/staff/events/${eventId}/finish`).expect(200);
    const r = await ranks(eventId);
    expect([...r.values()].filter((v) => v !== null).sort()).toEqual([1, 2, 3, 4]);
    expect([...r.values()].filter((v) => v === null)).toHaveLength(2);
  });
});

describe('賽季積分', () => {
  it('關閉的賽季不能被新賽事選用，既有賽事仍可修改其他欄位', async () => {
    const admin = await staff('admin');
    const created = await admin.post('/api/staff/seasons').send({
      name: '已結束賽季',
      startsAt: new Date(Date.now() - 2 * 86400000).toISOString(),
      endsAt: new Date(Date.now() - 86400000).toISOString(),
      qualifiers: { individual: 0, team: 0 },
    });
    expect(created.status).toBe(201);
    expect(created.body.openForEvents).toBe(true);
    const seasonId = created.body.id as number;
    const eventBody = {
      name: '季末賽',
      venueId: 'taipei',
      seasonId,
      startsAt: new Date().toISOString(),
      capacity: 8,
      entryFee: 0,
      format: 'single_elimination',
      formatOptions: { seeding: 'random', thirdPlaceMatch: false, swissRounds: 4, pointsToWin: 4, placings: null, playoffSize: null, maxEntries: 1 },
    };
    const event = await admin.post('/api/staff/events').send(eventBody);
    expect(event.status).toBe(201);

    const closed = await admin.patch(`/api/staff/seasons/${seasonId}`).send({ openForEvents: false });
    expect(closed.status).toBe(200);
    expect(closed.body.openForEvents).toBe(false);

    const rejected = await admin.post('/api/staff/events').send(eventBody);
    expect(rejected.status).toBe(400);
    expect(rejected.body.error).toBe('這個賽季已關閉，不能再加入賽事');

    await admin.patch(`/api/staff/events/${event.body.id}`).send({ name: '季末賽改名', seasonId }).expect(200);
    await admin.patch(`/api/staff/events/${event.body.id}`).send({ seasonId: null }).expect(200);
    const back = await admin.patch(`/api/staff/events/${event.body.id}`).send({ seasonId });
    expect(back.status).toBe(400);
  });

  it('手動調整會寫入稽核紀錄並計入排名', async () => {
    const admin = await staff('admin');
    const created = await admin.post('/api/staff/seasons').send({
      name: '榮譽戰',
      startsAt: new Date(Date.now() - 86400000).toISOString(),
      endsAt: new Date(Date.now() + 86400000).toISOString(),
      announcement: '',
      qualifiers: { individual: 6, team: 4 },
      pointsRule: {
        bands: [
          { maxParticipants: 20, table: [3, 1] },
          { maxParticipants: 40, table: [5, 3, 2] },
          { maxParticipants: null, table: [10, 5, 3] },
        ],
      },
    });
    expect(created.status).toBe(201);
    const seasonId = created.body.id as number;

    const player = await member('阿光');
    const me = await player.get('/api/members/me').expect(200);
    const adj = await admin.post(`/api/staff/seasons/${seasonId}/points`).send({
      userId: me.body.id,
      delta: 3,
      reason: '季軍漏給分',
      applyToTeam: false,
    });
    expect(adj.status).toBe(201);
    expect(adj.body.total).toBe(3);
    expect(adj.body.adjusted).toBe(3);

    const logs = await admin.get(`/api/staff/seasons/${seasonId}/audit-logs`).expect(200);
    expect(logs.body.items[0].summary).toContain('季軍漏給分');
    expect(logs.body.items[0].staffName).toBe('站長');
    expect(logs.body.items[0]).toMatchObject({ scope: 'person', teamName: null });
    expect(logs.body).toMatchObject({ page: 1, total: 1 });

    const board = await request(app).get(`/api/dojo/rankings?season=${seasonId}`).expect(200);
    expect(board.body[0].points).toBe(3);
    expect(board.body[0].records.some((r: { eventId: number | null }) => r.eventId === null)).toBe(true);

    await player.patch('/api/members/me').send({ displayName: '阿光', instagram: 'aguang', lineCommunity: '陀螺同好會', bio: '新手' }).expect(200);
    const withProfile = await request(app).get(`/api/dojo/rankings?season=${seasonId}`).expect(200);
    expect(withProfile.body[0]).toMatchObject({ instagram: 'aguang', bio: '新手' });
    const profile = await request(app).get(`/api/dojo/players/${me.body.id}`).expect(200);
    expect(profile.body).toMatchObject({ id: me.body.id, name: '阿光', instagram: 'aguang', lineCommunity: '陀螺同好會', bio: '新手', teamName: null });
    expect(profile.body).not.toHaveProperty('email');
    await request(app).get('/api/dojo/players/999999').expect(404);
  });

  it('選手簡介附上各賽季戰績，名次與排行榜一致，新賽季在前', async () => {
    const day = 86400000;
    const [old, now] = await db
      .insert(seasons)
      .values([
        { name: '第一季', startsAt: new Date(Date.now() - 60 * day), endsAt: new Date(Date.now() - 30 * day) },
        { name: '第二季', startsAt: new Date(Date.now() - day), endsAt: new Date(Date.now() + day) },
      ])
      .returning();
    const a = (await (await member('阿光')).get('/api/members/me').expect(200)).body.id as number;
    const b = (await (await member('小明')).get('/api/members/me').expect(200)).body.id as number;
    const oldCup = await openEvent(8, 4, { seasonId: old!.id, state: 'finished', name: '舊盃', finalizedAt: new Date() });
    const nowCup = await openEvent(8, 4, { seasonId: now!.id, state: 'finished', name: '新盃', finalizedAt: new Date() });
    const coinCup = await openEvent(8, 4, { seasonId: now!.id, state: 'finished', name: '金幣盃', game: 'coin', finalizedAt: new Date() });
    await db.insert(entries).values([
      { eventId: oldCup, userId: a, status: 'confirmed', finalRank: 1, points: 5 },
      { eventId: oldCup, userId: b, status: 'confirmed', finalRank: 2, points: 3 },
      { eventId: nowCup, userId: a, status: 'confirmed', finalRank: 2, points: 3 },
      { eventId: nowCup, userId: b, status: 'confirmed', finalRank: 1, points: 5 },
      { eventId: coinCup, userId: a, status: 'confirmed', finalRank: 3, points: 1 },
    ]);

    const profile = (await request(app).get(`/api/dojo/players/${a}`).expect(200)).body;
    expect(profile.currentSeasonId).toBe(now!.id);
    expect(profile.seasonRecords.map((r: { seasonName: string; game: string }) => `${r.seasonName}:${r.game}`)).toEqual([
      '第二季:beyblade',
      '第二季:coin',
      '第一季:beyblade',
    ]);
    expect(profile.seasonRecords[0]).toMatchObject({ rank: 2, points: 3, champions: 0, runnersUp: 1, thirds: 0, events: 1 });
    expect(profile.seasonRecords[0].records[0]).toMatchObject({ eventId: nowCup, eventName: '新盃', rank: 2, participants: 2 });
    expect(profile.seasonRecords[1]).toMatchObject({ rank: 1, points: 1, thirds: 1, events: 1 });
    expect(profile.seasonRecords[2]).toMatchObject({ rank: 1, points: 5, champions: 1, events: 1 });

    const board = (await request(app).get(`/api/dojo/rankings?season=${now!.id}`).expect(200)).body;
    expect(board.find((r: { userId: number }) => r.userId === a).rank).toBe(profile.seasonRecords[0].rank);

    const newcomer = (await (await member('新人')).get('/api/members/me').expect(200)).body.id as number;
    expect((await request(app).get(`/api/dojo/players/${newcomer}`).expect(200)).body.seasonRecords).toEqual([]);
  });

  it('負數可以扣回，但不能扣到 0 以下', async () => {
    const admin = await staff('admin');
    const seasonId = (
      await admin
        .post('/api/staff/seasons')
        .send({
          name: '扣回賽季',
          startsAt: new Date(Date.now() - 86400000).toISOString(),
          endsAt: new Date(Date.now() + 86400000).toISOString(),
          announcement: '',
          qualifiers: { individual: 0, team: 0 },
          pointsRule: { bands: [{ maxParticipants: null, table: [3] }] },
        })
        .expect(201)
    ).body.id as number;
    const player = await member('阿光');
    const me = await player.get('/api/members/me').expect(200);
    const send = (delta: number) =>
      admin.post(`/api/staff/seasons/${seasonId}/points`).send({ userId: me.body.id, delta, reason: '更正', applyToTeam: false });

    const empty = await send(-1);
    expect(empty.status).toBe(400);
    expect(empty.body.error).toBe('積分不足，目前只有 0 分');

    expect((await send(5)).body.total).toBe(5);
    expect((await send(-2)).body).toMatchObject({ total: 3, adjusted: 3 });
    const over = await send(-4);
    expect(over.status).toBe(400);
    expect(over.body.error).toBe('積分不足，目前只有 3 分');

    const board = await request(app).get(`/api/dojo/rankings?season=${seasonId}`).expect(200);
    expect(board.body[0].points).toBe(3);
  });

  it('可以扣回某一場的積分，同一場不能再扣，並從當時的戰隊收回', async () => {
    const [red, blue] = await db.insert(teams).values([{ name: '紅隊' }, { name: '藍隊' }]).returning();
    const [season] = await db
      .insert(seasons)
      .values({ name: '扣回賽', startsAt: new Date(Date.now() - 86400000), endsAt: new Date(Date.now() + 86400000) })
      .returning();
    const player = await member('阿光');
    const me = await joinTeam(player, red!.id);
    const eventId = await openEvent(8, 4, { seasonId: season!.id, state: 'finished', name: '週末賽', finalizedAt: new Date() });
    await db.insert(entries).values({ eventId, userId: me.body.id, teamId: red!.id, status: 'confirmed', finalRank: 1, points: 3 });
    const admin = await staff('admin');
    await admin.patch(`/api/staff/players/${me.body.id}`).send({ teamId: blue!.id }).expect(200);

    const back = await admin.post(`/api/staff/seasons/${season!.id}/points`).send({
      userId: me.body.id,
      delta: -3,
      reason: '扣回「週末賽」積分',
      applyToTeam: true,
      eventId,
    });
    expect(back.status).toBe(201);
    expect(back.body).toMatchObject({ total: 0, eventPoints: 3, adjusted: -3 });
    expect(back.body.events[0]).toMatchObject({ eventId, points: 3, clawed: true, teamId: red!.id });

    const again = await admin.post(`/api/staff/seasons/${season!.id}/points`).send({
      userId: me.body.id,
      delta: -3,
      reason: '再扣一次',
      applyToTeam: true,
      eventId,
    });
    expect(again.status).toBe(400);
    expect(again.body.error).toBe('這場積分已經扣回');

    expect((await request(app).get(`/api/dojo/rankings?season=${season!.id}`)).body).toEqual([]);
    expect((await request(app).get(`/api/dojo/teams?season=${season!.id}`)).body).toEqual([]);

    const logs = await admin.get(`/api/staff/seasons/${season!.id}/audit-logs`).expect(200);
    expect(logs.body.items[0]).toMatchObject({ scope: 'person-and-team', teamName: '紅隊' });
  });

  it('戰隊積分可以單獨加減，不計入個人', async () => {
    const [red] = await db.insert(teams).values([{ name: '紅隊' }]).returning();
    const admin = await staff('admin');
    const seasonId = (
      await admin
        .post('/api/staff/seasons')
        .send({
          name: '戰隊分賽季',
          startsAt: new Date(Date.now() - 86400000).toISOString(),
          endsAt: new Date(Date.now() + 86400000).toISOString(),
          announcement: '',
          qualifiers: { individual: 0, team: 0 },
          pointsRule: { bands: [{ maxParticipants: null, table: [3] }] },
        })
        .expect(201)
    ).body.id as number;
    const player = await member('阿光');
    const me = await joinTeam(player, red!.id);
    await admin.post(`/api/staff/seasons/${seasonId}/points`).send({ userId: me.body.id, delta: 2, reason: '個人', applyToTeam: false }).expect(201);

    const send = (delta: number) => admin.post(`/api/staff/seasons/${seasonId}/team-points`).send({ teamId: red!.id, delta, reason: '戰隊加分' });
    const up = await send(4);
    expect(up.status).toBe(201);
    expect(up.body).toMatchObject({ memberPoints: 0, adjusted: 4, total: 4 });

    const players = await request(app).get(`/api/dojo/rankings?season=${seasonId}`).expect(200);
    expect(players.body[0]).toMatchObject({ points: 2 });
    const board = await request(app).get(`/api/dojo/teams?season=${seasonId}`).expect(200);
    expect(board.body[0]).toMatchObject({ name: '紅隊', points: 4, adjusted: 4, members: [] });

    expect((await send(-1)).body.total).toBe(3);
    const over = await send(-10);
    expect(over.status).toBe(400);
    expect(over.body.error).toBe('戰隊積分不足，目前只有 3 分');
    expect((await request(app).get(`/api/dojo/rankings?season=${seasonId}`)).body[0].points).toBe(2);

    const logs = await admin.get(`/api/staff/seasons/${seasonId}/audit-logs`).expect(200);
    expect(logs.body.items.find((r: { summary: string }) => r.summary.includes('戰隊加分'))).toMatchObject({ scope: 'team', teamName: '紅隊' });
    expect(logs.body.items.find((r: { summary: string }) => r.summary.includes('：個人'))).toMatchObject({ scope: 'person', teamName: null });
  });

  it('舊稽核紀錄沒有對象欄位時，仍能看出是個人、同步戰隊或戰隊', async () => {
    const [red] = await db.insert(teams).values([{ name: '紅隊' }]).returning();
    const [season] = await db
      .insert(seasons)
      .values({ name: '舊紀錄賽季', startsAt: new Date(Date.now() - 86400000), endsAt: new Date(Date.now() + 86400000) })
      .returning();
    const [adminRow] = await db.select({ id: staffAccounts.id }).from(staffAccounts).where(eq(staffAccounts.username, 'admin'));
    await db.insert(auditLogs).values([
      {
        staffId: adminRow!.id,
        action: 'season.points.adjust',
        entityType: 'season',
        entityId: String(season!.id),
        summary: '阿光 +3 分：只給個人',
        payload: { userId: 1, displayName: '阿光', delta: 3, reason: '只給個人', teamId: null, eventId: null },
      },
      {
        staffId: adminRow!.id,
        action: 'season.points.adjust',
        entityType: 'season',
        entityId: String(season!.id),
        summary: '阿光 +2 分：人也算戰隊',
        payload: { userId: 1, displayName: '阿光', delta: 2, reason: '人也算戰隊', teamId: red!.id, eventId: null },
      },
      {
        staffId: adminRow!.id,
        action: 'season.team-points.adjust',
        entityType: 'season',
        entityId: String(season!.id),
        summary: '紅隊 +4 分：只給戰隊',
        payload: { teamId: red!.id, teamName: '紅隊', delta: 4, reason: '只給戰隊' },
      },
    ]);

    const admin = await staff('admin');
    const logs = await admin.get(`/api/staff/seasons/${season!.id}/audit-logs`).expect(200);
    const bySummary = (text: string) => logs.body.items.find((r: { summary: string }) => r.summary === text);
    expect(bySummary('阿光 +3 分：只給個人')).toMatchObject({ scope: 'person', teamName: null });
    expect(bySummary('阿光 +2 分：人也算戰隊')).toMatchObject({ scope: 'person-and-team', teamName: '紅隊' });
    expect(bySummary('紅隊 +4 分：只給戰隊')).toMatchObject({ scope: 'team', teamName: '紅隊' });
  });

  it('稽核紀錄可以翻到更早的調整', async () => {
    const [season] = await db
      .insert(seasons)
      .values({ name: '翻頁賽季', startsAt: new Date(Date.now() - 86400000), endsAt: new Date(Date.now() + 86400000) })
      .returning();
    const [adminRow] = await db.select({ id: staffAccounts.id }).from(staffAccounts).where(eq(staffAccounts.username, 'admin'));
    const now = Date.now();
    await db.insert(auditLogs).values(
      Array.from({ length: 21 }, (_, i) => ({
        staffId: adminRow!.id,
        action: 'season.points.adjust' as const,
        entityType: 'season',
        entityId: String(season!.id),
        summary: `第 ${i + 1} 筆`,
        payload: { teamId: null },
        createdAt: new Date(now + i * 1000),
      })),
    );
    const admin = await staff('admin');
    const first = await admin.get(`/api/staff/seasons/${season!.id}/audit-logs`).expect(200);
    expect(first.body).toMatchObject({ total: 21, page: 1, pageSize: 20 });
    expect(first.body.items).toHaveLength(20);
    expect(first.body.items[0].summary).toBe('第 21 筆');
    const second = await admin.get(`/api/staff/seasons/${season!.id}/audit-logs`).query({ page: 2 }).expect(200);
    expect(second.body.items).toEqual([expect.objectContaining({ summary: '第 1 筆', scope: 'person' })]);
  });
});

describe('選手戰隊', () => {
  it('申請加入要隊長核准，報名中的賽事一起歸到新戰隊；可以自己退出再申請別隊', async () => {
    const [red, blue] = await db.insert(teams).values([{ name: '紅隊' }, { name: '藍隊' }]).returning();
    const captain = await member('紅隊長');
    const captainId = (await captain.get('/api/members/me').expect(200)).body.id;
    const admin = await staff('admin');
    await admin.patch(`/api/staff/players/${captainId}`).send({ teamId: red!.id }).expect(200);
    await admin.patch(`/api/staff/teams/${red!.id}`).send({ captainUserId: captainId }).expect(200);

    const eventId = await openEvent(8);
    const player = await member('阿明');
    await player.post(`/api/members/events/${eventId}/entries`).expect(201);

    // 先申請藍隊，再改申請紅隊：同時只有一筆
    await player.put('/api/members/me/team-request').send({ teamId: blue!.id }).expect(200);
    const pending = await player.put('/api/members/me/team-request').send({ teamId: red!.id }).expect(200);
    expect(pending.body.team).toBeNull();
    expect(pending.body.teamRequest).toMatchObject({ teamId: red!.id, teamName: '紅隊' });

    const roster = await captain.get('/api/members/me/team').expect(200);
    expect(roster.body.requests).toEqual([expect.objectContaining({ name: '阿明' })]);
    const [toCaptain] = await db.select().from(notifications).where(eq(notifications.userId, captainId));
    expect(toCaptain!.title).toBe('有人申請加入戰隊');

    // 一般隊員不能審核
    const approved = await captain.post(`/api/members/captain/team/requests/${roster.body.requests[0].id}/approve`).expect(200);
    expect(approved.body.requests).toEqual([]);
    expect(approved.body.members.map((m: { name: string }) => m.name)).toEqual(['紅隊長', '阿明']);
    const joined = await player.get('/api/members/me').expect(200);
    expect(joined.body.team.name).toBe('紅隊');
    expect(joined.body.teamRequest).toBeNull();
    const [entry] = await db.select().from(entries).where(eq(entries.eventId, eventId));
    expect(entry!.teamId).toBe(red!.id);
    await player.put('/api/members/me/team-request').send({ teamId: blue!.id }).expect(409);

    // 自己退出：未結算的報名跟著變成無戰隊，之後可以申請別隊
    const left = await player.delete('/api/members/me/team').expect(200);
    expect(left.body.team).toBeNull();
    const [after] = await db.select().from(entries).where(eq(entries.eventId, eventId));
    expect(after!.teamId).toBeNull();
    await player.put('/api/members/me/team-request').send({ teamId: blue!.id }).expect(200);
    await player.delete('/api/members/me/team-request').expect(200);
    expect((await player.get('/api/members/me').expect(200)).body.teamRequest).toBeNull();
  });

  it('選手可以自己建立戰隊並成為隊長；已有戰隊或同名時不能建立', async () => {
    await db.insert(teams).values([{ name: '紅隊' }]);
    const [red] = await db.select().from(teams).where(eq(teams.name, '紅隊'));
    const eventId = await openEvent(8);
    const founder = await member('阿創');
    await founder.post(`/api/members/events/${eventId}/entries`).expect(201);
    await founder.put('/api/members/me/team-request').send({ teamId: red!.id }).expect(200);

    await founder.post('/api/members/me/team').send({ name: '紅隊' }).expect(409);
    await founder.post('/api/members/me/team').send({ name: '  ' }).expect(400);
    const created = await founder.post('/api/members/me/team').send({ name: ' 新星隊 ' }).expect(201);
    expect(created.body.team.name).toBe('新星隊');
    expect(created.body.teamRequest).toBeNull();

    const roster = await founder.get('/api/members/me/team').expect(200);
    expect(roster.body.members).toEqual([expect.objectContaining({ name: '阿創', captain: true })]);
    const [entry] = await db.select().from(entries).where(eq(entries.eventId, eventId));
    expect(entry!.teamId).toBe(roster.body.id);
    await founder.post('/api/members/me/team').send({ name: '第二隊' }).expect(409);

    // 新戰隊預設開放招募，其他選手可以申請
    const joiner = await member('小新');
    await joiner.put('/api/members/me/team-request').send({ teamId: roster.body.id }).expect(200);
  });

  it('隊長可以拒絕申請、移出隊員、交出隊長；隊長要先交出才能退出', async () => {
    const [red] = await db.insert(teams).values([{ name: '紅隊' }]).returning();
    const captain = await member('紅隊長');
    const mate = await member('小華');
    const outsider = await member('路人');
    const [captainId, mateId] = [(await captain.get('/api/members/me')).body.id, (await mate.get('/api/members/me')).body.id];
    const admin = await staff('admin');
    await admin.patch(`/api/staff/players/${captainId}`).send({ teamId: red!.id }).expect(200);
    await admin.patch(`/api/staff/players/${mateId}`).send({ teamId: red!.id }).expect(200);
    await admin.patch(`/api/staff/teams/${red!.id}`).send({ captainUserId: captainId }).expect(200);

    // 一般隊員不能管理
    await outsider.put('/api/members/me/team-request').send({ teamId: red!.id }).expect(200);
    const requestId = (await captain.get('/api/members/me/team').expect(200)).body.requests[0].id;
    await mate.post(`/api/members/captain/team/requests/${requestId}/approve`).expect(403);
    await mate.delete(`/api/members/captain/team/members/${captainId}`).expect(403);

    await captain.post(`/api/members/captain/team/requests/${requestId}/reject`).expect(200);
    const outsiderView = await outsider.get('/api/members/me').expect(200);
    expect(outsiderView.body.team).toBeNull();
    expect(outsiderView.body.teamRequest).toBeNull();
    await captain.post(`/api/members/captain/team/requests/${requestId}/approve`).expect(404);

    // 隊長還有隊員時不能直接退出，交出隊長後可以
    await captain.delete('/api/members/me/team').expect(403);
    await captain.delete(`/api/members/captain/team/members/${captainId}`).expect(400);
    const handed = await captain.put('/api/members/captain/team/captain').send({ userId: mateId }).expect(200);
    expect(handed.body.isCaptain).toBe(false);
    expect((await mate.get('/api/members/me').expect(200)).body.isCaptain).toBe(true);

    // 新隊長把前隊長移出
    const removed = await mate.delete(`/api/members/captain/team/members/${captainId}`).expect(200);
    expect(removed.body.members.map((m: { name: string }) => m.name)).toEqual(['小華']);
    const notices = await db.select().from(notifications).where(eq(notifications.userId, captainId));
    expect(notices.map((n) => n.title)).toContain('已離開戰隊');

    // 只剩自己的隊長可以直接退出，戰隊變成沒有隊長
    await mate.delete('/api/members/me/team').expect(200);
    const [team] = await db.select().from(teams).where(eq(teams.id, red!.id));
    expect(team!.captainUserId).toBeNull();
  });

  it('副隊長可以審核申請、移出一般隊員、編輯介紹；只有隊長能指定副隊長，最多 2 位', async () => {
    const [red] = await db.insert(teams).values([{ name: '紅隊' }]).returning();
    const names = ['紅隊長', '副手', '副手二', '副手三', '隊員甲'] as const;
    const agents = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await member(n)] as const)));
    const ids: Record<string, number> = {};
    for (const n of names) ids[n] = (await agents[n]!.get('/api/members/me')).body.id;
    const admin = await staff('admin');
    for (const n of names) await admin.patch(`/api/staff/players/${ids[n]}`).send({ teamId: red!.id }).expect(200);
    await admin.patch(`/api/staff/teams/${red!.id}`).send({ captainUserId: ids['紅隊長'] }).expect(200);
    const captain = agents['紅隊長']!;
    const vice = agents['副手']!;

    // 只有隊長能指定；最多 2 位（管理員也受同樣上限）
    await vice.put(`/api/members/captain/team/vice-captains/${ids['隊員甲']}`).send({ viceCaptain: true }).expect(403);
    const roster = await captain.put(`/api/members/captain/team/vice-captains/${ids['副手']}`).send({ viceCaptain: true }).expect(200);
    expect(roster.body.members.find((m: { name: string }) => m.name === '副手').viceCaptain).toBe(true);
    await admin.patch(`/api/staff/players/${ids['副手二']}`).send({ viceCaptain: true }).expect(200);
    await captain.put(`/api/members/captain/team/vice-captains/${ids['副手三']}`).send({ viceCaptain: true }).expect(409);
    expect((await vice.get('/api/members/me').expect(200)).body.isViceCaptain).toBe(true);

    // 副隊長：審核申請、編輯介紹
    const outsider = await member('路人');
    await outsider.put('/api/members/me/team-request').send({ teamId: red!.id }).expect(200);
    const view = await vice.get('/api/members/me/team').expect(200);
    expect(view.body.requests).toHaveLength(1);
    await vice.post(`/api/members/captain/team/requests/${view.body.requests[0].id}/approve`).expect(200);
    await vice.patch('/api/members/captain/team').send({ description: '副隊長寫的介紹' }).expect(200);
    expect((await agents['隊員甲']!.get('/api/members/me/team').expect(200)).body.requests).toEqual([]);

    // 副隊長只能移出一般隊員
    await vice.delete(`/api/members/captain/team/members/${ids['紅隊長']}`).expect(403);
    await vice.delete(`/api/members/captain/team/members/${ids['副手二']}`).expect(403);
    await vice.delete(`/api/members/captain/team/members/${ids['隊員甲']}`).expect(200);

    // 一般隊員不能管理
    await agents['副手三']!.patch('/api/members/captain/team').send({ description: 'x' }).expect(403);

    // 換隊就不再是副隊長；副隊長升任隊長後也不佔名額
    await vice.delete('/api/members/me/team').expect(200);
    const [left] = await db.select().from(users).where(eq(users.id, ids['副手']!));
    expect(left!.viceCaptain).toBe(false);
    await captain.put('/api/members/captain/team/captain').send({ userId: ids['副手二'] }).expect(200);
    const [promoted] = await db.select().from(users).where(eq(users.id, ids['副手二']!));
    expect(promoted!.viceCaptain).toBe(false);
  });

  it('招募設定：暫停招募或額滿時不能申請，額滿時也不能核准', async () => {
    const [red] = await db.insert(teams).values([{ name: '紅隊' }]).returning();
    const captain = await member('紅隊長');
    const captainId = (await captain.get('/api/members/me')).body.id;
    const admin = await staff('admin');
    await admin.patch(`/api/staff/players/${captainId}`).send({ teamId: red!.id }).expect(200);
    await admin.patch(`/api/staff/teams/${red!.id}`).send({ captainUserId: captainId }).expect(200);

    const first = await member('阿明');
    const second = await member('小華');
    await first.put('/api/members/me/team-request').send({ teamId: red!.id }).expect(200);
    const set = await captain.patch('/api/members/captain/team').send({ recruiting: false, recruitMessage: '週末一起練！', memberLimit: 2 }).expect(200);
    expect(set.body.recruit).toEqual({ recruiting: false, message: '週末一起練！', memberLimit: 2 });
    await second.put('/api/members/me/team-request').send({ teamId: red!.id }).expect(400);
    const config = await second.get('/api/dojo/config').expect(200);
    expect(config.body.teams.find((t: { id: number }) => t.id === red!.id).recruiting).toBe(false);

    // 暫停招募時，之前送出的申請仍可核准；核准後滿 2 人
    await captain.patch('/api/members/captain/team').send({ recruiting: true }).expect(200);
    await second.put('/api/members/me/team-request').send({ teamId: red!.id }).expect(200);
    const requests = (await captain.get('/api/members/me/team').expect(200)).body.requests;
    await captain.post(`/api/members/captain/team/requests/${requests[0].id}/approve`).expect(200);
    await captain.post(`/api/members/captain/team/requests/${requests[1].id}/approve`).expect(409);
    const third = await member('路人');
    await third.put('/api/members/me/team-request').send({ teamId: red!.id }).expect(409);
    await captain.patch('/api/members/captain/team').send({ memberLimit: 0 }).expect(400);
  });

  it('戰隊公告：隊長與副隊長發布並通知隊員，置頂排前面；一般隊員不能發', async () => {
    const [red] = await db.insert(teams).values([{ name: '紅隊' }]).returning();
    const captain = await member('紅隊長');
    const vice = await member('副手');
    const mate = await member('隊員甲');
    const ids = await Promise.all([captain, vice, mate].map(async (a) => (await a.get('/api/members/me')).body.id as number));
    const admin = await staff('admin');
    for (const id of ids) await admin.patch(`/api/staff/players/${id}`).send({ teamId: red!.id }).expect(200);
    await admin.patch(`/api/staff/teams/${red!.id}`).send({ captainUserId: ids[0] }).expect(200);
    await admin.patch(`/api/staff/players/${ids[1]}`).send({ viceCaptain: true }).expect(200);

    await captain.post('/api/members/captain/team/announcements').send({ body: '週六下午練習' }).expect(201);
    const posted = await vice.post('/api/members/captain/team/announcements').send({ body: '記得帶陀螺', pinned: true }).expect(201);
    expect(posted.body.announcements.map((a: { body: string }) => a.body)).toEqual(['記得帶陀螺', '週六下午練習']);
    await mate.post('/api/members/captain/team/announcements').send({ body: 'x' }).expect(403);
    await captain.post('/api/members/captain/team/announcements').send({ body: '  ' }).expect(400);

    const seen = await mate.get('/api/members/me/team').expect(200);
    expect(seen.body.announcements).toHaveLength(2);
    expect(seen.body.announcements[0]).toMatchObject({ body: '記得帶陀螺', pinned: true, authorName: '副手' });
    const notes = await db.select().from(notifications).where(eq(notifications.userId, ids[2]!));
    expect(notes.filter((n) => n.title === '「紅隊」新公告')).toHaveLength(2);

    const pinnedId = seen.body.announcements[0].id;
    const unpinned = await captain.patch(`/api/members/captain/team/announcements/${pinnedId}`).send({ pinned: false }).expect(200);
    expect(unpinned.body.announcements[0].body).toBe('記得帶陀螺');
    expect(unpinned.body.announcements[0].pinned).toBe(false);
    const removed = await captain.delete(`/api/members/captain/team/announcements/${pinnedId}`).expect(200);
    expect(removed.body.announcements.map((a: { body: string }) => a.body)).toEqual(['週六下午練習']);
  });

  it('公開戰隊頁：顯示招募狀態、本季名次與隊員貢獻前三名', async () => {
    const [red] = await db.insert(teams).values([{ name: '紅隊', description: '紅色旋風', recruitMessage: '歡迎新手' }]).returning();
    const [season] = await db
      .insert(seasons)
      .values({ name: '公會賽季', startsAt: new Date(Date.now() - 86400000), endsAt: new Date(Date.now() + 86400000) })
      .returning();
    const names = ['甲', '乙', '丙', '丁'];
    const ids: number[] = [];
    for (const n of names) {
      const agent = await member(n);
      ids.push((await joinTeam(agent, red!.id)).body.id);
    }
    await db.update(teams).set({ captainUserId: ids[3] }).where(eq(teams.id, red!.id));
    const cup = await openEvent(8, 4, { seasonId: season!.id, state: 'finished', name: '週末賽', finalizedAt: new Date() });
    await db.insert(entries).values([
      { eventId: cup, userId: ids[0]!, teamId: red!.id, status: 'confirmed', finalRank: 2, points: 2 },
      { eventId: cup, userId: ids[1]!, teamId: red!.id, status: 'confirmed', finalRank: 1, points: 3 },
      { eventId: cup, userId: ids[2]!, teamId: red!.id, status: 'confirmed', finalRank: 3, points: 1 },
    ]);

    const profile = await request(app).get(`/api/dojo/teams/${red!.id}`).expect(200);
    expect(profile.body).toMatchObject({ name: '紅隊', description: '紅色旋風', memberCount: 4, full: false, rank: 1, points: 6 });
    expect(profile.body.recruit).toEqual({ recruiting: true, message: '歡迎新手', memberLimit: null });
    expect(profile.body.season.name).toBe('公會賽季');
    expect(profile.body.members.map((m: { name: string; points: number; contributionRank: number | null }) => [m.name, m.points, m.contributionRank])).toEqual([
      ['乙', 3, 1],
      ['甲', 2, 2],
      ['丙', 1, 3],
      ['丁', 0, null],
    ]);
    expect(profile.body.members[3].captain).toBe(true);

    await db.update(teams).set({ active: false }).where(eq(teams.id, red!.id));
    await request(app).get(`/api/dojo/teams/${red!.id}`).expect(404);
  });

  it('找戰隊列表列出啟用中的戰隊，附招募狀態、人數、隊長與本季名次', async () => {
    const [red, blue, grey, gone] = await db
      .insert(teams)
      .values([
        { name: '紅隊', description: '紅色旋風', recruitMessage: '歡迎新手', venueId: 'taipei' },
        { name: '藍隊', memberLimit: 1 },
        { name: '灰隊', recruiting: false },
        { name: '解散隊', active: false },
      ])
      .returning();
    const [season] = await db
      .insert(seasons)
      .values({ name: '找戰隊賽季', startsAt: new Date(Date.now() - 86400000), endsAt: new Date(Date.now() + 86400000) })
      .returning();
    const a = await joinTeam(await member('甲'), red!.id);
    await joinTeam(await member('乙'), red!.id);
    await joinTeam(await member('丙'), blue!.id);
    await db.update(teams).set({ captainUserId: a.body.id }).where(eq(teams.id, red!.id));
    const admin = await staff('admin');
    await admin.post(`/api/staff/seasons/${season!.id}/points`).send({ userId: a.body.id, delta: 3, reason: '補登', applyToTeam: true }).expect(201);

    const list = await request(app).get('/api/dojo/team-directory').expect(200);
    const byName = new Map(list.body.map((t: { name: string }) => [t.name, t]));
    expect(byName.has('解散隊')).toBe(false);
    expect(byName.get('紅隊')).toMatchObject({
      id: red!.id,
      venueId: 'taipei',
      description: '紅色旋風',
      recruit: { recruiting: true, message: '歡迎新手', memberLimit: null },
      captainName: '甲',
      memberCount: 2,
      full: false,
      rank: 1,
      points: 3,
    });
    expect(byName.get('藍隊')).toMatchObject({ id: blue!.id, captainName: null, memberCount: 1, full: true, rank: null, points: 0 });
    expect(byName.get('灰隊')).toMatchObject({ id: grey!.id, memberCount: 0, recruit: { recruiting: false } });
    expect(gone!.active).toBe(false);
  });

  it('戰隊停用後，等待中的申請一併取消', async () => {
    const [red] = await db.insert(teams).values([{ name: '紅隊' }]).returning();
    const player = await member('阿明');
    await player.put('/api/members/me/team-request').send({ teamId: red!.id }).expect(200);
    const admin = await staff('admin');
    await admin.patch(`/api/staff/teams/${red!.id}`).send({ active: false }).expect(200);
    expect((await player.get('/api/members/me').expect(200)).body.teamRequest).toBeNull();
    await player.put('/api/members/me/team-request').send({ teamId: red!.id }).expect(400);
  });

  it('本賽季前三名戰隊可以套用戰隊頭像框，稱號維持不變', async () => {
    const [gold, silver, none] = await db.insert(teams).values([{ name: '金隊' }, { name: '銀隊' }, { name: '無分隊' }]).returning();
    const [season] = await db
      .insert(seasons)
      .values({ name: '頭像框賽季', startsAt: new Date(Date.now() - 86400000), endsAt: new Date(Date.now() + 86400000) })
      .returning();
    const leader = await member('金隊選手');
    const runner = await member('銀隊選手');
    const bench = await member('無分選手');
    const outsider = await member('路人');
    const lead = await joinTeam(leader, gold!.id);
    await joinTeam(runner, silver!.id);
    await joinTeam(bench, none!.id);
    expect(lead.body).toMatchObject({ teamFrame: false, teamFrameRank: null });

    const admin = await staff('admin');
    const adjust = (userId: number, delta: number) =>
      admin.post(`/api/staff/seasons/${season!.id}/points`).send({ userId, delta, reason: '補登', applyToTeam: true }).expect(201);
    await adjust(lead.body.id, 10);
    const runnerMe = await runner.get('/api/members/me').expect(200);
    await adjust(runnerMe.body.id, 4);

    const ready = await leader.get('/api/members/me').expect(200);
    expect(ready.body.teamFrameRank).toBe(1);
    expect((await runner.get('/api/members/me')).body.teamFrameRank).toBe(2);
    expect((await bench.get('/api/members/me')).body.teamFrameRank).toBeNull();

    await outsider.put('/api/members/me/frame').send({ teamFrame: true }).expect(400);
    await bench.put('/api/members/me/frame').send({ teamFrame: true }).expect(400);

    const titled = await leader.put('/api/members/me/title').send({ titleId: 'team-points-5' }).expect(200);
    const worn = await leader.put('/api/members/me/frame').send({ teamFrame: true }).expect(200);
    expect(worn.body).toMatchObject({
      teamFrame: true,
      teamFrameRank: 1,
      title: titled.body.title,
    });

    const profile = await request(app).get(`/api/dojo/players/${lead.body.id}`).expect(200);
    expect(profile.body.teamFrameRank).toBe(1);
    expect((await request(app).get(`/api/dojo/players/${runnerMe.body.id}`)).body.teamFrameRank).toBeNull();
    const ranking = await request(app).get(`/api/dojo/rankings?season=${season!.id}`).expect(200);
    expect(ranking.body.find((row: { userId: number }) => row.userId === lead.body.id).teamFrameRank).toBe(1);
    expect(ranking.body.find((row: { userId: number }) => row.userId === runnerMe.body.id).teamFrameRank).toBeNull();

    // 套用成就頭像框會換下戰隊框，稱號不動
    const own = await leader.put('/api/members/me/title-frame').send({ titleId: 'team-points-5' }).expect(200);
    expect(own.body).toMatchObject({ teamFrame: false, titleFrameId: 'team-points-5', title: titled.body.title });
    const again = await leader.put('/api/members/me/frame').send({ teamFrame: true }).expect(200);
    expect(again.body).toMatchObject({ teamFrame: true, titleFrameId: 'team-points-5' });

    const removed = await leader.put('/api/members/me/frame').send({ teamFrame: false }).expect(200);
    expect(removed.body).toMatchObject({ teamFrame: false, teamFrameRank: 1, title: titled.body.title });
    expect((await request(app).get(`/api/dojo/players/${lead.body.id}`)).body.teamFrameRank).toBeNull();
  });

  it('工作人員可以翻會員清單，裁判不行', async () => {
    await member('阿光');
    const fresh = request.agent(app);
    await fresh.post('/api/members/dev-login').send({ name: '還沒填' }).expect(200);
    const admin = await staff('admin');
    const list = await admin.get('/api/staff/members').expect(200);
    expect(list.body.total).toBe(2);
    expect(list.body.incomplete).toBe(1);
    expect(list.body.pageSize).toBe(40);
    expect(list.body.items.map((m: { displayName: string }) => m.displayName)).toEqual(['還沒填', '阿光']);
    expect(list.body.items[0]).toMatchObject({ provider: 'dev', profileComplete: false, pointBalance: 0, instagram: '' });

    const found = await admin.get('/api/staff/members').query({ q: '阿光' }).expect(200);
    expect(found.body.total).toBe(1);
    expect(found.body.items[0].memberNo).toMatch(/^FP\d{5}$/);

    const page2 = await admin.get('/api/staff/members').query({ page: 2 }).expect(200);
    expect(page2.body.total).toBe(2);
    expect(page2.body.items).toEqual([]);

    await staff('ref1').then((ref) => ref.get('/api/staff/members').expect(403));
  });

  it('隊員看得到自己戰隊的圖像與名單，只有隊長能換圖像', async () => {
    const [red] = await db.insert(teams).values([{ name: '紅隊' }]).returning();
    const captain = await member('隊長');
    const mate = await member('隊員');
    await captain.get('/api/members/me/team').expect(404);

    const joined = await joinTeam(captain, red!.id);
    await joinTeam(mate, red!.id);
    const admin = await staff('admin');
    await admin.patch(`/api/staff/teams/${red!.id}`).send({ captainUserId: joined.body.id }).expect(200);

    const roster = await mate.get('/api/members/me/team').expect(200);
    expect(roster.body).toMatchObject({ name: '紅隊', logoUrl: null });
    expect(roster.body.members.map((m: { name: string; captain: boolean }) => [m.name, m.captain])).toEqual([
      ['隊長', true],
      ['隊員', false],
    ]);
    expect(roster.body.members[0]).not.toHaveProperty('email');

    await mate
      .post('/api/members/captain/team/logo')
      .attach('logo', Buffer.from('not-an-image'), { filename: 'mark.png', contentType: 'image/png' })
      .expect(403);
    await mate.patch('/api/members/captain/team').send({ description: '不行' }).expect(403);
  });

  it('管理介面的戰隊人數會跟著加入與換隊更新', async () => {
    const [red, blue] = await db.insert(teams).values([{ name: '紅隊' }, { name: '藍隊' }]).returning();
    const admin = await staff('admin');
    const counts = async () => {
      const list = await admin.get('/api/staff/teams').expect(200);
      expect(list.headers['cache-control']).toBe('private, no-store');
      return Object.fromEntries((list.body as { name: string; members: number }[]).map((t) => [t.name, t.members]));
    };

    expect(await counts()).toMatchObject({ 紅隊: 0, 藍隊: 0 });

    const player = await member('新人');
    const joined = await joinTeam(player, red!.id);
    const mate = await member('隊友');
    await joinTeam(mate, red!.id);
    expect(await counts()).toMatchObject({ 紅隊: 2, 藍隊: 0 });

    await admin.patch(`/api/staff/teams/${red!.id}`).send({ captainUserId: joined.body.id }).expect(200);
    const listed = await admin.get('/api/staff/teams').expect(200);
    expect(listed.body.find((t: { id: number }) => t.id === red!.id)).toMatchObject({ members: 2, captainName: '新人' });

    await admin.patch(`/api/staff/players/${joined.body.id}`).send({ teamId: blue!.id }).expect(200);
    expect(await counts()).toMatchObject({ 紅隊: 1, 藍隊: 1 });
  });

  it('只有管理員能改戰隊名稱，工作人員仍可停用', async () => {
    const [red] = await db.insert(teams).values([{ name: '紅隊' }]).returning();
    await db.insert(staffAccounts).values({
      username: 'desk',
      displayName: '櫃台',
      role: 'staff',
      passwordHash: await hashPassword(PASSWORD),
      mustChangePassword: false,
    });
    const desk = await staff('desk');
    await desk.patch(`/api/staff/teams/${red!.id}`).send({ name: '新名' }).expect(403);
    await desk.patch(`/api/staff/teams/${red!.id}`).send({ active: false }).expect(200);

    const admin = await staff('admin');
    const renamed = await admin.patch(`/api/staff/teams/${red!.id}`).send({ name: '新名' }).expect(200);
    expect(renamed.body.name).toBe('新名');
  });

  it('隊長可寫戰隊介紹，排名展開時帶出這段文字', async () => {
    const [red] = await db.insert(teams).values([{ name: '紅隊' }]).returning();
    const captain = await member('隊長');
    const joined = await joinTeam(captain, red!.id);
    const admin = await staff('admin');
    await admin.patch(`/api/staff/teams/${red!.id}`).send({ captainUserId: joined.body.id }).expect(200);

    const saved = await captain.patch('/api/members/captain/team').send({ description: '  週末固定來店打。  ' }).expect(200);
    expect(saved.body.description).toBe('週末固定來店打。');
    expect(saved.body.name).toBe('紅隊');
    await captain.patch('/api/members/captain/team').send({ description: '長'.repeat(201) }).expect(400);

    const season = await admin
      .post('/api/staff/seasons')
      .send({
        name: '介紹賽季',
        startsAt: new Date(Date.now() - 86400000).toISOString(),
        endsAt: new Date(Date.now() + 86400000).toISOString(),
        announcement: '',
        qualifiers: { individual: 0, team: 0 },
        pointsRule: null,
      })
      .expect(201);
    await admin
      .post(`/api/staff/seasons/${season.body.id}/points`)
      .send({ userId: joined.body.id, delta: 3, reason: '測試給分', applyToTeam: true })
      .expect(201);
    const board = await request(app).get(`/api/dojo/teams?season=${season.body.id}`).expect(200);
    expect(board.body[0]).toMatchObject({ name: '紅隊', description: '週末固定來店打。', points: 3 });
  });
});

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

describe('活動圖', () => {
  it('工作人員可上傳與移除，選手頁看得到；已結束的賽事也能補圖', async () => {
    const eventId = await openEvent(8);
    const admin = await staff('admin');
    const ref = await staff('ref1');

    await ref
      .post(`/api/staff/events/${eventId}/photos`)
      .attach('photos', PNG, { filename: 'a.png', contentType: 'image/png' })
      .expect(403);

    const rejected = await admin
      .post(`/api/staff/events/${eventId}/photos`)
      .attach('photos', Buffer.from('GIF89a'), { filename: 'a.gif', contentType: 'image/gif' });
    expect(rejected.status).toBe(400);

    const uploaded = await admin
      .post(`/api/staff/events/${eventId}/photos`)
      .attach('photos', PNG, { filename: 'a.png', contentType: 'image/png' })
      .attach('photos', PNG, { filename: 'b.jpg', contentType: 'image/jpeg' })
      .expect(201);
    expect(uploaded.body.photos).toHaveLength(2);
    expect(uploaded.body.photos[0].url).toMatch(/^\/uploads\/event-.+\.png$/);

    const pub = await request(app).get(`/api/dojo/events/${eventId}`).expect(200);
    expect(pub.body.photos).toEqual(uploaded.body.photos);

    await db.update(events).set({ state: 'finished' }).where(eq(events.id, eventId));
    const after = await admin
      .post(`/api/staff/events/${eventId}/photos`)
      .attach('photos', PNG, { filename: 'c.webp', contentType: 'image/webp' })
      .expect(201);
    expect(after.body.photos).toHaveLength(3);

    const removed = await admin.delete(`/api/staff/events/${eventId}/photos/${uploaded.body.photos[0].id}`).expect(200);
    expect(removed.body.photos.map((p: { id: number }) => p.id)).toEqual(after.body.photos.slice(1).map((p: { id: number }) => p.id));
    await admin.delete(`/api/staff/events/${eventId}/photos/99999`).expect(404);
  });

  it('一場最多 12 張', async () => {
    const eventId = await openEvent(4);
    const admin = await staff('admin');
    let batch = admin.post(`/api/staff/events/${eventId}/photos`);
    for (let i = 0; i < 12; i++) batch = batch.attach('photos', PNG, { filename: `${i}.png`, contentType: 'image/png' });
    const full = await batch.expect(201);
    expect(full.body.photos).toHaveLength(12);

    const over = await admin
      .post(`/api/staff/events/${eventId}/photos`)
      .attach('photos', PNG, { filename: 'more.png', contentType: 'image/png' })
      .expect(400);
    expect(over.body.error).toContain('12');
    const detail = await admin.get(`/api/staff/events/${eventId}`).expect(200);
    expect(detail.body.photos).toHaveLength(12);
  });
});

describe('賽季活動圖', () => {
  const seasonBody = {
    name: '公告賽季',
    startsAt: new Date(Date.now() - 86400000).toISOString(),
    endsAt: new Date(Date.now() + 86400000).toISOString(),
    announcement: '舊的文字公告',
    qualifiers: { individual: 4, team: 2 },
    pointsRule: null,
  };

  it('管理員可上傳與移除，活動頁顯示圖片', async () => {
    const admin = await staff('admin');
    const created = await admin.post('/api/staff/seasons').send(seasonBody).expect(201);
    expect(created.body.posterUrl).toBeNull();

    await staff('ref1')
      .then((ref) => ref.post(`/api/staff/seasons/${created.body.id}/poster`).attach('poster', PNG, { filename: 'a.png', contentType: 'image/png' }))
      .then((res) => expect(res.status).toBe(403));

    const rejected = await admin
      .post(`/api/staff/seasons/${created.body.id}/poster`)
      .attach('poster', Buffer.from('GIF89a'), { filename: 'a.gif', contentType: 'image/gif' });
    expect(rejected.status).toBe(400);

    const uploaded = await admin
      .post(`/api/staff/seasons/${created.body.id}/poster`)
      .attach('poster', PNG, { filename: 'a.png', contentType: 'image/png' })
      .expect(200);
    expect(uploaded.body.posterUrl).toMatch(/^\/uploads\/poster-.+\.png$/);

    const pub = await request(app).get(`/api/dojo/activities?season=${created.body.id}`).expect(200);
    expect(pub.body.season.posterUrl).toBe(uploaded.body.posterUrl);

    const removed = await admin.delete(`/api/staff/seasons/${created.body.id}/poster`).expect(200);
    expect(removed.body.posterUrl).toBeNull();
    const after = await request(app).get(`/api/dojo/activities?season=${created.body.id}`).expect(200);
    expect(after.body.season.posterUrl).toBeNull();
  });
});

describe('頁首圖片', () => {
  it('賽事與排名的最上方可以上傳並移除', async () => {
    const eventId = await openEvent(8);
    const admin = await staff('admin');
    expect((await request(app).get(`/api/dojo/events/${eventId}`)).body.coverUrl).toBeNull();

    await staff('ref1').then((ref) =>
      ref.post(`/api/staff/events/${eventId}/cover`).attach('cover', PNG, { filename: 'a.png', contentType: 'image/png' }).expect(403),
    );
    const rejected = await admin
      .post(`/api/staff/events/${eventId}/cover`)
      .attach('cover', Buffer.from('GIF89a'), { filename: 'a.gif', contentType: 'image/gif' });
    expect(rejected.status).toBe(400);

    const uploaded = await admin
      .post(`/api/staff/events/${eventId}/cover`)
      .attach('cover', PNG, { filename: 'a.png', contentType: 'image/png' })
      .expect(200);
    expect(uploaded.body.coverUrl).toMatch(/^\/uploads\/cover-.+\.png$/);
    expect((await request(app).get(`/api/dojo/events/${eventId}`)).body.coverUrl).toBe(uploaded.body.coverUrl);

    // 同一張圖多場共用一個檔案，最後一場移除後才刪檔
    const otherId = await openEvent(8);
    const shared = await admin
      .post(`/api/staff/events/${otherId}/cover`)
      .attach('cover', PNG, { filename: 'b.png', contentType: 'image/png' })
      .expect(200);
    expect(shared.body.coverUrl).toBe(uploaded.body.coverUrl);
    await admin
      .post(`/api/staff/events/${otherId}/cover`)
      .attach('cover', PNG, { filename: 'b.png', contentType: 'image/png' })
      .expect(200);
    await admin.delete(`/api/staff/events/${otherId}/cover`).expect(200);
    await request(app).get(uploaded.body.coverUrl).expect(200);

    const removed = await admin.delete(`/api/staff/events/${eventId}/cover`).expect(200);
    expect(removed.body.coverUrl).toBeNull();
    expect((await request(app).get(uploaded.body.coverUrl)).status).not.toBe(200);

    const created = await admin
      .post('/api/staff/seasons')
      .send({
        name: '排名圖賽季',
        startsAt: new Date(Date.now() - 86400000).toISOString(),
        endsAt: new Date(Date.now() + 86400000).toISOString(),
        announcement: '',
        qualifiers: { individual: 0, team: 0 },
        pointsRule: null,
      })
      .expect(201);
    expect(created.body.rankingBanners).toEqual({});
    const id = created.body.id as number;
    await staff('ref1').then((ref) =>
      ref.post(`/api/staff/seasons/${id}/ranking/players:beyblade`).attach('ranking', PNG, { filename: 'a.png', contentType: 'image/png' }).expect(403),
    );

    const players = await admin
      .post(`/api/staff/seasons/${id}/ranking/players:beyblade`)
      .attach('ranking', PNG, { filename: 'a.png', contentType: 'image/png' })
      .expect(200);
    expect(players.body.rankingBanners['players:beyblade']).toMatch(/^\/uploads\/ranking-.+\.png$/);
    expect(players.body.posterUrl).toBeNull();
    const claw = await admin
      .post(`/api/staff/seasons/${id}/ranking/players:claw`)
      .attach('ranking', PNG, { filename: 'b.png', contentType: 'image/png' })
      .expect(200);
    expect(Object.keys(claw.body.rankingBanners).sort()).toEqual(['players:beyblade', 'players:claw']);
    expect(claw.body.rankingBanners['players:claw']).not.toBe(claw.body.rankingBanners['players:beyblade']);
    await admin
      .post(`/api/staff/seasons/${id}/ranking/teams:claw`)
      .attach('ranking', PNG, { filename: 'c.png', contentType: 'image/png' })
      .expect(404);
    const config = await request(app).get('/api/dojo/config').expect(200);
    expect(config.body.seasons.find((s: { id: number }) => s.id === id).rankingBanners).toEqual(claw.body.rankingBanners);

    const cleared = await admin.delete(`/api/staff/seasons/${id}/ranking/players:beyblade`).expect(200);
    expect(cleared.body.rankingBanners).toEqual({ 'players:claw': claw.body.rankingBanners['players:claw'] });
  });
});

describe('獎項', () => {
  it('以清單保存，賽事頁逐項顯示', async () => {
    const eventId = await openEvent(8);
    const admin = await staff('admin');
    const prizes = [{ name: '鮫鯊狂鱗' }, { name: '貼紙' }];
    const saved = await admin.patch(`/api/staff/events/${eventId}`).send({ prizes }).expect(200);
    expect(saved.body.prizes).toEqual(prizes);
    const pub = await request(app).get(`/api/dojo/events/${eventId}`).expect(200);
    expect(pub.body.prizes).toEqual(prizes);

    const missing = await admin.patch(`/api/staff/events/${eventId}`).send({ prizes: [{ name: '' }] });
    expect(missing.status).toBe(400);

    const cleared = await admin.patch(`/api/staff/events/${eventId}`).send({ prizes: [] }).expect(200);
    expect(cleared.body.prizes).toEqual([]);
  });
});

describe('公告', () => {
  it('關閉或空白時前台不出現；開啟後進站拿得到，換圖會更新版本', async () => {
    const admin = await staff('admin');
    const hidden = await request(app).get('/api/dojo/config').expect(200);
    expect(hidden.body.notice).toBeNull();

    await staff('ref1').then((ref) => ref.patch('/api/staff/notice').send({ active: true, title: '週六加開', body: '晚場 7 點' }).expect(403));

    const empty = await admin.patch('/api/staff/notice').send({ active: true, title: '  ', body: '' }).expect(200);
    expect(empty.body.active).toBe(true);
    expect((await request(app).get('/api/dojo/config')).body.notice).toBeNull();

    const saved = await admin.patch('/api/staff/notice').send({ active: true, title: '週六加開', body: '晚場 7 點' }).expect(200);
    expect(saved.body).toMatchObject({ active: true, title: '週六加開', body: '晚場 7 點', imageUrl: null });
    const shown = await request(app).get('/api/dojo/config').expect(200);
    expect(shown.body.notice).toMatchObject({ title: '週六加開', body: '晚場 7 點', imageUrl: null, updatedAt: saved.body.updatedAt });

    const uploaded = await admin.post('/api/staff/notice/image').attach('notice', PNG, { filename: 'a.png', contentType: 'image/png' }).expect(200);
    expect(uploaded.body.imageUrl).toMatch(/^\/uploads\/notice-.+\.png$/);
    expect(uploaded.body.updatedAt).not.toBe(saved.body.updatedAt);
    expect((await request(app).get('/api/dojo/config')).body.notice.imageUrl).toBe(uploaded.body.imageUrl);

    const cleared = await admin.delete('/api/staff/notice/image').expect(200);
    expect(cleared.body.imageUrl).toBeNull();

    await admin.patch('/api/staff/notice').send({ active: false, title: '週六加開', body: '晚場 7 點' }).expect(200);
    expect((await request(app).get('/api/dojo/config')).body.notice).toBeNull();
  });
});


describe('各場賽事積分規則', () => {
  it('建立、修改、重新讀取各自規則，換賽季不影響規則，拒絕無效規則', async () => {
    const admin = await staff('admin');
    const season = await admin.post('/api/staff/seasons').send({
      name: '新賽季', startsAt: '2026-01-01T00:00:00Z', endsAt: '2026-12-31T00:00:00Z',
      qualifiers: { individual: 6, team: 4 },
    }).expect(201);
    expect(season.body).not.toHaveProperty('pointsRule');
    const rule = { bands: [{ maxParticipants: null, table: [12, 6, 2] }] };
    const created = await admin.post('/api/staff/events').send({
      name: '獨立積分賽', venueId: 'taipei', seasonId: season.body.id,
      startsAt: '2026-11-20T00:00:00Z', capacity: 16, entryFee: 0,
      format: 'single_elimination',
      formatOptions: { seeding: 'random', thirdPlaceMatch: true, swissRounds: 4, pointsToWin: 4, placings: null, playoffSize: null, maxEntries: 1 },
      pointsRule: rule,
    }).expect(201);
    expect(created.body.pointsRule).toEqual(rule);
    const otherId = await openEvent(16, 4, { seasonId: season.body.id });
    await admin.patch(`/api/staff/events/${created.body.id}`).send({ seasonId: null }).expect(200);
    expect((await admin.get(`/api/staff/events/${created.body.id}`).expect(200)).body.pointsRule).toEqual(rule);
    expect((await admin.get(`/api/staff/events/${otherId}`).expect(200)).body.pointsRule.bands[0].table).toEqual([3, 1]);
    for (const bands of [[], [{ maxParticipants: null, table: [-1] }], [{ maxParticipants: 20, table: [3] }, { maxParticipants: 20, table: [5] }]]) {
      await admin.patch(`/api/staff/events/${created.body.id}`).send({ pointsRule: { bands } }).expect(400);
    }
  });
});

describe('遊戲種類', () => {
  const formatOptions = { seeding: 'random', thirdPlaceMatch: true, swissRounds: 4, pointsToWin: 4, placings: null, playoffSize: null, maxEntries: 1 };
  const base = { name: '金幣賽', venueId: 'taipei', seasonId: null, startsAt: '2026-11-20T00:00:00Z', capacity: 8, entryFee: 0, formatOptions };

  it('依遊戲限制賽制與分組設定', async () => {
    const admin = await staff('admin');
    const bad = await admin.post('/api/staff/events').send({ ...base, game: 'coin', format: 'swiss' });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toBe('逆轉金幣不能使用瑞士制賽制');

    const legacy = await admin.post('/api/staff/events').send({ ...base, format: 'swiss' }).expect(201);
    expect(legacy.body.game).toBe('beyblade');

    const created = await admin.post('/api/staff/events').send({ ...base, game: 'coin', format: 'single_elimination' }).expect(201);
    expect(created.body.game).toBe('coin');
    await admin.patch(`/api/staff/events/${created.body.id}`).send({ game: 'beyblade', format: 'round_robin' }).expect(200);
    await admin.patch(`/api/staff/events/${created.body.id}`).send({ game: 'coin' }).expect(400);
    await admin.patch(`/api/staff/events/${created.body.id}`).send({ game: 'coin', format: 'single_elimination' }).expect(200);

    await db.update(events).set({ state: 'registration' }).where(eq(events.id, created.body.id));
    const list = await request(app).get('/api/dojo/events').expect(200);
    expect(list.body.find((e: { id: number }) => e.id === created.body.id).game).toBe('coin');

    const players = await Promise.all(['甲', '乙'].map((n) => member(n)));
    for (const p of players) await p.post(`/api/members/events/${created.body.id}/entries`).expect(201);
    await db.update(entries).set({ checkedInAt: new Date() }).where(eq(entries.eventId, created.body.id));
    await db.update(events).set({ state: 'check_in' }).where(eq(events.id, created.body.id));
    await admin.patch(`/api/staff/events/${created.body.id}`).send({ game: 'mini4wd' }).expect(400);
    const noHeatOptions = await admin.patch(`/api/staff/events/${created.body.id}`).send({ game: 'mini4wd', format: 'heats' });
    expect(noHeatOptions.body.error).toBe('請設定每組人數與晉級人數');
    const tooMany = await admin
      .patch(`/api/staff/events/${created.body.id}`)
      .send({ game: 'mini4wd', format: 'heats', formatOptions: { ...formatOptions, heatSize: 3, heatAdvance: 3 } });
    expect(tooMany.body.error).toBe('每組晉級人數要少於每組人數');
  });

  it('各遊戲排行榜與手動調整分開計算', async () => {
    const admin = await staff('admin');
    const season = await admin.post('/api/staff/seasons').send({
      name: '多遊戲賽季', startsAt: '2026-01-01T00:00:00Z', endsAt: '2026-12-31T00:00:00Z',
      qualifiers: { individual: 6, team: 4 },
    }).expect(201);
    const seasonId = season.body.id as number;
    const player = await member('阿光');
    const me = await player.get('/api/members/me').expect(200);
    const userId = me.body.id as number;

    const finished = { seasonId, state: 'finished' as const, finalizedAt: new Date() };
    const beyId = await openEvent(8, 4, { ...finished, name: '陀螺賽' });
    const coinId = await openEvent(8, 4, { ...finished, name: '金幣賽', game: 'coin' });
    await db.insert(entries).values([
      { eventId: beyId, userId, status: 'confirmed', finalRank: 1, points: 10 },
      { eventId: coinId, userId, status: 'confirmed', finalRank: 2, points: 4 },
    ]);

    await admin.post(`/api/staff/seasons/${seasonId}/points`).send({ userId, delta: 2, reason: '金幣補分', applyToTeam: false, game: 'coin' }).expect(201);
    const wrongGame = await admin.post(`/api/staff/seasons/${seasonId}/points`).send({ userId, delta: -10, reason: '扣回', applyToTeam: false, eventId: beyId, game: 'coin' });
    expect(wrongGame.status).toBe(400);

    const bey = await request(app).get(`/api/dojo/rankings?season=${seasonId}`).expect(200);
    expect(bey.body).toHaveLength(1);
    expect(bey.body[0]).toMatchObject({ points: 10, champions: 1 });
    const coin = await request(app).get(`/api/dojo/rankings?season=${seasonId}&game=coin`).expect(200);
    expect(coin.body[0]).toMatchObject({ points: 6, champions: 0, runnersUp: 1 });
    const mini = await request(app).get(`/api/dojo/rankings?season=${seasonId}&game=mini4wd`).expect(200);
    expect(mini.body).toEqual([]);

    const coinLedger = await admin.get(`/api/staff/seasons/${seasonId}/points/${userId}?game=coin`).expect(200);
    expect(coinLedger.body).toMatchObject({ game: 'coin', eventPoints: 4, adjusted: 2, total: 6 });
    const beyLedger = await admin.get(`/api/staff/seasons/${seasonId}/points/${userId}`).expect(200);
    expect(beyLedger.body).toMatchObject({ game: 'beyblade', eventPoints: 10, adjusted: 0, total: 10 });
    const logs = await admin.get(`/api/staff/seasons/${seasonId}/audit-logs`).expect(200);
    expect(logs.body.items[0].summary).toContain('逆轉金幣｜阿光');
  });
});

describe('逆轉金幣', () => {
  it('只記勝負：直接判定勝方、晉級、修正與結算，不能逐球判分', async () => {
    const eventId = await openEvent(4, 4, { game: 'coin' });
    const players = await Promise.all(['A', 'B', 'C', 'D'].map((n) => member(n)));
    for (const p of players) await p.post(`/api/members/events/${eventId}/entries`).expect(201);
    const admin = await staff('admin');
    for (const p of players) {
      const me = await p.get('/api/members/me').expect(200);
      await admin.post(`/api/staff/events/${eventId}/check-in`).send({ code: checkInCode(me.body.id) }).expect(200);
    }
    await admin.post(`/api/staff/events/${eventId}/start`).expect(200);
    const board = (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body;
    expect(board.game).toBe('coin');
    const [m1, m2] = board.matches.filter((m: { round: number; bracket: string }) => m.bracket === 'main' && m.round === 1);
    const ref = await staff('ref1');

    await ref.post(`/api/staff/matches/${m1.id}/winner`).send({ entryId: m1.player2.entryId }).expect(409);
    const taken = await ref.post(`/api/staff/matches/${m1.id}/take`).expect(200);
    expect(taken.body.game).toBe('coin');
    const scored = await ref.post(`/api/staff/matches/${m1.id}/scores`).send({ entryId: m1.player1.entryId, finish: 'spin' });
    expect(scored.status).toBe(400);
    expect(scored.body.error).toBe('這場只記勝負，請直接判定勝方');
    await ref.post(`/api/staff/matches/${m1.id}/complete`).expect(400);
    await ref.post(`/api/staff/matches/${m1.id}/winner`).send({ entryId: m2.player1.entryId }).expect(400);
    const won = await ref.post(`/api/staff/matches/${m1.id}/winner`).send({ entryId: m1.player2.entryId }).expect(200);
    expect(won.body).toMatchObject({ status: 'done', winnerEntryId: m1.player2.entryId, score1: 0, score2: 1 });

    // 修正勝負：回到判分中、比分歸零，改判另一方
    const reopened = await ref.post(`/api/staff/matches/${m1.id}/reopen`).expect(200);
    expect(reopened.body).toMatchObject({ status: 'live', winnerEntryId: null, score1: 0, score2: 0 });
    await ref.post(`/api/staff/matches/${m1.id}/winner`).send({ entryId: m1.player1.entryId }).expect(200);

    await ref.post(`/api/staff/matches/${m2.id}/take`).expect(200);
    await ref.post(`/api/staff/matches/${m2.id}/winner`).send({ entryId: m2.player2.entryId }).expect(200);

    const after = (await ref.get(`/api/staff/events/${eventId}/board`).expect(200)).body;
    const final = after.matches.find((m: { round: number; bracket: string }) => m.bracket === 'main' && m.round === 2);
    const third = after.matches.find((m: { bracket: string }) => m.bracket !== 'main');
    expect([final.player1.entryId, final.player2.entryId]).toEqual([m1.player1.entryId, m2.player2.entryId]);
    for (const m of [final, third]) {
      await ref.post(`/api/staff/matches/${m.id}/take`).expect(200);
      await ref.post(`/api/staff/matches/${m.id}/winner`).send({ entryId: m.player1.entryId }).expect(200);
    }
    await ref.post(`/api/staff/events/${eventId}/finish`).expect(200);
    const detail = await request(app).get(`/api/dojo/events/${eventId}`).expect(200);
    expect(detail.body.roster.find((r: { finalRank: number }) => r.finalRank === 1).entryId).toBe(m1.player1.entryId);
  });

  it('戰鬥陀螺的場次不能直接判定勝方', async () => {
    const eventId = await openEvent(2);
    const players = await Promise.all(['A', 'B'].map((n) => member(n)));
    for (const p of players) await p.post(`/api/members/events/${eventId}/entries`).expect(201);
    const admin = await staff('admin');
    for (const p of players) {
      const me = await p.get('/api/members/me').expect(200);
      await admin.post(`/api/staff/events/${eventId}/check-in`).send({ code: checkInCode(me.body.id) }).expect(200);
    }
    await admin.post(`/api/staff/events/${eventId}/start`).expect(200);
    const [m] = (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body.matches;
    await admin.post(`/api/staff/matches/${m.id}/take`).expect(200);
    const res = await admin.post(`/api/staff/matches/${m.id}/winner`).send({ entryId: m.player1.entryId });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('這場需要逐球判分');
  });
});

describe('四驅車分組晉級', () => {
  it('依樹狀圖晉級：送出名次後填入下一組，可修正，決賽與止步輪次決定名次', async () => {
    const eventId = await openEvent(8, 4, { game: 'mini4wd', format: 'heats' }, { heatSize: 3, heatAdvance: 1 });
    const names = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
    const players = await Promise.all(names.map((n) => member(n)));
    for (const p of players) await p.post(`/api/members/events/${eventId}/entries`).expect(201);
    const admin = await staff('admin');
    for (const p of players) {
      const me = await p.get('/api/members/me').expect(200);
      await admin.post(`/api/staff/events/${eventId}/check-in`).send({ code: checkInCode(me.body.id) }).expect(200);
    }
    await admin.post(`/api/staff/events/${eventId}/start`).expect(200);
    expect((await admin.get(`/api/staff/events/${eventId}`).expect(200)).body.participantCount).toBe(7);

    type Lane = { player: { entryId: number } | null; source: string | null; place: number | null; advanced: boolean };
    type Heat = { id: number; round: number; slot: number; final: boolean; status: string; lanes: Lane[] };
    const heatsOf = async () => (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body.heats as Heat[];
    const board = await heatsOf();
    expect(board.map((h) => [h.round, h.lanes.length, h.final, h.status])).toEqual([
      [1, 3, false, 'ready'],
      [1, 2, false, 'ready'],
      [1, 2, false, 'ready'],
      [2, 3, true, 'pending'],
    ]);
    expect(board[3]!.lanes.map((l) => l.source)).toEqual(['第 1 輪 第 1 組 第 1 名', '第 1 輪 第 2 組 第 1 名', '第 1 輪 第 3 組 第 1 名']);

    const ref = await staff('ref1');
    const ids = (h: Heat) => h.lanes.map((l) => l.player!.entryId);
    const [h0, h1, h2] = board;
    await ref.post(`/api/staff/heats/${h0!.id}/result`).send({ order: ids(h0!) }).expect(409);
    await ref.post(`/api/staff/heats/${h0!.id}/take`).expect(200);
    await ref.post(`/api/staff/heats/${h0!.id}/result`).send({ order: ids(h0!).slice(1) }).expect(400);
    const order0 = [...ids(h0!)].reverse();
    const done0 = await ref.post(`/api/staff/heats/${h0!.id}/result`).send({ order: order0 }).expect(200);
    expect(done0.body.status).toBe('done');
    expect(done0.body.lanes.filter((l: Lane) => l.advanced).map((l: Lane) => l.player!.entryId)).toEqual([order0[0]]);
    expect((await heatsOf())[3]!.lanes[0]!.player!.entryId).toBe(order0[0]);

    // 修正名次：決賽組的位置先清空，改判後再填入
    const reopened = await ref.post(`/api/staff/heats/${h0!.id}/reopen`).expect(200);
    expect(reopened.body.status).toBe('live');
    expect((await heatsOf())[3]!.lanes[0]!.player).toBeNull();
    const fixed0 = ids(h0!);
    await ref.post(`/api/staff/heats/${h0!.id}/result`).send({ order: fixed0 }).expect(200);

    for (const h of [h1!, h2!]) {
      await ref.post(`/api/staff/heats/${h.id}/take`).expect(200);
      await ref.post(`/api/staff/heats/${h.id}/result`).send({ order: ids(h) }).expect(200);
    }
    const final = (await heatsOf())[3]!;
    expect(final.status).toBe('ready');
    expect(ids(final)).toEqual([fixed0[0], ids(h1!)[0], ids(h2!)[0]]);
    expect((await ref.get(`/api/staff/events/${eventId}/board`).expect(200)).body.canFinish).toBe(false);

    await ref.post(`/api/staff/heats/${final.id}/take`).expect(200);
    const ref2 = await staff('ref2');
    await ref2.post(`/api/staff/heats/${h1!.id}/reopen`).expect(403);
    const finalOrder = [ids(h2!)[0]!, fixed0[0]!, ids(h1!)[0]!];
    await ref.post(`/api/staff/heats/${final.id}/result`).send({ order: finalOrder }).expect(200);
    expect((await ref.get(`/api/staff/events/${eventId}/board`).expect(200)).body.canFinish).toBe(true);
    await ref.post(`/api/staff/events/${eventId}/finish`).expect(200);

    const detail = await admin.get(`/api/staff/events/${eventId}`).expect(200);
    const rankOf = (entryId: number) => detail.body.entries.find((e: { id: number }) => e.id === entryId).finalRank;
    expect(finalOrder.map(rankOf)).toEqual([1, 2, 3]);
    expect([fixed0[1], ids(h1!)[1], ids(h2!)[1]].map((id) => rankOf(id!))).toEqual([4, 4, 4]);
    expect(rankOf(fixed0[2]!)).toBe(7);
  });

  it('還沒有組開始記錄時可以撤回賽程', async () => {
    const eventId = await openEvent(8, 4, { game: 'mini4wd', format: 'heats' }, { heatSize: 4, heatAdvance: 2 });
    const players = await Promise.all(['A', 'B', 'C'].map((n) => member(n)));
    for (const p of players) await p.post(`/api/members/events/${eventId}/entries`).expect(201);
    const admin = await staff('admin');
    for (const p of players) {
      const me = await p.get('/api/members/me').expect(200);
      await admin.post(`/api/staff/events/${eventId}/check-in`).send({ code: checkInCode(me.body.id) }).expect(200);
    }
    await admin.post(`/api/staff/events/${eventId}/start`).expect(200);
    const [only] = (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body.heats;
    expect(only).toMatchObject({ final: true, status: 'ready' });
    expect(only.lanes).toHaveLength(3);
    await admin.post(`/api/staff/events/${eventId}/reopen-check-in`).expect(200);
    expect((await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body.heats).toEqual([]);
  });
});

describe('指定冠亞戰對手', () => {
  it('只有站長帳號 admin 能指定（其他管理員不行）；開賽時兩人排在不同半區，開賽後不能再改', async () => {
    const eventId = await openEvent(8, 3);
    const admin = await staff('admin');
    const ref = await staff('ref1');
    await db.insert(staffAccounts).values({ username: 'manager', displayName: '管理員', role: 'admin', passwordHash: await hashPassword(PASSWORD), mustChangePassword: false });
    const manager = await staff('manager');
    const ids = new Map<string, number>();
    for (const name of ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']) {
      const agent = await member(name);
      await agent.post(`/api/members/events/${eventId}/entries`).expect(201);
      ids.set(name, (await agent.get('/api/members/me').expect(200)).body.id as number);
    }
    const outsider = await member('X');
    const outsiderId = (await outsider.get('/api/members/me').expect(200)).body.id as number;
    // 依報名順序排種子時，A（1 號）和 D（4 號）本來同在上半區
    const pair = [ids.get('A')!, ids.get('D')!];

    await ref.get(`/api/staff/events/${eventId}/final-pair`).expect(403);
    await ref.put(`/api/staff/events/${eventId}/final-pair`).send({ userIds: pair }).expect(403);
    await manager.get(`/api/staff/events/${eventId}/final-pair`).expect(403);
    await manager.put(`/api/staff/events/${eventId}/final-pair`).send({ userIds: pair }).expect(403);
    await admin.put(`/api/staff/events/${eventId}/final-pair`).send({ userIds: [pair[0], outsiderId] }).expect(400);
    await admin.put(`/api/staff/events/${eventId}/final-pair`).send({ userIds: [pair[0], pair[0]] }).expect(400);
    const saved = await admin.put(`/api/staff/events/${eventId}/final-pair`).send({ userIds: pair }).expect(200);
    expect(saved.body).toEqual({ userIds: pair, supported: true, editable: true });
    const [audit] = await db.select().from(auditLogs).where(eq(auditLogs.action, 'event.final-pair'));
    expect(audit).toBeDefined();

    // 一般賽事資料不會透露這個設定
    const detail = await admin.get(`/api/staff/events/${eventId}`).expect(200);
    expect(JSON.stringify(detail.body)).not.toContain('finalPair');

    for (const entry of detail.body.entries as { id: number }[]) await admin.post(`/api/staff/entries/${entry.id}/check-in`).expect(200);
    await admin.post(`/api/staff/events/${eventId}/start`).expect(200);

    const board = (await admin.get(`/api/staff/events/${eventId}/board`).expect(200)).body;
    const halfOf = (name: string) => (board.matches as MatchView[]).find((m) => m.round === 1 && (m.player1?.name === name || m.player2?.name === name))!.slot < 2;
    expect(halfOf('A')).not.toBe(halfOf('D'));

    const after = await admin.get(`/api/staff/events/${eventId}/final-pair`).expect(200);
    expect(after.body).toEqual({ userIds: pair, supported: true, editable: false });
    await admin.put(`/api/staff/events/${eventId}/final-pair`).send({ userIds: null }).expect(400);
  });
});
