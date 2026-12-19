import express from 'express';
import request from 'supertest';
import { afterEach, expect, it } from 'vitest';
import { createTrafficWatch, ipPrefix, pathGroup, trafficWatch } from './trafficWatch.js';

const threshold = trafficWatch.threshold;
afterEach(() => {
  trafficWatch.threshold = threshold;
});

function appWith(lines: string[]) {
  const watch = createTrafficWatch((line) => lines.push(line));
  const app = express();
  app.set('trust proxy', 1);
  app.use(watch.middleware);
  app.get('/uploads/thumb/:file', (_req, res) => res.type('gif').send(Buffer.alloc(1000)));
  app.get('/api/dojo/events/:id/board', (_req, res) => res.json({ ok: true }));
  return { app, watch };
}

it('stays quiet while traffic is below the threshold', async () => {
  const lines: string[] = [];
  const { app, watch } = appWith(lines);
  trafficWatch.threshold = 10;
  for (let i = 0; i < 9; i += 1) await request(app).get('/api/dojo/events/1/board');
  watch.flush();
  expect(lines).toEqual([]);
});

it('logs top paths, agents and source ranges once a minute goes over the threshold', async () => {
  const lines: string[] = [];
  const { app, watch } = appWith(lines);
  trafficWatch.threshold = 5;
  for (let i = 0; i < 4; i += 1) {
    await request(app).get(`/uploads/thumb/bar-${'a'.repeat(8)}${i}.gif`).set('User-Agent', 'GoodBot/1.0').set('X-Forwarded-For', `203.0.113.${i}`);
  }
  await request(app).get('/api/dojo/events/42/board').set('User-Agent', 'Mozilla/5.0').set('X-Forwarded-For', '198.51.100.7');
  watch.flush();
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain('5 次請求');
  expect(lines[0]).toContain('/uploads/thumb/:file 4');
  expect(lines[0]).toContain('/api/dojo/events/:id/board 1');
  expect(lines[0]).toContain('GoodBot/1.0 4');
  expect(lines[0]).toContain('203.0.113.x 4');
  expect(lines[0]).not.toContain('203.0.113.1 ');
  // 下一分鐘重新計算
  watch.flush();
  expect(lines).toHaveLength(1);
});

it('groups ids and upload names and keeps only a network prefix of the address', () => {
  expect(pathGroup('/api/dojo/events/123/draws')).toBe('/api/dojo/events/:id/draws');
  expect(pathGroup('/uploads/title-0fdee3bb-94ac-4b94-a2c9-744f81da690d.gif')).toBe('/uploads/:file');
  expect(pathGroup('/assets/index-abc.js')).toBe('/assets/:file');
  expect(ipPrefix('::ffff:203.0.113.9')).toBe('203.0.113.x');
  expect(ipPrefix('2001:db8:1234:5678::1')).toBe('2001:db8:1234::/48');
});
