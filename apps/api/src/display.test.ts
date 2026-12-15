import type { AddressInfo } from 'node:net';
import http from 'node:http';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { DisplaySnapshot } from '@funplanet/shared';
import { createApp } from './app.js';
import { hashPassword } from './auth/crypto.js';
import { db, pool } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { auditLogs, displayScreens, entries, hallOfFameEntries, hallOfFamePeople, hallOfFamePlacings, events, featureFlags, matches, scores, seasons, staffAccounts, teams, userTitles, users, venues } from './db/schema.js';

const app = createApp();
const PASSWORD = 'test-password-123';
const HOUR = 60 * 60 * 1000;

beforeAll(async () => {
  await runMigrations(db);
});

afterAll(async () => {
  await db.delete(featureFlags);
  await pool.end();
});

beforeEach(async () => {
  await db.execute(
    sql`truncate display_screens, hall_of_fame_entries, scores, matches, entries, events, seasons, audit_logs, notifications, sessions, oauth_accounts, users, staff_accounts, venues restart identity cascade`,
  );
  await db.delete(featureFlags);
  await db.insert(featureFlags).values({ id: 1, display: true });
  await db.insert(venues).values({ id: 'taipei', name: '台北店' });
  const passwordHash = await hashPassword(PASSWORD);
  await db.insert(staffAccounts).values([
    { username: 'admin', displayName: '站長', role: 'admin', passwordHash, mustChangePassword: false },
    { username: 'clerk', displayName: '店員', role: 'staff', passwordHash, mustChangePassword: false },
    { username: 'boss', displayName: '店長', role: 'admin', passwordHash, mustChangePassword: false },
    { username: 'ref', displayName: '裁判', role: 'referee', canCheckIn: true, passwordHash, mustChangePassword: false },
  ]);
});

describe('後台：即時推播', () => {
  it('沒登入連不上', async () => {
    await request(app).get('/api/staff/stream').expect(401);
  });

  it('工作人員連上後收到 hello，別人報到就收到 changed', async () => {
    const event = await insertEvent();
    const user = await insertUser('阿光');
    const [entry] = await db.insert(entries).values({ eventId: event.id, userId: user.id, status: 'confirmed' }).returning();
    const signIn = await request(app).post('/api/staff/auth/login').send({ username: 'clerk', password: PASSWORD }).expect(200);
    const cookie = (signIn.headers['set-cookie'] as unknown as string[]).map((c) => c.split(';')[0]).join('; ');

    const server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    let body = '';
    const req = http.get(`http://127.0.0.1:${port}/api/staff/stream`, { headers: { cookie } });
    try {
      const res = await new Promise<http.IncomingMessage>((resolve) => req.on('response', resolve));
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toContain('text/event-stream');
      res.on('data', (chunk: Buffer) => {
        body += chunk.toString();
      });
      await expect.poll(() => body, { timeout: 5000 }).toContain('event: hello');
      const ref = await login('ref');
      await ref.post(`/api/staff/entries/${entry!.id}/check-in`).expect(200);
      await expect.poll(() => body, { timeout: 5000 }).toContain('event: changed');
    } finally {
      req.destroy();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

async function login(username: string) {
  const agent = request.agent(app);
  await agent.post('/api/staff/auth/login').send({ username, password: PASSWORD }).expect(200);
  return agent;
}

async function createScreen(name = '櫃台電視') {
  const clerk = await login('clerk');
  const res = await clerk.post('/api/staff/displays').send({ name }).expect(201);
  const token = (res.body.url as string).split('/display/')[1]!;
  return { clerk, id: res.body.id as number, token };
}

async function insertEvent(values: Partial<typeof events.$inferInsert> = {}) {
  const [event] = await db
    .insert(events)
    .values({
      name: '測試賽',
      venueId: 'taipei',
      startsAt: new Date(),
      capacity: 8,
      state: 'check_in',
      formatOptions: { seeding: 'registration', thirdPlaceMatch: false, swissRounds: 3, pointsToWin: 4, placings: null, playoffSize: null, maxEntries: 1 },
      ...values,
    })
    .returning();
  return event!;
}

let memberNo = 0;
async function insertUser(displayName: string) {
  memberNo += 1;
  const [user] = await db.insert(users).values({ displayName, memberNo: `T${memberNo}`, profileCompletedAt: new Date() }).returning();
  return user!;
}

async function snapshot(token: string) {
  return (await request(app).get(`/api/display/${token}`).expect(200)).body as DisplaySnapshot;
}

describe('店內投屏：後台管理', () => {
  it('工作人員可以新增、改名、指定賽事、重新產生網址與刪除，並寫入稽核', async () => {
    const ref = await login('ref');
    await ref.get('/api/staff/displays').expect(403);
    await request(app).post('/api/staff/displays').send({ name: 'x' }).expect(401);

    const { clerk, id, token } = await createScreen();
    await clerk.post('/api/staff/displays').send({ name: ' ' }).expect(400);
    const event = await insertEvent();
    // 已結束、已取消的賽事不列進可選的賽事
    await insertEvent({ name: '已結束', state: 'finished' });
    await insertEvent({ name: '已取消', state: 'cancelled' });
    const list = await clerk.get('/api/staff/displays').expect(200);
    expect(list.body.screens).toHaveLength(1);
    expect(list.body.screens[0]).not.toHaveProperty('url');
    expect(list.body.screens[0]).not.toHaveProperty('tokenHash');
    expect(list.body.events.map((e: { id: number }) => e.id)).toEqual([event.id]);

    const pinned = await clerk.patch(`/api/staff/displays/${id}`).send({ name: '大螢幕', pinnedEventId: event.id }).expect(200);
    expect(pinned.body).toMatchObject({ name: '大螢幕', pinnedEventId: event.id, pinnedEventName: '測試賽' });
    await clerk.patch(`/api/staff/displays/${id}`).send({ pinnedEventId: 9999 }).expect(404);

    await snapshot(token);
    const rotated = await clerk.post(`/api/staff/displays/${id}/rotate`).expect(200);
    const fresh = (rotated.body.url as string).split('/display/')[1]!;
    expect(fresh).not.toBe(token);
    await request(app).get(`/api/display/${token}`).expect(404);
    await snapshot(fresh);

    await clerk.delete(`/api/staff/displays/${id}`).expect(204);
    await request(app).get(`/api/display/${fresh}`).expect(404);

    const logs = await db.select().from(auditLogs).orderBy(auditLogs.id);
    expect(logs.map((l) => l.action)).toEqual(['event.display.create', 'event.display.update', 'event.display.rotate', 'event.display.delete']);
  });

  it('功能關閉時後台與投屏網址都不存在', async () => {
    const { clerk, token } = await createScreen();
    await db.update(featureFlags).set({ display: false });
    await clerk.get('/api/staff/displays').expect(404);
    await request(app).get(`/api/display/${token}`).expect(404);
    await request(app).get(`/api/display/${token}/stream`).expect(404);
    await request(app).get('/api/display/not-a-token').expect(404);
  });

  it('功能關閉時只有登入站長的瀏覽器能預覽投屏網址，不算電視連線', async () => {
    const { clerk, id, token } = await createScreen();
    expect((await request(app).get(`/api/display/${token}`).expect(200)).body.preview).toBe(false);
    await db.update(featureFlags).set({ display: false });
    await db.update(displayScreens).set({ lastSeenAt: null }).where(eq(displayScreens.id, id));

    // 電視（沒登入）與其他帳號照開關
    await request(app).get(`/api/display/${token}`).expect(404);
    await clerk.get(`/api/display/${token}`).expect(404);
    await clerk.get(`/api/display/${token}/stream`).expect(404);
    const otherAdmin = await login('boss');
    await otherAdmin.get(`/api/display/${token}`).expect(404);

    // 站長預覽：看得到畫面並標示 preview，但不更新「最後連線」
    const owner = await login('admin');
    const shown = (await owner.get(`/api/display/${token}`).expect(200)).body as DisplaySnapshot;
    expect(shown.preview).toBe(true);
    expect(shown.screenName).toBe('櫃台電視');
    const [row] = await db.select({ lastSeenAt: displayScreens.lastSeenAt }).from(displayScreens).where(eq(displayScreens.id, id));
    expect(row!.lastSeenAt).toBeNull();
    // 網址重新產生後，站長也打不開舊網址
    await owner.get('/api/display/not-a-token').expect(404);
  });
});

describe('店內投屏：名人堂輪播', () => {
  it('帶出最近 30 天內入選、已公開的名人堂，新的在前、最多 3 筆，選手套用裝飾', async () => {
    const { token } = await createScreen();
    const day = (offset: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date(Date.now() + offset * 24 * HOUR));
    const star = await insertUser('阿光');
    await db.insert(userTitles).values({ userId: star.id, titleId: 'events-1', unlockedAt: new Date() });
    await db.update(users).set({ equippedTitleId: 'events-1' }).where(eq(users.id, star.id));
    const add = async (title: string, achievedOn: string, published = true) => {
      const [entry] = await db.insert(hallOfFameEntries).values({ category: 'individual', kind: 'major_event', title, achievedOn, published }).returning();
      const [placing] = await db.insert(hallOfFamePlacings).values({ entryId: entry!.id, placement: 1, position: 0 }).returning();
      await db.insert(hallOfFamePeople).values({ placingId: placing!.id, position: 0, userId: star.id, name: '阿光' });
      await db.insert(hallOfFamePeople).values({ placingId: placing!.id, position: 1, userId: null, name: '外賓' });
    };
    await add('一週前', day(-7));
    await add('昨天', day(-1));
    await add('三天前', day(-3));
    await add('兩週前', day(-14));
    await add('未公開', day(0), false);
    await add('兩個月前', day(-60));

    const snap = await snapshot(token);
    expect(snap.hallOfFame.map((h) => h.title)).toEqual(['昨天', '三天前', '一週前']);
    const people = snap.hallOfFame[0]!.placings[0]!.people;
    expect(people[0]).toMatchObject({ name: '阿光', title: { id: 'events-1' } });
    expect(people[1]).toMatchObject({ name: '外賓', userId: null, title: null, rankingBar: null });
  });
});

describe('店內投屏：顯示內容', () => {
  it('自動挑賽事：有進行中的只顯示進行中的，否則今天報到中的；都沒有時顯示今天最後結束的那場；後台指定時只顯示那場', async () => {
    const { clerk, id, token } = await createScreen();
    const next = await insertEvent({ name: '下週賽', state: 'registration', startsAt: new Date(Date.now() + 7 * 24 * HOUR) });
    let snap = await snapshot(token);
    expect(snap.venueName).toBe('台北店');
    expect(snap.events).toEqual([]);
    expect(snap.next?.id).toBe(next.id);

    const done = await insertEvent({ name: '早場', state: 'finished', startsAt: new Date() });
    snap = await snapshot(token);
    expect(snap.events.map((e) => [e.event.name, e.phase])).toEqual([['早場', 'finished']]);
    expect(snap.next).toBeNull();

    await insertEvent({ name: '草稿', state: 'draft' });
    const checking = await insertEvent({ name: '新手賽', state: 'check_in' });
    const checking2 = await insertEvent({ name: '親子賽', state: 'check_in' });
    snap = await snapshot(token);
    expect(snap.events.map((e) => e.event.id).sort()).toEqual([checking.id, checking2.id].sort());

    // 有進行中的賽事時固定顯示進行中的，不輪播到報到中的賽事
    const running = await insertEvent({ name: '晚場', state: 'running' });
    snap = await snapshot(token);
    expect(snap.events.map((e) => e.event.id)).toEqual([running.id]);
    const running2 = await insertEvent({ name: '雙打賽', state: 'running' });
    snap = await snapshot(token);
    expect(snap.events.map((e) => e.event.id).sort()).toEqual([running.id, running2.id].sort());

    await clerk.patch(`/api/staff/displays/${id}`).send({ pinnedEventId: done.id }).expect(200);
    snap = await snapshot(token);
    expect(snap.pinned).toBe(true);
    expect(snap.events.map((e) => e.event.id)).toEqual([done.id]);
  });

  it('報到名單不受不公開名單影響，報到後人數更新', async () => {
    const { token } = await createScreen();
    const event = await insertEvent({ publicRoster: false });
    const [a, b] = [await insertUser('阿光'), await insertUser('小智')];
    const [ea] = await db.insert(entries).values([
      { eventId: event.id, userId: a.id, status: 'confirmed' },
      { eventId: event.id, userId: b.id, status: 'confirmed' },
    ]).returning();
    let snap = await snapshot(token);
    expect(snap.events[0]!.phase).toBe('check_in');
    expect(snap.events[0]!.checkIn).toMatchObject({ checkedIn: 0, total: 2 });
    expect(snap.events[0]!.board).toBeNull();

    const ref = await login('ref');
    await ref.post(`/api/staff/entries/${ea!.id}/check-in`).expect(200);
    snap = await snapshot(token);
    expect(snap.events[0]!.checkIn.checkedIn).toBe(1);
    expect(snap.events[0]!.checkIn.entries.find((e) => e.name === '阿光')?.checkedIn).toBe(true);
  });

  it('報到名單帶出選手配戴中的稱號與成就頭像框，和前台對戰卡一致', async () => {
    const { token } = await createScreen();
    const event = await insertEvent({});
    const a = await insertUser('阿光');
    await db.insert(userTitles).values({ userId: a.id, titleId: 'events-1', unlockedAt: new Date() });
    await db.update(users).set({ equippedTitleId: 'events-1', equippedTitleFrameId: 'events-1' }).where(eq(users.id, a.id));
    const plain = await insertUser('小智');
    await db.insert(entries).values([
      { eventId: event.id, userId: a.id, status: 'confirmed' },
      { eventId: event.id, userId: plain.id, status: 'confirmed' },
    ]);
    const list = (await snapshot(token)).events[0]!.checkIn.entries;
    expect(list.find((e) => e.name === '阿光')).toMatchObject({ title: { id: 'events-1' }, titleFrameId: 'events-1', rankingBar: null });
    expect(list.find((e) => e.name === '小智')).toMatchObject({ title: null, decorationTitle: null, titleFrameId: null, equippedFrameId: null });
  });

  it('進行中時附上最近的得分與終結方式，新的在前', async () => {
    const { token } = await createScreen();
    const event = await insertEvent({ state: 'running' });
    const [a, b] = [await insertUser('阿光'), await insertUser('小智')];
    const [ea, eb] = await db.insert(entries).values([
      { eventId: event.id, userId: a.id, status: 'confirmed' },
      { eventId: event.id, userId: b.id, status: 'confirmed' },
    ]).returning();
    const [match] = await db.insert(matches).values({ eventId: event.id, round: 1, slot: 1, player1EntryId: ea!.id, player2EntryId: eb!.id, status: 'live' }).returning();
    await db.insert(scores).values([
      { matchId: match!.id, entryId: ea!.id, finish: 'spin', points: 1 },
      { matchId: match!.id, entryId: eb!.id, finish: 'xtreme', points: 3 },
    ]);
    const shown = (await snapshot(token)).events[0]!;
    expect(shown.scores.map((s) => [s.name, s.finish, s.points, s.matchId])).toEqual([
      ['小智', 'xtreme', 3, match!.id],
      ['阿光', 'spin', 1, match!.id],
    ]);
  });

  it('得分附上對手名稱與當下比分，給轉播字卡的比分條用', async () => {
    const { token } = await createScreen();
    const event = await insertEvent({ state: 'running' });
    const [a, b] = [await insertUser('阿光'), await insertUser('小智')];
    // 個人賽的報名也會記著選手所屬戰隊；對手仍要顯示本人名字，不是隊名
    const [team] = await db.insert(teams).values({ name: '軌道貓' }).returning();
    const [ea, eb] = await db.insert(entries).values([
      { eventId: event.id, userId: a.id, status: 'confirmed', teamId: team!.id },
      { eventId: event.id, userId: b.id, status: 'confirmed', teamId: team!.id },
    ]).returning();
    const [match] = await db.insert(matches).values({ eventId: event.id, round: 1, slot: 1, player1EntryId: ea!.id, player2EntryId: eb!.id, status: 'live' }).returning();
    await db.insert(scores).values([
      { matchId: match!.id, entryId: ea!.id, finish: 'spin', points: 1 },
      { matchId: match!.id, entryId: eb!.id, finish: 'over', points: 2 },
      { matchId: match!.id, entryId: ea!.id, finish: 'xtreme', points: 3 },
    ]);
    const shown = (await snapshot(token)).events[0]!;
    // 新的在前；每一分的比分是「那一分當下」的狀態，不是整場最終比分
    expect(shown.scores.map((s) => [s.name, s.opponentName, s.scoreBefore, s.scoreAfter, s.opponentScore])).toEqual([
      ['阿光', '小智', 1, 4, 2],
      ['小智', '阿光', 0, 2, 1],
      ['阿光', '小智', 0, 1, 0],
    ]);
  });

  it('結束後列出名次，並比較本季排行榜前 10 名在這場前後的變化', async () => {
    const { token } = await createScreen();
    const [season] = await db.insert(seasons).values({ name: '第一季', startsAt: new Date(Date.now() - 30 * 24 * HOUR), endsAt: new Date(Date.now() + 30 * 24 * HOUR) }).returning();
    const [a, b, c] = [await insertUser('甲'), await insertUser('乙'), await insertUser('丙')];
    const earlier = await insertEvent({ name: '上週', state: 'finished', seasonId: season!.id, startsAt: new Date(Date.now() - 7 * 24 * HOUR) });
    await db.insert(entries).values([
      { eventId: earlier.id, userId: a.id, status: 'confirmed', finalRank: 1, points: 10 },
      { eventId: earlier.id, userId: b.id, status: 'confirmed', finalRank: 2, points: 5 },
    ]);
    const today = await insertEvent({ name: '今天', state: 'finished', seasonId: season!.id });
    await db.insert(entries).values([
      { eventId: today.id, userId: b.id, status: 'confirmed', finalRank: 1, points: 10 },
      { eventId: today.id, userId: c.id, status: 'confirmed', finalRank: 2, points: 3 },
    ]);

    const snap = await snapshot(token);
    const shown = snap.events[0]!;
    expect(shown.event.id).toBe(today.id);
    expect(shown.placings.map((p) => [p.rank, p.name])).toEqual([[1, '乙'], [2, '丙']]);
    expect(shown.rankChanges?.map((r) => [r.name, r.before, r.after, r.beforePoints, r.afterPoints])).toEqual([
      ['乙', 2, 1, 5, 15],
      ['甲', 1, 2, 10, 10],
      ['丙', null, 3, 0, 3],
    ]);

    // 名次沒變化時不播動畫
    await db.update(entries).set({ points: 0, finalRank: null }).where(eq(entries.eventId, today.id));
    expect((await snapshot(token)).events[0]!.rankChanges).toBeNull();
  });
});

describe('店內投屏：即時推播', () => {
  it('連上後收到 hello，之後有寫入就收到 changed', async () => {
    const { token } = await createScreen();
    const event = await insertEvent();
    const user = await insertUser('阿光');
    const [entry] = await db.insert(entries).values({ eventId: event.id, userId: user.id, status: 'confirmed' }).returning();

    const server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    let body = '';
    const req = http.get(`http://127.0.0.1:${port}/api/display/${token}/stream`);
    try {
      const res = await new Promise<http.IncomingMessage>((resolve) => req.on('response', resolve));
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toContain('text/event-stream');
      const waitFor = (text: string) =>
        new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error(`沒有收到 ${text}：${body}`)), 5000);
          const check = () => {
            if (body.includes(text)) {
              clearTimeout(timeout);
              res.off('data', onData);
              resolve();
            }
          };
          const onData = (chunk: Buffer) => {
            body += chunk.toString();
            check();
          };
          res.on('data', onData);
          check();
        });
      await waitFor('event: hello');
      const ref = await login('ref');
      await ref.post(`/api/staff/entries/${entry!.id}/check-in`).expect(200);
      await waitFor('event: changed');
    } finally {
      req.destroy();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
