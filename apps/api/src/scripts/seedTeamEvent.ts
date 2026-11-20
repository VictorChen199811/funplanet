import { and, desc, eq, gte, isNotNull, lte } from 'drizzle-orm';
import { db, pool } from '../db/client.js';
import { runMigrations } from '../db/migrations.js';
import { entries, events, seasons, staffAccounts, users, venues } from '../db/schema.js';
import { env } from '../env.js';
import { checkInByUser, register } from '../services/entries.js';
import { findOrCreateMember } from '../services/members.js';
import { assignSquad, createSquad } from '../services/squads.js';

/**
 * 在現有資料庫加一場名額已滿的團體賽（不清空資料）：選手依報名順序分好隊、全部完成報到，
 * 工作人員可以直接開賽。選手用測試登入的帳號「團測01」「團測02」…，重跑會沿用同一批帳號。
 * 用法：pnpm --filter @funplanet/api exec tsx src/scripts/seedTeamEvent.ts [隊數=32] [每隊人數=3]
 */
if (env.isProduction && !env.demo) {
  console.error('正式環境不可產生測試資料');
  process.exit(1);
}

const teams = Number(process.argv[2] ?? 32);
const teamSize = Number(process.argv[3] ?? 3);
const players = teams * teamSize;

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
    name: `團體賽測試 ${teams} 隊`,
    venueId: venue.id,
    seasonId: season?.id ?? null,
    pointsRule: ruleSource?.pointsRule ?? null,
    startsAt: new Date(now.getTime() + 24 * 3600 * 1000),
    state: 'registration',
    format: 'team',
    formatOptions: {
      seeding: 'random',
      thirdPlaceMatch: true,
      swissRounds: 3,
      pointsToWin: 6,
      placings: 4,
      playoffSize: null,
      maxEntries: 1,
      teamSize,
      teamIndividualPoints: true,
      teamClubPoints: true,
    },
    // 團體賽的名額是隊伍數
    capacity: teams,
    entryFee: 1200,
  })
  .returning();

const userIds: number[] = [];
for (let i = 1; i <= players; i++) {
  const name = `團測${String(i).padStart(2, '0')}`;
  const user = await findOrCreateMember({ provider: 'dev', subject: name, name, email: null, picture: null });
  if (!user.profileCompletedAt) await db.update(users).set({ profileCompletedAt: now }).where(eq(users.id, user.id));
  await register(event!.id, user.id);
  await checkInByUser(event!.id, user.id, staff.id);
  userIds.push(user.id);
}

// 依報名順序每 teamSize 人一隊：第 1 隊是團測01～03，第 2 隊是團測04～06…
const rows = await db.select().from(entries).where(eq(entries.eventId, event!.id)).orderBy(entries.id);
const entryOf = new Map(rows.map((r) => [r.userId, r.id]));
for (let t = 0; t < teams; t++) {
  const squad = await createSquad(event!.id, `測試隊 ${String(t + 1).padStart(2, '0')}`);
  for (const userId of userIds.slice(t * teamSize, (t + 1) * teamSize)) await assignSquad(event!.id, entryOf.get(userId)!, squad.id);
}

const done = await db.select().from(entries).where(eq(entries.eventId, event!.id));
const confirmed = done.filter((r) => r.status === 'confirmed').length;
const waitlisted = done.filter((r) => r.status === 'waitlisted').length;
const checkedIn = done.filter((r) => r.checkedInAt !== null).length;
const squadded = done.filter((r) => r.squadId !== null).length;
console.log(
  `已建立「${event!.name}」（id ${event!.id}）：名額 ${teams} 隊、每隊 ${teamSize} 人，正取 ${confirmed}/${players} 人，候補 ${waitlisted} 人，` +
    `已報到 ${checkedIn} 人，分好 ${teams} 隊共 ${squadded} 人`,
);
await pool.end();
