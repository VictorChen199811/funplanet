import request from 'supertest';
import { expect, it, vi } from 'vitest';

vi.mock('./services/matches.js', async (original) => ({
  ...await original<typeof import('./services/matches.js')>(),
  getBoard: vi.fn(async () => ({ eventId: 1, matches: [] })),
}));
vi.mock('./services/config.js', async (original) => ({
  ...await original<typeof import('./services/config.js')>(),
  getPublicConfig: vi.fn(async () => ({ venues: [] })),
}));
vi.mock('./services/events.js', async (original) => ({
  ...await original<typeof import('./services/events.js')>(),
  listEvents: vi.fn(async () => []),
  getEventDetailBase: vi.fn(async () => ({
    detail: { id: 1, name: '賽事' },
    entries: [
      { userId: 7, id: 70, life: 1, status: 'confirmed', position: 1, waitlistPosition: null, checkedIn: false, squadId: null },
      { userId: 8, id: 80, life: 1, status: 'confirmed', position: 2, waitlistPosition: null, checkedIn: true, squadId: null },
    ],
    squadCodes: new Map(),
    privateSquads: [],
  })),
}));
vi.mock('./auth/session.js', async (original) => ({
  ...await original<typeof import('./auth/session.js')>(),
  loadSessions: vi.fn((_req, _res, next) => next()),
}));

import { createApp } from './app.js';
import { getBoard } from './services/matches.js';
import { loadSessions } from './auth/session.js';
import { getPublicConfig } from './services/config.js';
import { getEventDetailBase, listEvents } from './services/events.js';

it('shares public boards across logged-in viewers without looking up sessions', async () => {
  const app = createApp();
  await request(app).get('/api/dojo/events/1/board').set('Cookie', 'fp_member=viewer-a').expect(200);
  await request(app).get('/api/dojo/events/1/board').set('Cookie', 'fp_member=viewer-b').expect(200);
  expect(getBoard).toHaveBeenCalledTimes(1);
  expect(loadSessions).not.toHaveBeenCalled();
  await request(app).get('/api/missing').expect(404);
  expect(loadSessions).toHaveBeenCalledTimes(1);
  await request(app).post('/api/members/logout').expect(200);
  await request(app).get('/api/dojo/events/1/board').expect(200);
  expect(getBoard).toHaveBeenCalledTimes(2);
  await request(app).get('/api/staff/events/1/board').expect(401);
});

it('lets browsers revalidate boards with a 304 instead of re-downloading', async () => {
  const app = createApp();
  const first = await request(app).get('/api/dojo/events/1/board').expect(200);
  expect(first.headers['cache-control']).toBe('no-cache');
  expect(first.headers.etag).toBeTruthy();
  await request(app).get('/api/dojo/events/1/board').set('If-None-Match', String(first.headers.etag)).expect(304);
});

it('shares the public config across simultaneous viewers and refreshes it after writes', async () => {
  const app = createApp();
  vi.mocked(getPublicConfig).mockClear();
  await Promise.all(Array.from({ length: 20 }, () => request(app).get('/api/dojo/config').expect(200)));
  expect(getPublicConfig).toHaveBeenCalledTimes(1);
  await request(app).post('/api/members/logout').expect(200);
  await request(app).get('/api/dojo/config').expect(200);
  expect(getPublicConfig).toHaveBeenCalledTimes(2);
});

it('gzips API responses for clients that accept it', async () => {
  const app = createApp();
  const res = await request(app).get('/api/dojo/config').set('Accept-Encoding', 'gzip').expect(200);
  expect(res.headers['content-encoding']).toBeUndefined(); // 小於 1KB 不壓縮
  vi.mocked(getBoard).mockResolvedValueOnce({ eventId: 2, matches: Array.from({ length: 200 }, (_, i) => ({ id: i, name: '選手名稱' })) } as never);
  const big = await request(app).get('/api/dojo/events/2/board').set('Accept-Encoding', 'gzip').expect(200);
  expect(big.headers['content-encoding']).toBe('gzip');
});

it('shares event details across viewers but only shows each viewer their own entries', async () => {
  vi.mocked(loadSessions).mockImplementation(async (req, _res, next) => {
    const id = Number(req.cookies?.fp_member);
    if (id) req.member = { id } as never;
    next();
  });
  const app = createApp();
  const [a, b, anon] = await Promise.all([
    request(app).get('/api/dojo/events/1').set('Cookie', 'fp_member=7').expect(200),
    request(app).get('/api/dojo/events/1').set('Cookie', 'fp_member=8').expect(200),
    request(app).get('/api/dojo/events/1').expect(200),
  ]);
  expect(getEventDetailBase).toHaveBeenCalledTimes(1);
  expect(a.body.myEntries).toEqual([{ id: 70, life: 1, status: 'confirmed', position: 1, waitlistPosition: null, checkedIn: false }]);
  expect(b.body.myEntries.map((e: { id: number }) => e.id)).toEqual([80]);
  expect(anon.body.myEntries).toEqual([]);
  await request(app).post('/api/members/logout').expect(200);
  await request(app).get('/api/dojo/events/1').expect(200);
  expect(getEventDetailBase).toHaveBeenCalledTimes(2);
});

it('shares the event list per season and venue filter', async () => {
  const app = createApp();
  vi.mocked(listEvents).mockClear();
  await Promise.all(Array.from({ length: 10 }, () => request(app).get('/api/dojo/events').expect(200)));
  expect(listEvents).toHaveBeenCalledTimes(1);
  await request(app).get('/api/dojo/events?venue=home').expect(200);
  expect(listEvents).toHaveBeenCalledTimes(2);
});
