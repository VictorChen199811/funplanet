import { betPayout, GAME_LABELS, isOwnerAccount, matchOdds, PODIUM_PICKS, settlePodium, splitSpend, type BetMarket, type BettingSummary, type DashboardPeriod, type EventBets, type PodiumMarket, type StaffBet, type StaffEventBets, type StaffRole, type WinRecord } from '@funplanet/shared';
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, sql } from 'drizzle-orm';
import { alias, unionAll } from 'drizzle-orm/pg-core';
import { db, type Executor, type Tx } from '../db/client.js';
import { entries, events, guardianships, matchBets, matches, podiumBets, users } from '../db/schema.js';
import { badRequest, forbidden, notFound } from '../http.js';
import { writeAudit } from './audit.js';
import { periodRange } from './dashboard.js';
import { entriesByIds, getEventRow, lockEvent } from './events.js';
import { readBetLimits, requireFeature } from './features.js';
import type { NotificationInput } from './notify.js';
import { applyPoints } from './rewards.js';

type EventRow = typeof events.$inferSelect;
type BetRow = typeof matchBets.$inferSelect;
type PodiumRow = typeof podiumBets.$inferSelect;
type MatchRow = typeof matches.$inferSelect;

const FORMATS: EventRow['format'][] = ['single_elimination', 'swiss', 'round_robin'];

/** 只開放戰鬥陀螺個人賽 */
const supports = (event: Pick<EventRow, 'game' | 'format'>) => event.game === 'beyblade' && FORMATS.includes(event.format);

/** 今天（台北時間）已下注、沒有退掉的點數；單場與前三名合計 */
async function usedToday(ex: Executor, userId: number): Promise<number> {
  let used = 0;
  for (const t of [matchBets, podiumBets]) {
    const [row] = await ex
      .select({ n: sql<number>`coalesce(sum(${t.amount}), 0)::int` })
      .from(t)
      .where(and(eq(t.userId, userId), ne(t.status, 'refunded'), sql`(${t.createdAt} at time zone 'Asia/Taipei')::date = (now() at time zone 'Asia/Taipei')::date`));
    used += row!.n;
  }
  return used;
}

/** 猜前三名：開始報到後開放，任何一場被裁判接手就截止。不公開名單的賽事等開賽後才開放，避免提早露出名單 */
const acceptsPodium = (event: EventRow, rows: Pick<MatchRow, 'bettingClosedAt'>[]) =>
  event.bettingEnabled &&
  supports(event) &&
  (event.state === 'running' || (event.state === 'check_in' && event.publicRoster)) &&
  rows.every((m) => m.bettingClosedAt === null);

/** 可以押的會員：開賽前是已報到的正取，開賽後是賽程上的選手；買命的人只列一次 */
async function podiumPlayers(ex: Executor, event: EventRow): Promise<{ userId: number; name: string }[]> {
  const inSchedule = sql`exists (select 1 from ${matches} where ${matches.eventId} = ${event.id} and ${entries.id} in (${matches.player1EntryId}, ${matches.player2EntryId}))`;
  return ex
    .selectDistinct({ userId: entries.userId, name: users.displayName })
    .from(entries)
    .innerJoin(users, eq(entries.userId, users.id))
    .where(and(eq(entries.eventId, event.id), eq(entries.status, 'confirmed'), event.state === 'check_in' ? isNotNull(entries.checkedInAt) : inSchedule))
    .orderBy(asc(entries.userId));
}

async function podiumMarket(event: EventRow, rows: MatchRow[], userId: number | null): Promise<PodiumMarket | null> {
  const open = acceptsPodium(event, rows);
  const bets = await db
    .select({ bet: podiumBets, name: users.displayName })
    .from(podiumBets)
    .innerJoin(users, eq(podiumBets.pickUserId, users.id))
    .where(eq(podiumBets.eventId, event.id))
    .orderBy(asc(podiumBets.id));
  const mine = bets.filter((b) => b.bet.userId === userId);
  const live = bets.filter((b) => b.bet.status !== 'refunded');
  if (!open && mine.length === 0 && (event.state !== 'running' || live.length === 0)) return null;
  const pools = new Map<number, { userId: number; name: string; pool: number }>();
  if (open) for (const p of await podiumPlayers(db, event)) pools.set(p.userId, { ...p, pool: 0 });
  for (const { bet, name } of live) {
    const p = pools.get(bet.pickUserId) ?? { userId: bet.pickUserId, name, pool: 0 };
    pools.set(bet.pickUserId, { ...p, pool: p.pool + bet.amount });
  }
  return {
    open,
    players: [...pools.values()],
    mine: mine.map(({ bet, name }) => ({ id: bet.id, userId: bet.pickUserId, name, amount: bet.amount, status: bet.status, payout: bet.payout })),
  };
}

/** 這位會員不能下注的原因；可以下注時回傳 null */
async function blockedReason(ex: Executor, userId: number): Promise<string | null> {
  const [child] = await ex
    .select({ id: guardianships.id })
    .from(guardianships)
    .where(and(eq(guardianships.childUserId, userId), isNull(guardianships.revokedAt)))
    .limit(1);
  return child ? '小孩帳號不能參加猜誰贏' : null;
}

/** 自己與自己管理的小孩 */
async function familyIds(ex: Executor, userId: number): Promise<Set<number>> {
  const kids = await ex
    .select({ id: guardianships.childUserId })
    .from(guardianships)
    .where(and(eq(guardianships.guardianUserId, userId), isNull(guardianships.revokedAt)));
  return new Set([userId, ...kids.map((k) => k.id)]);
}

const acceptsBets = (event: EventRow, m: typeof matches.$inferSelect) =>
  event.state === 'running' && event.bettingEnabled && supports(event) && !m.isBye && m.status === 'ready' && m.bettingClosedAt === null && m.player1EntryId !== null && m.player2EntryId !== null;

/** 在這場賽事之前、已結束的戰鬥陀螺個人賽戰績與前三名次數，場次不含輪空。不算進行中的賽事，賠率才不會因為更正比分而變動 */
async function winRecords(ex: Executor, event: EventRow, userIds: number[]): Promise<(userId: number | undefined) => WinRecord> {
  const none: WinRecord = { won: 0, played: 0, podiums: 0 };
  if (userIds.length === 0) return () => none;
  const past = and(inArray(entries.userId, userIds), eq(events.state, 'finished'), eq(events.game, 'beyblade'), inArray(events.format, FORMATS), lt(events.startsAt, event.startsAt));
  const games = await ex
    .select({ userId: entries.userId, played: sql<number>`count(*)::int`, won: sql<number>`(count(*) filter (where ${matches.winnerEntryId} = ${entries.id}))::int` })
    .from(entries)
    .innerJoin(events, eq(entries.eventId, events.id))
    .innerJoin(matches, and(eq(matches.eventId, events.id), sql`${entries.id} in (${matches.player1EntryId}, ${matches.player2EntryId})`))
    .where(and(past, eq(matches.isBye, false), isNotNull(matches.winnerEntryId)))
    .groupBy(entries.userId);
  const podiums = await ex
    .select({ userId: entries.userId, podiums: sql<number>`count(distinct ${entries.eventId})::int` })
    .from(entries)
    .innerJoin(events, eq(entries.eventId, events.id))
    .where(and(past, lte(entries.finalRank, 3)))
    .groupBy(entries.userId);
  const byUser = new Map<number, WinRecord>();
  for (const { userId, ...r } of [...games, ...podiums]) byUser.set(userId, { ...none, ...byUser.get(userId), ...r });
  return (userId) => byUser.get(userId ?? -1) ?? none;
}

export async function eventBets(eventId: number, userId: number | null): Promise<EventBets> {
  await requireFeature('betting');
  const event = await getEventRow(eventId);
  if (event.state === 'draft') throw notFound('找不到這場賽事');
  const [rows, bets, limits] = await Promise.all([
    db.select().from(matches).where(eq(matches.eventId, eventId)).orderBy(asc(matches.stage), asc(matches.round), asc(matches.bracket), asc(matches.slot)),
    db.select().from(matchBets).where(eq(matchBets.eventId, eventId)).orderBy(desc(matchBets.id)),
    readBetLimits(),
  ]);
  const people = new Map((await entriesByIds([...new Set(rows.flatMap((m) => [m.player1EntryId, m.player2EntryId]).filter((id) => id !== null))])).map((p) => [p.id, p] as const));
  const family = userId === null ? new Set<number>() : await familyIds(db, userId);

  const record = await winRecords(db, event, [...new Set([...people.values()].map((p) => p.userId))]);

  const markets: BetMarket[] = [];
  for (const m of rows) {
    const { player1EntryId: p1, player2EntryId: p2 } = m;
    if (p1 === null || p2 === null) continue;
    const here = bets.filter((b) => b.matchId === m.id);
    const pooled = here.filter((b) => b.status !== 'refunded' && b.player1EntryId === p1 && b.player2EntryId === p2);
    // 依 id 由新到舊：退點後重新下注時顯示新的那筆
    const mine = here.find((b) => b.userId === userId) ?? null;
    const open = acceptsBets(event, m);
    if (!open && !mine && (event.state !== 'running' || pooled.length === 0)) continue;
    const recordOf = (id: number) => record(people.get(id)?.userId);
    const side = (id: number, other: number) => ({
      entryId: id,
      name: people.get(id)?.name ?? '',
      pool: pooled.reduce((sum, b) => sum + (b.entryId === id ? b.amount : 0), 0),
      odds: matchOdds(recordOf(id), recordOf(other)),
      record: recordOf(id),
    });
    markets.push({
      matchId: m.id,
      open,
      own: [p1, p2].some((id) => family.has(people.get(id)?.userId ?? -1)),
      player1: side(p1, p2),
      player2: side(p2, p1),
      winnerEntryId: m.winnerEntryId,
      mine: mine && { id: mine.id, entryId: mine.entryId, amount: mine.amount, odds: mine.odds, status: mine.status, payout: mine.payout },
    });
  }

  const podium = await podiumMarket(event, rows, userId);
  if (userId === null) return { markets, podium, limits, viewer: null };
  const [user] = await db.select({ balance: users.pointBalance, bonus: users.bonusBalance, adult: users.adultConfirmedAt }).from(users).where(eq(users.id, userId));
  return {
    markets,
    podium,
    limits,
    viewer: { balance: user!.balance, bonusBalance: user!.bonus, usedToday: await usedToday(db, userId), needsAdult: user!.adult === null, blocked: await blockedReason(db, userId) },
  };
}

async function confirmAdult(tx: Tx, user: { id: number; adult: Date | null }, declared: boolean) {
  if (user.adult) return;
  if (!declared) throw badRequest('請先確認你已滿 18 歲');
  await tx.update(users).set({ adultConfirmedAt: new Date() }).where(eq(users.id, user.id));
}

/** 下注本金先扣獎勵點數，不夠再扣商城點數；兩種錢包各記一筆 */
async function takeStake(tx: Tx, userId: number, amount: number, refKey: string, reason: string, eventId: number): Promise<number> {
  const [user] = await tx.select({ shop: users.pointBalance, bonus: users.bonusBalance }).from(users).where(eq(users.id, userId)).for('update');
  const spend = splitSpend(amount, user!.bonus);
  if (spend.shop > user!.shop) throw badRequest(`點數不足，目前有點數 ${user!.shop} 點、獎勵點數 ${user!.bonus} 點`);
  if (spend.bonus > 0) await applyPoints(tx, { userId, delta: -spend.bonus, wallet: 'bonus', source: 'bet', refKey: `${refKey}:bonus`, reason, eventId });
  if (spend.shop > 0) await applyPoints(tx, { userId, delta: -spend.shop, source: 'bet', refKey, reason, eventId });
  return spend.bonus;
}

async function assertDailyLimit(tx: Tx, userId: number, amount: number, limit: number) {
  const used = await usedToday(tx, userId);
  if (used + amount > limit) throw badRequest(`每天最多投入 ${limit} 點，今天還能投入 ${Math.max(0, limit - used)} 點`);
}

export async function placeBet(userId: number, eventId: number, input: { matchId: number; entryId: number; amount: number; adult: boolean }): Promise<EventBets> {
  await db.transaction(async (tx) => {
    await requireFeature('betting', tx);
    // 鎖的順序和判分一致：賽事、場次、會員。共用鎖擋住同時結算或撤回賽程，但不擋其他人下注
    const [event] = await tx.select().from(events).where(eq(events.id, eventId)).for('share');
    if (!event || event.state === 'draft') throw notFound('找不到這場賽事');
    const [m] = await tx.select().from(matches).where(and(eq(matches.id, input.matchId), eq(matches.eventId, eventId))).for('update');
    if (!m) throw notFound('找不到這個場次');
    if (!acceptsBets(event, m)) throw badRequest('這場已經截止');
    const [user] = await tx.select({ id: users.id, adult: users.adultConfirmedAt }).from(users).where(eq(users.id, userId)).for('update');
    if (!user) throw notFound('找不到這位選手');

    if (input.entryId !== m.player1EntryId && input.entryId !== m.player2EntryId) throw badRequest('對戰組合已變更，請重新選擇');
    const blocked = await blockedReason(tx, userId);
    if (blocked) throw forbidden(blocked);
    const players = await entriesByIds([m.player1EntryId!, m.player2EntryId!], tx);
    const family = await familyIds(tx, userId);
    if (players.some((p) => family.has(p.userId))) throw forbidden('不能猜自己或自家小孩的場次');
    await confirmAdult(tx, user, input.adult);

    const [existing] = await tx
      .select({ id: matchBets.id })
      .from(matchBets)
      .where(and(eq(matchBets.matchId, m.id), eq(matchBets.userId, userId), eq(matchBets.status, 'open')));
    if (existing) throw badRequest('這場你已經猜過了，送出後不能更改');
    const limits = await readBetLimits(tx);
    if (input.amount > limits.betMatchLimit) throw badRequest(`每場最多投入 ${limits.betMatchLimit} 點`);
    await assertDailyLimit(tx, userId, input.amount, limits.betDailyLimit);

    const pick = players.find((p) => p.id === input.entryId)!;
    const opponent = players.find((p) => p.id !== input.entryId)!;
    const record = await winRecords(tx, event, [pick.userId, opponent.userId]);
    const odds = matchOdds(record(pick.userId), record(opponent.userId));
    const [bet] = await tx
      .insert(matchBets)
      .values({ eventId, matchId: m.id, userId, player1EntryId: m.player1EntryId!, player2EntryId: m.player2EntryId!, entryId: input.entryId, amount: input.amount, odds })
      .returning();
    const bonusAmount = await takeStake(tx, userId, input.amount, `bet:${bet!.id}:stake`, `「${event.name}」猜 ${pick.name} 獲勝`, eventId);
    if (bonusAmount > 0) await tx.update(matchBets).set({ bonusAmount }).where(eq(matchBets.id, bet!.id));
  });
  return eventBets(eventId, userId);
}

/** 猜前三名：參賽者也能押（包括押自己）。一次押一位，每人最多押 3 位，合計不超過每場上限 */
export async function placePodiumBet(userId: number, eventId: number, input: { userId: number; amount: number; adult: boolean }): Promise<EventBets> {
  await db.transaction(async (tx) => {
    await requireFeature('betting', tx);
    // 共用鎖擋住同時開賽、接手第一場與結算
    const [event] = await tx.select().from(events).where(eq(events.id, eventId)).for('share');
    if (!event || event.state === 'draft') throw notFound('找不到這場賽事');
    const rows = await tx.select({ bettingClosedAt: matches.bettingClosedAt }).from(matches).where(eq(matches.eventId, eventId));
    if (!acceptsPodium(event, rows)) throw badRequest('這場目前不能猜前三名');
    const [user] = await tx.select({ id: users.id, adult: users.adultConfirmedAt }).from(users).where(eq(users.id, userId)).for('update');
    if (!user) throw notFound('找不到這位選手');
    const blocked = await blockedReason(tx, userId);
    if (blocked) throw forbidden(blocked);
    const pick = (await podiumPlayers(tx, event)).find((p) => p.userId === input.userId);
    if (!pick) throw badRequest('這位選手目前不在參賽名單，請重新選擇');
    await confirmAdult(tx, user, input.adult);

    const mine = await tx
      .select()
      .from(podiumBets)
      .where(and(eq(podiumBets.eventId, eventId), eq(podiumBets.userId, userId), eq(podiumBets.status, 'open')));
    if (mine.some((b) => b.pickUserId === pick.userId)) throw badRequest('你已經猜過這位選手，送出後不能更改');
    if (mine.length >= PODIUM_PICKS) throw badRequest(`每場最多猜 ${PODIUM_PICKS} 位進前三名`);
    const limits = await readBetLimits(tx);
    const staked = mine.reduce((sum, b) => sum + b.amount, 0);
    if (staked + input.amount > limits.betMatchLimit) throw badRequest(`猜前三名合計最多投入 ${limits.betMatchLimit} 點，還能投入 ${Math.max(0, limits.betMatchLimit - staked)} 點`);
    await assertDailyLimit(tx, userId, input.amount, limits.betDailyLimit);

    const [bet] = await tx.insert(podiumBets).values({ eventId, userId, pickUserId: pick.userId, amount: input.amount }).returning();
    const bonusAmount = await takeStake(tx, userId, input.amount, `podium:${bet!.id}:stake`, `「${event.name}」猜 ${pick.name} 進前三名`, eventId);
    if (bonusAmount > 0) await tx.update(podiumBets).set({ bonusAmount }).where(eq(podiumBets.id, bet!.id));
  });
  return eventBets(eventId, userId);
}

/** 照會員 id 順序鎖住，避免和其他同時發點的交易互相等待 */
async function lockBettors(tx: Tx, bets: { userId: number }[]) {
  const ids = [...new Set(bets.map((b) => b.userId))];
  if (ids.length) await tx.select({ id: users.id }).from(users).where(inArray(users.id, ids)).orderBy(asc(users.id)).for('update');
}

async function closeBet(tx: Tx, event: Pick<EventRow, 'id' | 'name'>, bet: BetRow | PodiumRow, status: 'won' | 'lost' | 'refunded', payout: number, why: string) {
  const podium = 'pickUserId' in bet;
  const table = podium ? podiumBets : matchBets;
  await tx.update(table).set({ status, payout, settledAt: new Date() }).where(eq(table.id, bet.id));
  if (payout === 0) return;
  const key = `${podium ? 'podium' : 'bet'}:${bet.id}`;
  // 本金照下注時扣的錢包退回；猜中多拿的部分才發成獎勵點數，不能兌換實體商品
  const stake = Math.min(bet.amount, payout);
  const bonus = Math.min(bet.bonusAmount, stake);
  const back = status === 'won' ? { source: 'bet_payout' as const, tag: 'payout', why: `${why}，退回本金` } : { source: 'bet_refund' as const, tag: 'refund', why };
  const reason = `「${event.name}」${back.why}`;
  if (bonus > 0) await applyPoints(tx, { userId: bet.userId, delta: bonus, wallet: 'bonus', source: back.source, refKey: `${key}:${back.tag}:bonus`, reason, eventId: event.id });
  if (stake - bonus > 0) await applyPoints(tx, { userId: bet.userId, delta: stake - bonus, source: back.source, refKey: `${key}:${back.tag}`, reason, eventId: event.id });
  if (payout > stake) {
    await applyPoints(tx, { userId: bet.userId, delta: payout - stake, wallet: 'bonus', source: 'bet_payout', refKey: `${key}:payout:win`, reason: `「${event.name}」${why}，獎勵點數`, eventId: event.id });
  }
}

/** 對戰組合變了（更正前一場、換人、撤回賽程）的下注一律退點；呼叫前要已經鎖住賽事 */
export async function refundChangedBets(tx: Tx, event: Pick<EventRow, 'id' | 'name'>) {
  const rows = await tx
    .select({ bet: matchBets, p1: matches.player1EntryId, p2: matches.player2EntryId })
    .from(matchBets)
    .leftJoin(matches, eq(matchBets.matchId, matches.id))
    .where(and(eq(matchBets.eventId, event.id), eq(matchBets.status, 'open')))
    .orderBy(asc(matchBets.id));
  const changed = rows.filter((r) => r.p1 !== r.bet.player1EntryId || r.p2 !== r.bet.player2EntryId).map((r) => r.bet);
  await lockBettors(tx, changed);
  for (const bet of changed) await closeBet(tx, event, bet, 'refunded', bet.amount, '對戰組合變更，退回投入點數');
}

const openPodiumBets = (tx: Tx, eventId: number) =>
  tx
    .select()
    .from(podiumBets)
    .where(and(eq(podiumBets.eventId, eventId), eq(podiumBets.status, 'open')))
    .orderBy(asc(podiumBets.id));

/** 開賽或賽程名單變動後，押的選手沒上場就退點；呼叫前要已經鎖住賽事 */
export async function refundInvalidPodium(tx: Tx, eventId: number) {
  const bets = await openPodiumBets(tx, eventId);
  if (bets.length === 0) return;
  const event = await getEventRow(eventId, tx);
  const playing = new Set((await podiumPlayers(tx, event)).map((p) => p.userId));
  const missing = bets.filter((b) => !playing.has(b.pickUserId));
  await lockBettors(tx, missing);
  for (const bet of missing) await closeBet(tx, event, bet, 'refunded', bet.amount, '猜的選手沒有上場，退回投入點數');
}

/** 賽事取消或退回草稿：前三名下注全數退點 */
export async function refundAllPodium(tx: Tx, event: Pick<EventRow, 'id' | 'name'>, why: string) {
  const bets = await openPodiumBets(tx, event.id);
  await lockBettors(tx, bets);
  for (const bet of bets) await closeBet(tx, event, bet, 'refunded', bet.amount, why);
}

/** 還有沒結算的前三名下注 */
export async function hasOpenPodium(tx: Tx, eventId: number): Promise<boolean> {
  return (await openPodiumBets(tx, eventId)).length > 0;
}

/** 完賽結算：此後勝負不能再改，才派彩 */
export async function settleEventBets(tx: Tx, event: Pick<EventRow, 'id' | 'name'>): Promise<NotificationInput[]> {
  await refundChangedBets(tx, event);
  const podium = await openPodiumBets(tx, event.id);
  const rows = await tx
    .select({ bet: matchBets, winner: matches.winnerEntryId })
    .from(matchBets)
    .innerJoin(matches, eq(matchBets.matchId, matches.id))
    .where(and(eq(matchBets.eventId, event.id), eq(matchBets.status, 'open')))
    .orderBy(asc(matchBets.id));
  await lockBettors(tx, [...rows.map((r) => r.bet), ...podium]);
  const totals = new Map<number, { count: number; staked: number; back: number; bonus: number }>();
  const tally = (bet: { userId: number; amount: number }, payout: number) => {
    const t = totals.get(bet.userId) ?? { count: 0, staked: 0, back: 0, bonus: 0 };
    const stake = Math.min(bet.amount, payout);
    totals.set(bet.userId, { count: t.count + 1, staked: t.staked + bet.amount, back: t.back + stake, bonus: t.bonus + payout - stake });
  };
  for (const { bet, winner } of rows) {
    const won = bet.entryId === winner;
    const payout = won ? betPayout(bet.amount, bet.odds!) : 0;
    await closeBet(tx, event, bet, won ? 'won' : 'lost', payout, '猜中');
    tally(bet, payout);
  }
  if (podium.length) {
    const placed = await tx
      .select({ userId: entries.userId })
      .from(entries)
      .where(and(eq(entries.eventId, event.id), lte(entries.finalRank, 3)));
    for (const { bet, status, payout } of settlePodium(podium, new Set(placed.map((p) => p.userId)))) {
      await closeBet(tx, event, bet, status, payout, '猜中前三名');
      tally(bet, payout);
    }
  }
  return [...totals].map(([userId, t]) => ({
    userId,
    title: '猜誰贏已結算',
    body:
      `「${event.name}」你猜了 ${t.count} 筆，共投入 ${t.staked} 點，` +
      (t.back > 0 ? `退回本金 ${t.back} 點，另得獎勵點數 ${t.bonus} 點。獎勵點數可以再猜誰贏或兌換數位裝飾，不能兌換實體商品。` : '沒有猜中。'),
    eventId: event.id,
  }));
}

/* ---------- 後台 ---------- */

export async function staffEventBets(eventId: number): Promise<StaffEventBets> {
  const event = await getEventRow(eventId);
  const rows = await db
    .select({ bet: matchBets, memberNo: users.memberNo, userName: users.displayName })
    .from(matchBets)
    .innerJoin(users, eq(matchBets.userId, users.id))
    .where(eq(matchBets.eventId, eventId))
    .orderBy(desc(matchBets.id));
  const picks = alias(users, 'picks');
  const podium = await db
    .select({ bet: podiumBets, memberNo: users.memberNo, userName: users.displayName, pick: picks.displayName })
    .from(podiumBets)
    .innerJoin(users, eq(podiumBets.userId, users.id))
    .innerJoin(picks, eq(podiumBets.pickUserId, picks.id))
    .where(eq(podiumBets.eventId, eventId));
  const names = new Map((await entriesByIds([...new Set(rows.flatMap((r) => [r.bet.player1EntryId, r.bet.player2EntryId]))])).map((p) => [p.id, p.name] as const));
  const nameOf = (entryId: number) => names.get(entryId) ?? '已取消報名的選手';
  const common = (r: { bet: BetRow | PodiumRow; memberNo: string; userName: string }) => ({
    id: r.bet.id,
    userId: r.bet.userId,
    memberNo: r.memberNo,
    userName: r.userName,
    amount: r.bet.amount,
    status: r.bet.status,
    payout: r.bet.payout,
    createdAt: r.bet.createdAt.toISOString(),
  });
  const bets: StaffBet[] = [
    ...rows.map((r) => ({
      ...common(r),
      kind: 'match' as const,
      matchId: r.bet.matchId,
      player1: nameOf(r.bet.player1EntryId),
      player2: nameOf(r.bet.player2EntryId),
      pick: nameOf(r.bet.entryId),
      odds: r.bet.odds,
    })),
    ...podium.map((r) => ({ ...common(r), kind: 'podium' as const, matchId: null, player1: null, player2: null, pick: r.pick, odds: null })),
  ];
  return {
    enabled: event.bettingEnabled,
    supported: supports(event),
    bets: bets.sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  };
}

/** 單場與前三名合計的下注統計，依下注時間；退點的下注只計入 refunded */
export async function bettingSummary(period: DashboardPeriod, now = new Date()): Promise<BettingSummary> {
  const { from, to, seasonName } = await periodRange(period, now);
  const pick = (t: typeof matchBets | typeof podiumBets) =>
    db
      .select({ eventId: t.eventId, userId: t.userId, amount: t.amount, status: t.status, payout: t.payout })
      .from(t)
      .where(and(gte(t.createdAt, from), lt(t.createdAt, to)));
  const b = unionAll(pick(matchBets), pick(podiumBets)).as('b');
  const live = sql`${b.status} <> 'refunded'`;
  const settled = sql`${b.status} in ('won', 'lost')`;
  const won = sql`${b.status} = 'won'`;
  const sum = (value: unknown, where: unknown) => sql<number>`coalesce(sum(${value}) filter (where ${where}), 0)::int`;
  const count = (where: unknown) => sql<number>`(count(*) filter (where ${where}))::int`;
  const bettors = sql<number>`(count(distinct ${b.userId}) filter (where ${live}))::int`;
  const staked = sum(b.amount, live);
  const payout = sum(b.payout, won);
  const open = sum(b.amount, sql`${b.status} = 'open'`);
  const net = sql<number>`(${payout} - ${sum(b.amount, settled)})::int`;

  const [total] = await db
    .select({ count: count(live), bettors, staked, payout, profit: sql<number>`(${payout} - ${sum(b.amount, won)})::int`, open, refunded: sum(b.amount, sql`${b.status} = 'refunded'`) })
    .from(b);
  const members = await db
    .select({ id: users.id, name: users.displayName, memberNo: users.memberNo, staked, payout, net, won: count(won), settled: count(settled) })
    .from(b)
    .innerJoin(users, eq(b.userId, users.id))
    .where(live)
    .groupBy(users.id)
    .orderBy(desc(net), desc(staked), asc(users.id));
  const byEvent = await db
    .select({ id: events.id, name: events.name, startsAt: events.startsAt, bettors, staked, payout, open })
    .from(b)
    .innerJoin(events, eq(b.eventId, events.id))
    .where(live)
    .groupBy(events.id)
    .orderBy(desc(events.startsAt), desc(events.id));
  return {
    period,
    seasonName,
    from: from.toISOString(),
    to: to.toISOString(),
    ...total!,
    members,
    events: byEvent.map((e) => ({ ...e, startsAt: e.startsAt.toISOString() })),
  };
}

export async function setEventBetting(staff: { id: number; username: string; role: StaffRole }, eventId: number, enabled: boolean): Promise<StaffEventBets> {
  await db.transaction(async (tx) => {
    const event = await lockEvent(tx, eventId);
    if (event.state === 'finished' || event.state === 'cancelled') throw badRequest('已結束或已取消的賽事無法修改');
    if (enabled && !supports(event)) throw badRequest(`只有${GAME_LABELS.beyblade}個人賽可以開放猜誰贏`);
    // 指定冠亞戰對手只有站長知道，對其他管理員不說明原因
    if (enabled && event.finalPair) throw badRequest(isOwnerAccount(staff) ? '這場已指定冠亞戰對手，不能開放猜誰贏' : '這場不能開放猜誰贏，請洽站長');
    if (event.bettingEnabled === enabled) return;
    await tx.update(events).set({ bettingEnabled: enabled }).where(eq(events.id, eventId));
    await writeAudit(tx, {
      staffId: staff.id,
      action: 'event.betting',
      entityType: 'event',
      entityId: String(eventId),
      summary: `${enabled ? '開放' : '關閉'}「${event.name}」猜誰贏`,
      payload: { enabled },
    });
  });
  return staffEventBets(eventId);
}
