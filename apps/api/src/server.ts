import { createApp } from './app.js';
import { purgeExpiredSessions } from './auth/session.js';
import { db } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { env, googleEnabled, pushEnabled } from './env.js';

await runMigrations(db);

const app = createApp();
app.listen(env.port, () => {
  console.log(`FUNPLANET API 已啟動：http://localhost:${env.port}`);
  if (!googleEnabled()) console.log('尚未設定 GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET，Google 登入停用');
  if (env.devLogin) console.log('測試登入已開啟（DEV_LOGIN=1）');
  if (!pushEnabled()) console.log('尚未設定 VAPID 金鑰，候補推播停用');
});

setInterval(() => {
  purgeExpiredSessions().catch((err) => console.warn('清除過期登入失敗', err));
}, 60 * 60 * 1000).unref();
