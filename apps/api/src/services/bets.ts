import { GAME_LABELS, isOwnerAccount, settleBets, type BetMarket, type EventBets, type StaffEventBets, type StaffRole } from '@funplanet/shared';
import { and, asc, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { db, type Executor, type Tx } from '../db/client.js';
import { entries, events, guardianships, matchBets, matches, oauthAccounts, staffAccounts, users } from '../db/schema.js';
import { badRequest, forbidden, notFound } from '../http.js';
import { writeAudit } from './audit.js';
import { entriesByIds, getEventRow, lockEvent } from './events.js';
import { readBetLimits, requireFeature } from './features.js';
import type { NotificationInput } from './notify.js';
import { applyPoints } from './rewards.js';

type EventRow = typeof events.$inferSelect;
type BetRow = typeof matchBets.$inferSelect;

const FORMATS: EventRow['format'][] = ['single_elimination', 'swiss', 'round_robin'];

/** 只開放戰鬥陀螺個人賽 */
const supports = (event: Pick<EventRow, 'game' | 'format'>) => event.game === 'beyblade' && FORMATS.includes(event.format);

/** 今天（台北時間）已下注、沒有退掉的點數 */
async function usedToday(ex: Executor, userId: number): Promise<number> {
  const [row] = await ex
    .select({ n: sql<number>`coalesce(sum(${matchBets.amount}), 0)::int` })
    .from(matchBets)
    .where(
      and(
        eq(matchBets.userId, userId),
        ne(matchBets.status, 'refunded'),
        sql`(${matchBets.createdAt} at time zone 'Asia/Taipei')::date = (now() at time zone 'Asia/Taipei')::date`,
      ),
    );
  return row!.n;
}

/** 這位會員不能下注的原因；可以下注時回傳 null */
async function blockedReason(ex: Executor, userId: number): Promise<string | null> {
  const [child] = await ex
    .select({ id: guardianships.id })
    .from(guardianships)
    .where(and(eq(guardianships.childUserId, userId), isNull(guardianships.revokedAt)))
    .limit(1);
  if (child) return '小孩帳號不能下注';
  const [staff] = await ex
    .select({ id: staffAccounts.id })
    .from(staffAccounts)
    .innerJoin(oauthAccounts, and(eq(oauthAccounts.provider, 'google'), eq(oauthAccounts.subject, staffAccounts.googleSub)))
    .where(and(eq(oauthAccounts.userId, userId), eq(staffAccounts.active, true), isNull(staffAccounts.deletedAt)))
    .limit(1);
  if (staff) return '工作人員不能下注';
  const [played] = await ex
    .select({ id: entries.id })
    .from(entries)
    .innerJoin(events, eq(entries.eventId, events.id))
    .where(and(eq(entries.userId, userId), eq(entries.status, 'confirmed'), eq(events.state, 'finished')))
    .limit(1);
  return played ? null : '至少參加過一場已結束的賽事才能下注';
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
    const side = (id: number) => ({
      entryId: id,
      name: people.get(id)?.name ?? '',
      pool: pooled.reduce((sum, b) => sum + (b.entryId === id ? b.amount : 0), 0),
    });
    markets.push({
      matchId: m.id,
      open,
      own: [p1, p2].some((id) => family.has(people.get(id)?.userId ?? -1)),
      player1: side(p1),
      player2: side(p2),
      winnerEntryId: m.winnerEntryId,
      mine: mine && { id: mine.id, entryId: mine.entryId, amount: mine.amount, status: mine.status, payout: mine.payout },
    });
  }

  if (userId === null) return { markets, limits, viewer: null };
  const [user] = await db.select({ balance: users.pointBalance, adult: users.adultConfirmedAt }).from(users).where(eq(users.id, userId));
  return {
    markets,
    limits,
    viewer: { balance: user!.balance, usedToday: await usedToday(db, userId), needsAdult: user!.adult === null, blocked: await blockedReason(db, userId) },
  };
}

export async function placeBet(userId: number, eventId: number, input: { matchId: number; entryId: number; amount: number; adult: boolean }): Promise<EventBets> {
  await db.transaction(async (tx) => {
    await requireFeature('betting', tx);
    // 鎖的順序和判分一致：賽事、場次、會員。共用鎖擋住同時結算或撤回賽程，但不擋其他人下注
    const [event] = await tx.select().from(events).where(eq(events.id, eventId)).for('share');
    if (!event || event.state === 'draft') throw notFound('找不到這場賽事');
    const [m] = await tx.select().from(matches).where(and(eq(matches.id, input.matchId), eq(matches.eventId, eventId))).for('update');
    if (!m) throw notFound('找不到這個場次');
    if (!acceptsBets(event, m)) throw badRequest('這場已經截止下注');
    const [user] = await tx.select({ id: users.id, adult: users.adultConfirmedAt }).from(users).where(eq(users.id, userId)).for('update');
    if (!user) throw notFound('找不到這位選手');

    if (input.entryId !== m.player1EntryId && input.entryId !== m.player2EntryId) throw badRequest('對戰組合已變更，請重新選擇');
    const blocked = await blockedReason(tx, userId);
    if (blocked) throw forbidden(blocked);
    const players = await entriesByIds([m.player1EntryId!, m.player2EntryId!], tx);
    const family = await familyIds(tx, userId);
    if (players.some((p) => family.has(p.userId))) throw forbidden('不能下注自己或自家小孩的場次');
    if (!user.adult) {
      if (!input.adult) throw badRequest('請先確認你已滿 18 歲');
      await tx.update(users).set({ adultConfirmedAt: new Date() }).where(eq(users.id, userId));
    }

    const [existing] = await tx
      .select({ id: matchBets.id })
      .from(matchBets)
      .where(and(eq(matchBets.matchId, m.id), eq(matchBets.userId, userId), eq(matchBets.status, 'open')));
    if (existing) throw badRequest('這場你已經下注了，送出後不能更改');
    const limits = await readBetLimits(tx);
    if (input.amount > limits.betMatchLimit) throw badRequest(`每場最多下注 ${limits.betMatchLimit} 點`);
    const used = await usedToday(tx, userId);
    if (used + input.amount > limits.betDailyLimit) throw badRequest(`每天最多下注 ${limits.betDailyLimit} 點，今天還能下注 ${Math.max(0, limits.betDailyLimit - used)} 點`);

    const [bet] = await tx
      .insert(matchBets)
      .values({ eventId, matchId: m.id, userId, player1EntryId: m.player1EntryId!, player2EntryId: m.player2EntryId!, entryId: input.entryId, amount: input.amount })
      .returning();
    const pick = players.find((p) => p.id === input.entryId)?.name ?? '';
    await applyPoints(tx, { userId, delta: -input.amount, source: 'bet', refKey: `bet:${bet!.id}:stake`, reason: `「${event.name}」押 ${pick} 獲勝`, eventId });
  });
  return eventBets(eventId, userId);
}

/** 照會員 id 順序鎖住，避免和其他同時發點的交易互相等待 */
async function lockBettors(tx: Tx, bets: BetRow[]) {
  const ids = [...new Set(bets.map((b) => b.userId))];
  if (ids.length) await tx.select({ id: users.id }).from(users).where(inArray(users.id, ids)).orderBy(asc(users.id)).for('update');
}

async function closeBet(tx: Tx, event: Pick<EventRow, 'id' | 'name'>, bet: BetRow, status: 'won' | 'lost' | 'refunded', payout: number, why: string) {
  await tx.update(matchBets).set({ status, payout, settledAt: new Date() }).where(eq(matchBets.id, bet.id));
  if (payout === 0) return;
  await applyPoints(tx, {
    userId: bet.userId,
    delta: payout,
    source: status === 'won' ? 'bet_payout' : 'bet_refund',
    refKey: `bet:${bet.id}:${status === 'won' ? 'payout' : 'refund'}`,
    reason: `「${event.name}」${why}`,
    eventId: event.id,
  });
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
  for (const bet of changed) await closeBet(tx, event, bet, 'refunded', bet.amount, '對戰組合變更，退回下注');
}

/** 完賽結算：此後勝負不能再改，才把獎池派出去 */
export async function settleEventBets(tx: Tx, event: Pick<EventRow, 'id' | 'name'>): Promise<NotificationInput[]> {
  await refundChangedBets(tx, event);
  const rows = await tx
    .select({ bet: matchBets, winner: matches.winnerEntryId })
    .from(matchBets)
    .innerJoin(matches, eq(matchBets.matchId, matches.id))
    .where(and(eq(matchBets.eventId, event.id), eq(matchBets.status, 'open')))
    .orderBy(asc(matchBets.id));
  await lockBettors(tx, rows.map((r) => r.bet));
  const byMatch = new Map<number, typeof rows>();
  for (const r of rows) byMatch.set(r.bet.matchId!, [...(byMatch.get(r.bet.matchId!) ?? []), r]);
  const totals = new Map<number, { count: number; staked: number; back: number }>();
  for (const group of byMatch.values()) {
    for (const { bet, status, payout } of settleBets(group.map((r) => r.bet), group[0]!.winner!)) {
      await closeBet(tx, event, bet, status, payout, status === 'won' ? '猜中派彩' : '只有一方有人下注，退回下注');
      const t = totals.get(bet.userId) ?? { count: 0, staked: 0, back: 0 };
      totals.set(bet.userId, { count: t.count + 1, staked: t.staked + bet.amount, back: t.back + payout });
    }
  }
  return [...totals].map(([userId, t]) => ({
    userId,
    title: '下注已結算',
    body: `「${event.name}」你下注 ${t.count} 場共 ${t.staked} 點，拿回 ${t.back} 點。`,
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
  const names = new Map((await entriesByIds([...new Set(rows.flatMap((r) => [r.bet.player1EntryId, r.bet.player2EntryId]))])).map((p) => [p.id, p.name] as const));
  return {
    enabled: event.bettingEnabled,
    supported: supports(event),
    bets: rows.map(({ bet, memberNo, userName }) => ({
      id: bet.id,
      matchId: bet.matchId,
      userId: bet.userId,
      memberNo,
      userName,
      player1: names.get(bet.player1EntryId) ?? '',
      player2: names.get(bet.player2EntryId) ?? '',
      pick: names.get(bet.entryId) ?? '',
      amount: bet.amount,
      status: bet.status,
      payout: bet.payout,
      createdAt: bet.createdAt.toISOString(),
    })),
  };
}

export async function setEventBetting(staff: { id: number; username: string; role: StaffRole }, eventId: number, enabled: boolean): Promise<StaffEventBets> {
  await db.transaction(async (tx) => {
    const event = await lockEvent(tx, eventId);
    if (event.state === 'finished' || event.state === 'cancelled') throw badRequest('已結束或已取消的賽事無法修改');
    if (enabled && !supports(event)) throw badRequest(`只有${GAME_LABELS.beyblade}個人賽可以開放下注`);
    // 指定冠亞戰對手只有站長知道，對其他管理員不說明原因
    if (enabled && event.finalPair) throw badRequest(isOwnerAccount(staff) ? '這場已指定冠亞戰對手，不能開放下注' : '這場不能開放下注，請洽站長');
    if (event.bettingEnabled === enabled) return;
    await tx.update(events).set({ bettingEnabled: enabled }).where(eq(events.id, eventId));
    await writeAudit(tx, {
      staffId: staff.id,
      action: 'event.betting',
      entityType: 'event',
      entityId: String(eventId),
      summary: `${enabled ? '開放' : '關閉'}「${event.name}」下注`,
      payload: { enabled },
    });
  });
  return staffEventBets(eventId);
}
