import express from 'express';
import request from 'supertest';
import { afterEach, expect, it } from 'vitest';
import { createRateLimit, rateLimits, type RateLimitMode } from './rateLimit.js';

const defaults = { ...rateLimits };
afterEach(() => Object.assign(rateLimits, defaults));

function appWith(mode: RateLimitMode, lines: string[], clock = { t: 0 }) {
  const limiter = createRateLimit({ mode, log: (line) => lines.push(line), now: () => clock.t });
  const app = express();
  app.set('trust proxy', 1);
  app.use(limiter.middleware);
  app.get('/api/dojo/config', (_req, res) => res.json({ ok: true }));
  app.get('/api/dojo/events/:id/board', (_req, res) => res.json({ ok: true }));
  app.get('/uploads/thumb/:file', (_req, res) => res.type('gif').send('gif'));
  return { app, limiter, clock };
}

const from = (ip: string, agent = 'Phone A') => ({ 'X-Forwarded-For': ip, 'User-Agent': agent });

it('answers 429 with Retry-After once one source goes over the API limit, and lets it back in next minute', async () => {
  rateLimits.api = 3;
  const lines: string[] = [];
  const { app, clock } = appWith('enforce', lines);
  for (let i = 0; i < 3; i += 1) await request(app).get('/api/dojo/events/1/board').set(from('203.0.113.5')).expect(200);
  const blocked = await request(app).get('/api/dojo/events/1/board').set(from('203.0.113.5')).expect(429);
  expect(blocked.body).toEqual({ error: '請求太頻繁，請稍後再試' });
  expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  await request(app).get('/api/dojo/events/1/board').set(from('203.0.113.5')).expect(429);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain('203.0.113.x');
  expect(lines[0]).toContain('已擋');
  clock.t += rateLimits.windowMs;
  await request(app).get('/api/dojo/events/1/board').set(from('203.0.113.5')).expect(200);
});

it('counts phones on the same Wi-Fi separately when their browsers differ, but caps the whole address', async () => {
  rateLimits.api = 2;
  rateLimits.perIp = 5;
  const { app } = appWith('enforce', []);
  for (const agent of ['Phone A', 'Phone B']) {
    for (let i = 0; i < 2; i += 1) await request(app).get('/api/dojo/events/1/board').set(from('198.51.100.9', agent)).expect(200);
  }
  await request(app).get('/api/dojo/events/1/board').set(from('198.51.100.9', 'Phone C')).expect(200);
  // 同一個 IP 第 6 次，就算換瀏覽器也擋
  await request(app).get('/api/dojo/events/1/board').set(from('198.51.100.9', 'Phone D')).expect(429);
  // 別的 IP 不受影響
  await request(app).get('/api/dojo/events/1/board').set(from('192.0.2.1', 'Phone A')).expect(200);
});

it('limits image downloads separately from the API and never limits the health check', async () => {
  rateLimits.files = 2;
  rateLimits.api = 1;
  const { app } = appWith('enforce', []);
  await request(app).get('/uploads/thumb/bar-aaaaaaaa.gif').set(from('203.0.113.7')).expect(200);
  await request(app).get('/uploads/thumb/bar-aaaaaaaa.gif').set(from('203.0.113.7')).expect(200);
  const blocked = await request(app).get('/uploads/thumb/bar-aaaaaaaa.gif').set(from('203.0.113.7')).expect(429);
  expect(blocked.text).toBe('Too Many Requests');
  await request(app).get('/api/dojo/events/1/board').set(from('203.0.113.7')).expect(200);
  for (let i = 0; i < 5; i += 1) await request(app).get('/api/dojo/config').set(from('203.0.113.7')).expect(200);
});

it('only logs in observe mode and reports how many sources it saw', async () => {
  rateLimits.api = 1;
  const lines: string[] = [];
  const { app, limiter } = appWith('observe', lines);
  for (let i = 0; i < 3; i += 1) await request(app).get('/api/dojo/events/1/board').set(from('203.0.113.8')).expect(200);
  await request(app).get('/api/dojo/events/1/board').set(from('192.0.2.44', 'Phone B')).expect(200);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain('觀察中，未擋');
  limiter.summary();
  expect(lines[1]).toContain('2 個不同網段');
  expect(lines[1]).toContain('API 3 次');
  expect(lines[1]).toContain('超過門檻 2 次');
});

it('does nothing when switched off', async () => {
  rateLimits.api = 0;
  const lines: string[] = [];
  const { app, limiter } = appWith('off', lines);
  await request(app).get('/api/dojo/events/1/board').set(from('203.0.113.9')).expect(200);
  limiter.summary();
  expect(lines).toEqual([]);
});

it('counts visitors behind the same Cloudflare edge separately', async () => {
  rateLimits.api = 1;
  const { app } = appWith('enforce', []);
  const edge = { 'X-Forwarded-For': '104.22.66.10', 'User-Agent': 'Phone A' };
  await request(app).get('/api/dojo/events/1/board').set({ ...edge, 'CF-Connecting-IP': '198.51.100.1' }).expect(200);
  await request(app).get('/api/dojo/events/1/board').set({ ...edge, 'CF-Connecting-IP': '198.51.100.2' }).expect(200);
  await request(app).get('/api/dojo/events/1/board').set({ ...edge, 'CF-Connecting-IP': '198.51.100.1' }).expect(429);
});
