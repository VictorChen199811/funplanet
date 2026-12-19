import express from 'express';
import request from 'supertest';
import { expect, it } from 'vitest';
import { clientIp, isCloudflare } from './clientIp.js';

function app() {
  const a = express();
  a.set('trust proxy', 1);
  a.get('/ip', (req, res) => res.json({ ip: clientIp(req) }));
  return a;
}

it('recognises Cloudflare edge addresses seen in the 12/19 traffic log', () => {
  for (const ip of ['104.22.66.10', '104.23.97.1', '104.23.96.200', '172.71.81.5', '104.22.176.9', '162.158.243.4', '::ffff:104.22.66.10', '2606:4700:10::1']) {
    expect(isCloudflare(ip)).toBe(true);
  }
  for (const ip of ['203.0.113.5', '104.15.255.255', '172.72.0.1', '1.1.1.1', '2001:db8::1', 'nonsense', undefined]) {
    expect(isCloudflare(ip)).toBe(false);
  }
});

it('uses CF-Connecting-IP only when the request came through Cloudflare', async () => {
  const viaCloudflare = await request(app()).get('/ip').set('X-Forwarded-For', '104.22.66.10').set('CF-Connecting-IP', '198.51.100.23').expect(200);
  expect(viaCloudflare.body.ip).toBe('198.51.100.23');
  // 不是從 Cloudflare 來的，帶這個標頭也不信
  const spoofed = await request(app()).get('/ip').set('X-Forwarded-For', '203.0.113.5').set('CF-Connecting-IP', '198.51.100.23').expect(200);
  expect(spoofed.body.ip).toBe('203.0.113.5');
  // Cloudflare 來的但標頭壞掉，退回機房位址
  const broken = await request(app()).get('/ip').set('X-Forwarded-For', '104.22.66.10').set('CF-Connecting-IP', 'not-an-ip').expect(200);
  expect(broken.body.ip).toBe('104.22.66.10');
  const ipv6 = await request(app()).get('/ip').set('X-Forwarded-For', '172.71.81.5').set('CF-Connecting-IP', '2001:db8::7').expect(200);
  expect(ipv6.body.ip).toBe('2001:db8::7');
});
