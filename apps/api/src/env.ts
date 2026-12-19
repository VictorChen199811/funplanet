import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** 專案根目錄的 .env；已存在的環境變數不會被覆寫 */
const dotEnv = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(dotEnv)) process.loadEnvFile(dotEnv);

function read(name: string, fallback?: string): string {
  const value = process.env[name];
  if (value !== undefined && value !== '') return value;
  if (fallback !== undefined) return fallback;
  throw new Error(`缺少環境變數 ${name}`);
}

const isProduction = process.env.NODE_ENV === 'production';
const isTest = process.env.NODE_ENV === 'test' || process.env.VITEST === 'true';
const demo = process.env.DEMO === '1';

const secret = read('APP_SECRET', isProduction ? undefined : 'dev-only-secret');
if (isProduction && secret.length < 32) throw new Error('APP_SECRET 至少需要 32 個字元');

export const env = {
  isProduction,
  isTest,
  demo,
  port: Number(read('PORT', '3000')),
  dbPoolMax: Number(read('DB_POOL_MAX', '5')),
  databaseUrl: isTest
    ? read('TEST_DATABASE_URL', 'postgres://funplanet:funplanet@localhost:5432/funplanet_test')
    : read('DATABASE_URL', 'postgres://funplanet:funplanet@localhost:5432/funplanet'),
  publicUrl: (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || 'http://localhost:5173').replace(/\/$/, ''),
  secret,
  googleClientId: process.env.GOOGLE_CLIENT_ID ?? '',
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '',
  devLogin: demo || (!isProduction && process.env.DEV_LOGIN === '1'),
  vapidPublicKey: process.env.VAPID_PUBLIC_KEY ?? '',
  vapidPrivateKey: process.env.VAPID_PRIVATE_KEY ?? '',
  vapidSubject: process.env.VAPID_SUBJECT ?? 'mailto:admin@example.com',
  uploadDir: read('UPLOAD_DIR', fileURLToPath(new URL('../uploads/', import.meta.url))),
  venueName: process.env.VENUE_NAME || 'FUNPLANET',
  initialAdminUsername: process.env.INITIAL_ADMIN_USERNAME || 'admin',
  initialAdminPassword: process.env.INITIAL_ADMIN_PASSWORD ?? '',
  /** 限流：off 不管、observe 只記 log 不擋（預設）、enforce 真的回 429 */
  rateLimitMode: (['off', 'observe', 'enforce'].includes(process.env.RATE_LIMIT ?? '') ? process.env.RATE_LIMIT : 'observe') as 'off' | 'observe' | 'enforce',
};

export const googleEnabled = () => env.googleClientId !== '' && env.googleClientSecret !== '';
export const pushEnabled = () => env.vapidPublicKey !== '' && env.vapidPrivateKey !== '';
