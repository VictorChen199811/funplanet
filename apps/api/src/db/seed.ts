import { FINISH_TYPES } from '@funplanet/shared';
import { eq, sql } from 'drizzle-orm';
import { hashPassword } from '../auth/crypto.js';
import { env } from '../env.js';
import { checkInByUser, register } from '../services/entries.js';
import { addScore, completeMatch, finishEvent, startEvent, takeMatch } from '../services/matches.js';
import { formatMemberNo } from '../services/members.js';
import { db, pool } from './client.js';
import { runMigrations } from './migrations.js';
import { events, matches, oauthAccounts, seasons, staffAccounts, teams, users, venues } from './schema.js';

const DEV_PASSWORD = 'funplanet-dev';

/** 空庫才寫入 Demo 種子。回傳是否有新建資料。 */
export async function seedDemoData(options: { reset?: boolean } = {}): Promise<boolean> {
  if (env.isProduction && !env.demo) throw new Error('正式環境不可執行種子資料');
  if (options.reset) {
    await db.execute(
      sql`truncate site_notice, point_ledger, redemptions, products, missions, audit_logs, team_point_adjustments, season_point_adjustments, notifications, push_subscriptions, scores, matches, entries, event_photos, events, sessions, oauth_accounts, users, teams, seasons, staff_accounts, venues restart identity cascade`,
    );
  }
  const [{ count }] = (await db.execute<{ count: number }>(sql`select count(*)::int as count from venues`)).rows as [{ count: number }];
  if (count > 0) return false;

  await db.insert(venues).values([{ id: 'home', name: 'FUNPLANET', address: '', sort: 1 }]);

  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - 8 * 3600 * 1000);
  const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1) - 8 * 3600 * 1000 - 1000);

  const [season] = await db
    .insert(seasons)
    .values({
      name: '星環賽季',
      startsAt: monthStart,
      endsAt: monthEnd,
      announcement: '每場賽事依完賽人數套用對應檔的名次積分：20 人以下冠軍 3／亞軍 1；21–40 人冠軍 5／亞軍 3／季軍 2；41 人以上冠軍 10／亞軍 5／季軍 3。戰隊積分為隊員得分總和。',
      qualifiers: { individual: 6, team: 4 },
      pointsRule: {
        bands: [
          { maxParticipants: 20, table: [3, 1] },
          { maxParticipants: 40, table: [5, 3, 2] },
          { maxParticipants: null, table: [10, 5, 3] },
        ],
      },
    })
    .returning();

  const staffRows = await db
    .insert(staffAccounts)
    .values(
      await Promise.all(
        [
          { username: 'admin', displayName: '站長', role: 'admin' as const },
          { username: 'staff', displayName: '櫃台', role: 'staff' as const },
          { username: 'referee', displayName: '阿哲裁判', role: 'referee' as const },
        ].map(async (s) => ({ ...s, passwordHash: await hashPassword(DEV_PASSWORD), mustChangePassword: false })),
      ),
    )
    .returning();
  const referee = staffRows.find((s) => s.role === 'referee')!;

  const teamRows = await db
    .insert(teams)
    .values([
      { name: '軌道貓', venueId: 'home' },
      { name: '近日點', venueId: 'home' },
      { name: '彗尾', venueId: 'home' },
    ])
    .returning();

  const names = [
    '阿光', 'Mika', '小旋', '鐵柱', 'Yuki', '凱文', '星野', '小豆', 'Rex', '阿傑',
    '奶茶', 'Leo', '豆花', 'Kai', '小晴', '阿翔', 'Nana', '老K', '小米', 'Jay',
    '安安', 'Tomo', '肉圓', '阿寶', 'Ivy', '小凱', 'Sora', '布丁',
  ];

  const playerRows: (typeof users.$inferSelect)[] = [];
  for (const [i, name] of names.entries()) {
    const team = i % 3 === 2 ? null : teamRows[i % teamRows.length]!;
    const [{ next }] = (await db.execute<{ next: number }>(sql`select nextval(pg_get_serial_sequence('users', 'id'))::int as next`)).rows as [{ next: number }];
    const [user] = await db
      .insert(users)
      .values({ id: next, memberNo: formatMemberNo(next), displayName: name, teamId: team?.id ?? null, profileCompletedAt: new Date() })
      .returning();
    await db.insert(oauthAccounts).values({ provider: 'dev', subject: name, userId: user!.id });
    playerRows.push(user!);
  }
  for (const team of teamRows) {
    const captain = playerRows.find((p) => p.teamId === team.id);
    if (captain) await db.update(teams).set({ captainUserId: captain.id }).where(eq(teams.id, team.id));
  }

  function atTaipei(dayOffset: number, hhmm: string): Date {
    const base = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(new Date(now.getTime() + dayOffset * 86400000));
    return new Date(`${base}T${hhmm}:00+08:00`);
  }

  const baseOptions = { seeding: 'random' as const, thirdPlaceMatch: true, swissRounds: 3, pointsToWin: 4, placings: null, playoffSize: null, maxEntries: 1 };

  async function createEvent(values: Partial<typeof events.$inferInsert> & { name: string; venueId: string; startsAt: Date }) {
    const [row] = await db
      .insert(events)
      .values({ seasonId: season!.id, capacity: 16, entryFee: 200, format: 'single_elimination', formatOptions: baseOptions, state: 'registration', ...values })
      .returning();
    return row!;
  }

  async function fill(eventId: number, players: typeof playerRows, checkIn: boolean) {
    for (const p of players) {
      await register(eventId, p.id);
      if (checkIn) await checkInByUser(eventId, p.id, staffRows[1]!.id);
    }
  }

  let rngState = 42;
  const rand = () => {
    rngState = (rngState * 1103515245 + 12345) % 2147483648;
    return rngState / 2147483648;
  };

  async function playOut(eventId: number, limit = Infinity) {
    let played = 0;
    for (;;) {
      const open = await db.select().from(matches).where(eq(matches.eventId, eventId));
      const next = open.find((m) => m.status === 'ready');
      if (!next || played >= limit) return;
      await takeMatch(next.id, referee);
      let s1 = 0;
      let s2 = 0;
      while (Math.max(s1, s2) < 4 || s1 === s2) {
        const toFirst = rand() < 0.55;
        const finish = FINISH_TYPES[Math.floor(rand() * FINISH_TYPES.length)]!;
        const pts = { spin: 1, over: 2, burst: 2, xtreme: 3 }[finish];
        if (toFirst) s1 += pts;
        else s2 += pts;
        await addScore(next.id, referee, toFirst ? next.player1EntryId! : next.player2EntryId!, finish);
      }
      await completeMatch(next.id, referee);
      played++;
    }
  }

  const finished = [
    { name: '星環開幕戰', venueId: 'home', day: -3, players: playerRows.slice(0, 14), format: 'single_elimination' as const },
    { name: '週末瑞士輪', venueId: 'home', day: -2, players: playerRows.slice(4, 20), format: 'swiss' as const },
    { name: '週三練習賽', venueId: 'home', day: -1, players: playerRows.slice(16, 28), format: 'single_elimination' as const },
  ];
  for (const f of finished) {
    const event = await createEvent({ name: f.name, venueId: f.venueId, startsAt: atTaipei(f.day, '19:30'), format: f.format });
    await fill(event.id, f.players, true);
    await startEvent(event.id);
    await playOut(event.id);
    await finishEvent(event.id);
  }

  const live = await createEvent({ name: '晚場空力賽 A', venueId: 'home', startsAt: atTaipei(0, '19:30') });
  await fill(live.id, playerRows.slice(0, 12), true);
  await startEvent(live.id);
  await playOut(live.id, 5);

  const open = await createEvent({ name: '晚場空力賽 B', venueId: 'home', startsAt: atTaipei(0, '21:00') });
  await fill(open.id, playerRows.slice(6, 22), false);
  await fill(open.id, playerRows.slice(22, 25), false);

  await createEvent({ name: '新手友誼賽', venueId: 'home', startsAt: atTaipei(1, '19:30'), capacity: 24, entryFee: 150 });
  await createEvent({ name: '六人循環賽', venueId: 'home', startsAt: atTaipei(0, '20:00'), capacity: 6, format: 'round_robin' });
  await createEvent({
    name: '週末公開賽',
    venueId: 'home',
    startsAt: atTaipei(3, '14:00'),
    capacity: 32,
    entryFee: 300,
    prizes: [{ name: '新品陀螺' }, { name: '新品陀螺' }, { name: '新品陀螺' }],
  });

  return true;
}

async function main() {
  if (env.isProduction && !env.demo) {
    console.error('正式環境不可執行種子資料');
    process.exit(1);
  }
  await runMigrations(db);
  const seeded = await seedDemoData({ reset: process.argv.includes('--reset') });
  if (!seeded) {
    console.log('資料庫已有資料，略過。要重建請執行 pnpm db:seed -- --reset');
  } else {
    console.log('種子資料已建立');
    console.log(`工作人員帳號：admin / staff / referee，密碼皆為 ${DEV_PASSWORD}`);
    console.log('選手可用測試登入，輸入任一名稱即可，例如「阿光」');
  }
  await pool.end();
}

if (process.argv[1]?.includes('db/seed')) {
  await main();
}
