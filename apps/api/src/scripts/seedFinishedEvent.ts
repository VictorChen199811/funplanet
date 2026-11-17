import { FINISH_TYPES, type EventFormat } from '@funplanet/shared';
import { and, desc, eq, isNotNull, lte, gte } from 'drizzle-orm';
import { db, pool } from '../db/client.js';
import { runMigrations } from '../db/migrations.js';
import { events, matches, seasons, staffAccounts, users, venues } from '../db/schema.js';
import { env } from '../env.js';
import { checkInByUser, register } from '../services/entries.js';
import { addScore, completeMatch, finishEvent, startEvent, takeMatch } from '../services/matches.js';

/**
 * 在現有資料庫加一場「已結束」的測試賽事（不清空資料），方便看結算後的名次畫面。
 * 用法：pnpm --filter @funplanet/api exec tsx src/scripts/seedFinishedEvent.ts [人數=12] [single_elimination|swiss|round_robin]
 */
if (env.isProduction && !env.demo) {
  console.error('正式環境不可產生測試資料');
  process.exit(1);
}

const count = Number(process.argv[2] ?? 12);
const format = (process.argv[3] ?? 'single_elimination') as EventFormat;

await runMigrations(db);

const [venue] = await db.select().from(venues).limit(1);
const [referee] = await db.select().from(staffAccounts).where(eq(staffAccounts.active, true)).orderBy(staffAccounts.id).limit(1);
if (!venue || !referee) throw new Error('需要至少一個場地與工作人員帳號，請先執行 pnpm db:seed');
const now = new Date();
const [season] = await db.select().from(seasons).where(and(lte(seasons.startsAt, now), gte(seasons.endsAt, now))).limit(1);
const [ruleSource] = await db.select({ pointsRule: events.pointsRule }).from(events).where(isNotNull(events.pointsRule)).orderBy(desc(events.id)).limit(1);

const pool_ = await db.select().from(users).where(isNotNull(users.profileCompletedAt));
const players = pool_.sort(() => Math.random() - 0.5).slice(0, count);
if (players.length < 2) throw new Error('可報名的選手不足 2 人');

const [event] = await db
  .insert(events)
  .values({
    name: `測試賽事 ${new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(now)}`,
    venueId: venue.id,
    seasonId: season?.id ?? null,
    pointsRule: ruleSource?.pointsRule ?? null,
    startsAt: new Date(now.getTime() - 2 * 3600 * 1000),
    state: 'registration',
    format,
    formatOptions: { seeding: 'random', thirdPlaceMatch: true, swissRounds: 3, pointsToWin: 4, placings: null, playoffSize: null, maxEntries: 1 },
    capacity: Math.max(players.length, 8),
    prizes: [{ name: '冠軍獎品' }, { name: '亞軍獎品' }, { name: '季軍獎品' }],
  })
  .returning();

let joined = 0;
for (const p of players) {
  try {
    await register(event!.id, p.id);
    await checkInByUser(event!.id, p.id, referee.id);
    joined++;
  } catch (err) {
    console.warn(`略過 ${p.displayName}：${(err as Error).message}`);
  }
}
if (joined < 2) throw new Error('成功報到的選手不足 2 人');

await startEvent(event!.id);
for (;;) {
  const next = (await db.select().from(matches).where(eq(matches.eventId, event!.id))).find((m) => m.status === 'ready');
  if (!next) break;
  await takeMatch(next.id, referee);
  let s1 = 0;
  let s2 = 0;
  while (Math.max(s1, s2) < 4 || s1 === s2) {
    const toFirst = Math.random() < 0.5;
    const finish = FINISH_TYPES[Math.floor(Math.random() * FINISH_TYPES.length)]!;
    const pts = { spin: 1, over: 2, burst: 2, xtreme: 3 }[finish];
    if (toFirst) s1 += pts;
    else s2 += pts;
    await addScore(next.id, referee, toFirst ? next.player1EntryId! : next.player2EntryId!, finish);
  }
  await completeMatch(next.id, referee);
}
await finishEvent(event!.id);

console.log(`已建立已結束的測試賽事 #${event!.id}「${event!.name}」，${joined} 人參賽`);
console.log(`後台：/admin/events/${event!.id}　前台：/events/${event!.id}`);
await pool.end();
