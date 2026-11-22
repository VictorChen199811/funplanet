import { and, desc, eq, gte, isNotNull, lte } from 'drizzle-orm';
import { db, pool } from '../db/client.js';
import { runMigrations } from '../db/migrations.js';
import { entries, events, seasons, staffAccounts, users, venues } from '../db/schema.js';
import { env } from '../env.js';
import { checkInByUser, register } from '../services/entries.js';
import { findOrCreateMember } from '../services/members.js';

/**
 * 在現有資料庫加一場開放買命的單淘汰（不清空資料）：前 buyers 位選手各買第二條命，全部完成報到，
 * 工作人員可以直接開賽，看籤表分半區。選手用測試登入的帳號「命測01」「命測02」…，重跑會沿用同一批帳號。
 * 用法：pnpm --filter @funplanet/api exec tsx src/scripts/seedBuyBackEvent.ts [人數=40] [買命人數=24]
 */
if (env.isProduction && !env.demo) {
  console.error('正式環境不可產生測試資料');
  process.exit(1);
}

const persons = Number(process.argv[2] ?? 40);
const buyers = Math.min(Number(process.argv[3] ?? 24), persons);
const total = persons + buyers;

await runMigrations(db);

const [venue] = await db.select().from(venues).limit(1);
const [staff] = await db.select().from(staffAccounts).where(eq(staffAccounts.active, true)).orderBy(staffAccounts.id).limit(1);
if (!venue || !staff) throw new Error('需要至少一個場地與工作人員帳號，請先執行 pnpm db:seed');
const now = new Date();
const [season] = await db.select().from(seasons).where(and(lte(seasons.startsAt, now), gte(seasons.endsAt, now))).limit(1);
const [ruleSource] = await db.select({ pointsRule: events.pointsRule }).from(events).where(isNotNull(events.pointsRule)).orderBy(desc(events.id)).limit(1);

const [event] = await db
  .insert(events)
  .values({
    name: `買命測試 ${persons} 人 ${buyers} 人買命`,
    venueId: venue.id,
    seasonId: season?.id ?? null,
    pointsRule: ruleSource?.pointsRule ?? null,
    startsAt: new Date(now.getTime() + 24 * 3600 * 1000),
    state: 'registration',
    format: 'single_elimination',
    formatOptions: {
      seeding: 'random',
      thirdPlaceMatch: true,
      swissRounds: 3,
      pointsToWin: 4,
      placings: 8,
      playoffSize: null,
      maxEntries: 2,
    },
    capacity: total,
    entryFee: 300,
  })
  .returning();

const userIds: number[] = [];
for (let i = 1; i <= persons; i++) {
  const name = `命測${String(i).padStart(2, '0')}`;
  const user = await findOrCreateMember({ provider: 'dev', subject: name, name, email: null, picture: null });
  if (!user.profileCompletedAt) await db.update(users).set({ profileCompletedAt: now }).where(eq(users.id, user.id));
  await register(event!.id, user.id);
  userIds.push(user.id);
}
// 第二條命在所有人都報完之後才買
for (const userId of userIds.slice(0, buyers)) await register(event!.id, userId);
for (const userId of userIds) await checkInByUser(event!.id, userId, staff.id);

const done = await db.select().from(entries).where(eq(entries.eventId, event!.id));
const confirmed = done.filter((r) => r.status === 'confirmed').length;
const checkedIn = done.filter((r) => r.checkedInAt !== null).length;
console.log(`已建立「${event!.name}」（id ${event!.id}）：共 ${done.length} 筆報名，正取 ${confirmed}，已報到 ${checkedIn}`);
await pool.end();
