import request from 'supertest';
import { expect, it } from 'vitest';
import { createApp } from './app.js';

// /api/nope 沒有這支 API：放行時回 404，被擋時回 403，都不會碰到資料庫
const app = createApp();

it('rejects API requests that browsers mark as coming from another site, reads included', async () => {
  const blocked = await request(app).get('/api/nope').set('Origin', 'https://evil.example').set('Sec-Fetch-Site', 'cross-site').expect(403);
  expect(blocked.body).toEqual({ error: '拒絕跨站請求' });
  await request(app).get('/api/nope').set('Origin', 'https://evil.example').expect(403);
  await request(app).post('/api/nope').set('Origin', 'https://evil.example').send({}).expect(403);
  await request(app).options('/api/nope').set('Origin', 'https://evil.example').set('Access-Control-Request-Method', 'GET').expect(403);
  await request(app).get('/api/display/abc').set('Origin', 'https://evil.example').set('Sec-Fetch-Site', 'cross-site').expect(403);
  await request(app).post('/api/nope').set('Sec-Fetch-Site', 'cross-site').send({}).expect(403);
  await request(app).get('/api/nope').set('Origin', 'null').expect(403);
});

it('lets reads through when only Sec-Fetch-Site says cross-site (LINE in-app browser, Google login callback)', async () => {
  await request(app).get('/api/nope').set('Sec-Fetch-Site', 'cross-site').expect(404);
  await request(app)
    .get('/api/nope')
    .set('Host', 'funplanet.example')
    .set('Origin', 'https://funplanet.example')
    .set('Sec-Fetch-Site', 'cross-site')
    .expect(404);
});

it('keeps answering the site itself, typed-in addresses and clients without browser headers', async () => {
  await request(app).get('/api/nope').set('Sec-Fetch-Site', 'same-origin').expect(404);
  await request(app).get('/api/nope').set('Sec-Fetch-Site', 'none').expect(404);
  await request(app).get('/api/nope').set('Host', 'funplanet.example').set('Origin', 'https://funplanet.example').expect(404);
  await request(app).get('/api/nope').expect(404);
});

it('sends no CORS headers, so other sites cannot read API responses', async () => {
  const res = await request(app).get('/api/nope').expect(404);
  expect(res.headers['access-control-allow-origin']).toBeUndefined();
});
