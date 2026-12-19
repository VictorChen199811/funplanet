import { isIP } from 'node:net';
import type { Request } from 'express';

/**
 * 訪客真正的 IP。
 *
 * 正式站前面是 Cloudflare：Render 看到的連線來源（req.ip）是 Cloudflare 的機房，
 * 12/19 的流量紀錄裡全是 104.22.x、104.23.x、172.71.x、162.158.x 這類 Cloudflare 位址，
 * 一個機房後面是很多訪客。Cloudflare 會把訪客的 IP 放在 CF-Connecting-IP。
 *
 * 只有在 req.ip 真的是 Cloudflare 的位址時才相信這個標頭；
 * 不是從 Cloudflare 來的請求帶這個標頭可能是偽造的，就照舊用 req.ip。
 * Cloudflare 位址清單：https://www.cloudflare.com/ips/（2023-09-28 更新）
 */
const CLOUDFLARE_V4 = [
  '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '104.16.0.0/13', '104.24.0.0/14',
  '108.162.192.0/18', '131.0.72.0/22', '141.101.64.0/18', '162.158.0.0/15', '172.64.0.0/13',
  '173.245.48.0/20', '188.114.96.0/20', '190.93.240.0/20', '197.234.240.0/22', '198.41.128.0/17',
];
const CLOUDFLARE_V6 = ['2400:cb00::/32', '2606:4700::/32', '2803:f800::/32', '2405:b500::/32', '2405:8100::/32', '2a06:98c0::/29', '2c0f:f248::/32'];

function v4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

function v6ToBigInt(ip: string): bigint {
  const [head, tail = ''] = ip.split('::');
  const a = head ? head.split(':') : [];
  const b = tail ? tail.split(':') : [];
  const groups = ip.includes('::') ? [...a, ...Array(8 - a.length - b.length).fill('0'), ...b] : a;
  return groups.reduce((acc, g) => (acc << 16n) + BigInt(parseInt(g || '0', 16)), 0n);
}

const v4Ranges = CLOUDFLARE_V4.map((cidr) => {
  const [base, bits] = cidr.split('/');
  const mask = Number(bits) === 0 ? 0 : (~0 << (32 - Number(bits))) >>> 0;
  return { net: (v4ToInt(base!) & mask) >>> 0, mask };
});
const v6Ranges = CLOUDFLARE_V6.map((cidr) => {
  const [base, bits] = cidr.split('/');
  const shift = BigInt(128 - Number(bits));
  return { net: v6ToBigInt(base!) >> shift, shift };
});

export function isCloudflare(ip: string | undefined): boolean {
  if (!ip) return false;
  const v4 = ip.replace(/^::ffff:/, '');
  if (isIP(v4) === 4) {
    const n = v4ToInt(v4);
    return v4Ranges.some(({ net, mask }) => (n & mask) >>> 0 === net);
  }
  if (isIP(ip) === 6) {
    const n = v6ToBigInt(ip);
    return v6Ranges.some(({ net, shift }) => n >> shift === net);
  }
  return false;
}

export function clientIp(req: Request): string {
  const peer = req.ip ?? '';
  if (isCloudflare(peer)) {
    const forwarded = req.get('cf-connecting-ip')?.trim();
    if (forwarded && isIP(forwarded)) return forwarded;
  }
  return peer || '?';
}
