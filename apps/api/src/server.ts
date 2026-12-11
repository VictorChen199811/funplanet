import { createApp } from './app.js';
import { purgeExpiredSessions } from './auth/session.js';
import { ensureProductionBaseline } from './db/bootstrap.js';
import { db } from './db/client.js';
import { runMigrations } from './db/migrations.js';
import { seedDemoData } from './db/seed.js';
import { env, googleEnabled, pushEnabled } from './env.js';
import { awardEndedSeasonTeamBars } from './services/teamRankingBars.js';
import { awardEndedSeasonRankTitles } from './services/seasonRankTitles.js';
import { backfillTitles } from './services/titles.js';
import { prewarmAnimatedUploads } from './services/uploadImages.js';

await runMigrations(db);
if (env.demo) {
  const seeded = await seedDemoData();
  if (seeded) console.log('Demo 種子資料已建立。工作人員：admin / staff / referee，密碼 funplanet-dev');
} else if (env.isProduction) {
  const baseline = await ensureProductionBaseline({
    venueName: env.venueName,
    adminUsername: env.initialAdminUsername,
    adminPassword: env.initialAdminPassword,
  });
  if (baseline.venueCreated) console.log('已建立場地 home');
  if (baseline.adminCreated && baseline.initialPassword) {
    console.log(`已建立管理員 ${baseline.adminUsername}。初始密碼：${baseline.initialPassword}。第一次登入後需要改密碼。`);
  } else if (baseline.adminCreated) {
    console.log(`已建立管理員 ${baseline.adminUsername}。第一次登入後需要改密碼。`);
  } else if (baseline.note) {
    console.log(baseline.note);
  }
}
const backfilled = await backfillTitles();
if (backfilled > 0) console.log(`補上 ${backfilled} 筆稱號解鎖紀錄`);

const app = createApp();
app.listen(env.port, () => {
  console.log(`FUNPLANET API 已啟動：${env.publicUrl || `http://localhost:${env.port}`}`);
  if (!googleEnabled()) console.log('尚未設定 GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET，Google 登入停用');
  if (env.devLogin) console.log('測試登入已開啟');
  if (!pushEnabled()) console.log('尚未設定 VAPID 金鑰，候補推播停用');
});

setInterval(() => {
  purgeExpiredSessions().catch((err) => console.warn('清除過期登入失敗', err));
}, 60 * 60 * 1000).unref();

// 賽季結束後自動發放戰隊前三名背景版
const awardTeamBars = () => {
  awardEndedSeasonTeamBars()
    .then((count) => { if (count > 0) console.log(`已發放 ${count} 個賽季的戰隊前三名背景版`); })
    .catch((err) => console.warn('發放戰隊前三名背景版失敗', err));
};
awardTeamBars();
setInterval(awardTeamBars, 60 * 60 * 1000).unref();

// 賽季結束後自動發放個人與戰隊前三名稱號
const awardRankTitles = () => {
  awardEndedSeasonRankTitles()
    .then((count) => { if (count > 0) console.log(`已發放 ${count} 個賽季的前三名稱號`); })
    .catch((err) => console.warn('發放賽季前三名稱號失敗', err));
};
awardRankTitles();
setInterval(awardRankTitles, 60 * 60 * 1000).unref();

// 啟動後在背景先把動圖縮圖轉好；使用者要的圖會插隊
setTimeout(() => {
  const started = Date.now();
  prewarmAnimatedUploads()
    .then((count) => { if (count > 0) console.log(`已預先轉好 ${count} 張稱號、背景版、頭像框縮圖（${Math.round((Date.now() - started) / 1000)} 秒）`); })
    .catch((err) => console.warn('預先轉換縮圖失敗', err));
}, 15_000).unref();
