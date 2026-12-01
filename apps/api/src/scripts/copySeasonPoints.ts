/**
 * 把某賽季的積分複製一份加到另一個賽季（來源賽季的資料不動）。
 *
 * 做法是在目標賽季補「手動加減分」：
 * - 個人積分（有戰隊的會一併計入戰隊）→ season_point_adjustments
 * - 只計戰隊的積分（團體賽關掉個人積分、戰隊積分調整）→ team_point_adjustments
 *
 * 預設只試算、不寫入；確認無誤後加 --apply 才會寫入。
 * 每筆的原因都帶有同一個標記，重複執行會被擋下，不會加兩次。
 *
 * 用法：
 *   pnpm --filter @funplanet/api points:copy --from <來源賽季ID> --to <目標賽季ID> [--event <賽事ID>] [--user <選手ID>] [--staff <工作人員帳號>] [--apply]
 */
import { GAMES, type Game } from '@funplanet/shared';
import { and, eq, like } from 'drizzle-orm';
import { db, pool } from '../db/client.js';
import { events, seasonPointAdjustments, seasons, staffAccounts, teamPointAdjustments, teams, users } from '../db/schema.js';
import { seasonResults } from '../services/seasonResults.js';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
function intArg(name: string): number | undefined {
  const v = arg(name);
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) fail(`--${name} 必須是正整數`);
  return n;
}
function fail(msg: string): never {
  console.error(msg);
  console.error('用法：points:copy --from <來源賽季ID> --to <目標賽季ID> [--event <賽事ID>] [--user <選手ID>] [--staff <帳號>] [--apply]');
  process.exit(1);
}

const fromId = intArg('from') ?? fail('缺少 --from');
const toId = intArg('to') ?? fail('缺少 --to');
const eventId = intArg('event');
const userId = intArg('user');
const staffName = arg('staff');
const apply = process.argv.includes('--apply');
const gameArg = arg('game');
if (fromId === toId) fail('來源與目標賽季不能相同');
if (gameArg && !GAMES.includes(gameArg as Game)) fail(`--game 只能是 ${GAMES.join(', ')}`);

const [from] = await db.select().from(seasons).where(eq(seasons.id, fromId));
const [to] = await db.select().from(seasons).where(eq(seasons.id, toId));
if (!from) fail(`找不到來源賽季 ${fromId}`);
if (!to) fail(`找不到目標賽季 ${toId}`);

let game: Game = (gameArg as Game | undefined) ?? 'beyblade';
if (eventId) {
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  if (!event) fail(`找不到賽事 ${eventId}`);
  if (event.seasonId !== fromId) fail(`賽事 ${eventId}「${event.name}」不屬於來源賽季 ${fromId}（它在賽季 ${event.seasonId}）`);
  if (event.state !== 'finished') fail(`賽事 ${eventId}「${event.name}」還沒結束，沒有可複製的積分`);
  game = event.game;
  console.log(`賽事：#${event.id} ${event.name}（${event.game}）`);
}
if (userId) {
  const [user] = await db.select({ id: users.id, name: users.displayName }).from(users).where(eq(users.id, userId));
  if (!user) fail(`找不到選手 ${userId}`);
  console.log(`選手：#${user.id} ${user.name}`);
}

const staff = staffName
  ? (await db.select().from(staffAccounts).where(eq(staffAccounts.username, staffName)))[0]
  : (await db.select().from(staffAccounts).where(and(eq(staffAccounts.role, 'admin'), eq(staffAccounts.active, true))).orderBy(staffAccounts.id))[0];
if (!staff) fail(staffName ? `找不到工作人員帳號 ${staffName}` : '找不到可用的管理員帳號，請用 --staff 指定');

console.log(`來源：#${from.id} ${from.name} → 目標：#${to.id} ${to.name}（${game}）`);
console.log(`登記人：${staff.username}`);

const marker = `[copy:${fromId}→${toId}${eventId ? `:event${eventId}` : ''}${userId ? `:user${userId}` : ''}:${game}]`;
const reason = `${from.name}${eventId ? ` 賽事#${eventId}` : ''}積分併入 ${marker}`;

const results = (await seasonResults({ seasonId: fromId, game })).filter((r) => {
  if (eventId && r.eventId !== eventId) return false;
  if (userId && r.userId !== userId) return false;
  return r.points !== 0;
});

// 個人積分（kind event / adjustment）依選手＋戰隊合併；只計戰隊的（club / team）依戰隊合併
const playerRows = new Map<string, { userId: number; teamId: number | null; delta: number }>();
const teamRows = new Map<number, number>();
for (const r of results) {
  if (r.kind === 'team' || r.kind === 'club') {
    if (userId && r.kind === 'team') continue; // 戰隊積分調整不屬於任何選手
    if (r.teamId !== null) teamRows.set(r.teamId, (teamRows.get(r.teamId) ?? 0) + r.points);
    continue;
  }
  const key = `${r.userId}:${r.teamId ?? ''}`;
  const row = playerRows.get(key) ?? { userId: r.userId, teamId: r.teamId, delta: 0 };
  row.delta += r.points;
  playerRows.set(key, row);
}
const players = [...playerRows.values()].filter((r) => r.delta !== 0).sort((a, b) => b.delta - a.delta);
const teamList = [...teamRows.entries()].filter(([, d]) => d !== 0).sort((a, b) => b[1] - a[1]);

const names = new Map((await db.select({ id: users.id, name: users.displayName }).from(users)).map((u) => [u.id, u.name] as const));
const teamNames = new Map((await db.select({ id: teams.id, name: teams.name }).from(teams)).map((t) => [t.id, t.name] as const));

console.log(`\n個人積分（${players.length} 筆，有戰隊的同時計入戰隊）`);
for (const p of players) {
  console.log(`  #${p.userId} ${names.get(p.userId) ?? '?'}${p.teamId ? `（${teamNames.get(p.teamId) ?? `戰隊#${p.teamId}`}）` : ''}：${p.delta > 0 ? '+' : ''}${p.delta}`);
}
console.log(`\n只計戰隊的積分（${teamList.length} 筆）`);
for (const [teamId, delta] of teamList) console.log(`  ${teamNames.get(teamId) ?? `戰隊#${teamId}`}：${delta > 0 ? '+' : ''}${delta}`);
console.log(`\n原因：${reason}`);

const already =
  (await db.select({ id: seasonPointAdjustments.id }).from(seasonPointAdjustments).where(and(eq(seasonPointAdjustments.seasonId, toId), like(seasonPointAdjustments.reason, `%${marker}%`)))).length +
  (await db.select({ id: teamPointAdjustments.id }).from(teamPointAdjustments).where(and(eq(teamPointAdjustments.seasonId, toId), like(teamPointAdjustments.reason, `%${marker}%`)))).length;
if (already > 0) {
  console.error(`\n目標賽季已經有 ${already} 筆帶 ${marker} 的調整，看起來已經複製過了，不再寫入。`);
  await pool.end();
  process.exit(1);
}

if (!apply) {
  console.log('\n以上為試算，沒有寫入。確認無誤後加 --apply 再執行一次。');
  await pool.end();
  process.exit(0);
}

if (players.length === 0 && teamList.length === 0) {
  console.log('\n沒有可複製的積分。');
  await pool.end();
  process.exit(0);
}

await db.transaction(async (tx) => {
  if (players.length > 0) {
    await tx.insert(seasonPointAdjustments).values(
      players.map((p) => ({ seasonId: toId, userId: p.userId, teamId: p.teamId, game, delta: p.delta, reason, createdByStaffId: staff.id })),
    );
  }
  if (teamList.length > 0) {
    await tx.insert(teamPointAdjustments).values(
      teamList.map(([teamId, delta]) => ({ seasonId: toId, teamId, game, delta, reason, createdByStaffId: staff.id })),
    );
  }
});
console.log(`\n已寫入：個人 ${players.length} 筆、戰隊 ${teamList.length} 筆到「${to.name}」。`);
await pool.end();
