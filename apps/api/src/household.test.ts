import { MAX_CHILDREN, type Household, type Member } from '@funplanet/shared';
import { eq, sql } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { db, pool } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { entries, events, guardianships, pushSubscriptions, venues } from './db/schema.js';

const app = createApp();

beforeAll(async () => {
  await runMigrations(db);
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await db.execute(
    sql`truncate guardianships, notifications, push_subscriptions, entries, events, sessions, oauth_accounts, users, venues restart identity cascade`,
  );
  await db.insert(venues).values({ id: 'taipei', name: '台北' });
});

async function parent(name: string) {
  const agent = request.agent(app);
  await agent.post('/api/members/dev-login').send({ name }).expect(200);
  return agent;
}

async function addChild(agent: ReturnType<typeof request.agent>, displayName: string): Promise<number> {
  const res = await agent.post('/api/members/me/children').send({ displayName }).expect(201);
  return res.body.childId as number;
}

async function openEvent() {
  const [event] = await db
    .insert(events)
    .values({
      name: '親子賽',
      venueId: 'taipei',
      startsAt: new Date(),
      capacity: 8,
      state: 'registration',
      formatOptions: { seeding: 'registration', thirdPlaceMatch: false, swissRounds: 3, pointsToWin: 4, placings: null, playoffSize: null, maxEntries: 1 },
    })
    .returning();
  return event!.id;
}

describe('家長帳號', () => {
  it('家長不必填選手資料也能建立小孩，小孩建好就能報名', async () => {
    const mom = await parent('媽媽');
    const childId = await addChild(mom, '小光');

    const home = (await mom.get('/api/members/me/household').expect(200)).body as Household;
    expect(home.profiles.map((p) => [p.displayName, p.self])).toEqual([
      ['媽媽', true],
      ['小光', false],
    ]);
    expect(home.profiles[0]!.profileComplete).toBe(false);
    expect(home.profiles[1]!.profileComplete).toBe(true);
    expect(home.actingUserId).toBe(home.accountId);
    expect(home.childSlots).toBe(MAX_CHILDREN - 1);

    const switched = (await mom.post('/api/members/me/switch').send({ userId: childId }).expect(200)).body as Member;
    expect(switched.id).toBe(childId);
    expect(((await mom.get('/api/members/me').expect(200)).body as Member).displayName).toBe('小光');

    const eventId = await openEvent();
    await mom.post(`/api/members/events/${eventId}/entries`).expect(201);
    const rows = await db.select().from(entries).where(eq(entries.eventId, eventId));
    expect(rows.map((r) => r.userId)).toEqual([childId]);

    const after = (await mom.get('/api/members/me/household').expect(200)).body as Household;
    expect(after.actingUserId).toBe(childId);

    const back = (await mom.post('/api/members/me/switch').send({ userId: home.accountId }).expect(200)).body as Member;
    expect(back.displayName).toBe('媽媽');
    expect(((await mom.get('/api/members/me').expect(200)).body as Member).id).toBe(home.accountId);
  });

  it('不能切換到別人的小孩，也拿不到別人小孩的報到碼', async () => {
    const mom = await parent('媽媽');
    const childId = await addChild(mom, '小光');
    const stranger = await parent('路人');

    await stranger.post('/api/members/me/switch').send({ userId: childId }).expect(403);
    await stranger.get(`/api/members/me/household/${childId}/qr`).expect(404);
    expect(((await stranger.get('/api/members/me').expect(200)).body as Member).displayName).toBe('路人');

    const qr = await mom.get(`/api/members/me/household/${childId}/qr`).expect(200);
    expect(qr.headers['content-type']).toContain('image/svg+xml');
  });

  it(`一個家長最多 ${MAX_CHILDREN} 位小孩，同時送出也不會超過`, async () => {
    const dad = await parent('爸爸');
    const results = await Promise.all(
      Array.from({ length: MAX_CHILDREN + 3 }, (_, i) => dad.post('/api/members/me/children').send({ displayName: `小孩${i}` })),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(MAX_CHILDREN);
    expect(results.filter((r) => r.status === 403)).toHaveLength(3);
    const home = (await dad.get('/api/members/me/household').expect(200)).body as Household;
    expect(home.childSlots).toBe(0);
  });

  it('家長關係解除後，切到小孩的 session 會回到自己', async () => {
    const mom = await parent('媽媽');
    const childId = await addChild(mom, '小光');
    await mom.post('/api/members/me/switch').send({ userId: childId }).expect(200);

    await db.update(guardianships).set({ revokedAt: new Date() }).where(eq(guardianships.childUserId, childId));

    expect(((await mom.get('/api/members/me').expect(200)).body as Member).displayName).toBe('媽媽');
    await mom.post('/api/members/me/switch').send({ userId: childId }).expect(403);
  });

  it('切到小孩時開啟推播，訂閱仍綁在家長身上', async () => {
    const mom = await parent('媽媽');
    const childId = await addChild(mom, '小光');
    const home = (await mom.get('/api/members/me/household').expect(200)).body as Household;
    await mom.post('/api/members/me/switch').send({ userId: childId }).expect(200);

    await mom
      .post('/api/members/push/subscriptions')
      .send({ endpoint: 'https://push.example.com/abc', keys: { p256dh: 'k', auth: 'a' } })
      .expect(201);
    const subs = await db.select().from(pushSubscriptions);
    expect(subs.map((s) => s.userId)).toEqual([home.accountId]);
  });

  it('登出後再登入，回到自己的身分', async () => {
    const mom = await parent('媽媽');
    const childId = await addChild(mom, '小光');
    await mom.post('/api/members/me/switch').send({ userId: childId }).expect(200);
    await mom.post('/api/members/logout').expect(200);
    await mom.post('/api/members/dev-login').send({ name: '媽媽' }).expect(200);
    expect(((await mom.get('/api/members/me').expect(200)).body as Member).displayName).toBe('媽媽');
  });
});
