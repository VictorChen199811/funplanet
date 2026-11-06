import {
  buildRoster,
  canCorrectMatch,
  computeStandings,
  decideLock,
  decidedWinner,
  expectedSingleEliminationPlayers,
  normalizePointsRule,
  finalPlacements,
  matchKey,
  pointsForRank,
  roundRobinPlan,
  singleEliminationDownstream,
  singleEliminationPlan,
  SWISS_BYE_SCORE,
  swissFirstRound,
  swissNextRound,
  tallyScores,
} from '@funplanet/domain';
import { FINISH_POINTS, type EventBoard, type FinishType, type MatchDetail, type MatchStatus, type MatchView, type StandingRow } from '@funplanet/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { db, type Executor, type Tx } from '../db/client.js';
import { entries, events, matches, scores, seasons, staffAccounts } from '../db/schema.js';
import type { StaffUser } from '../auth/session.js';
import { badRequest, conflict, forbidden, notFound } from '../http.js';
import { entriesByIds, lockEvent, toEntryState } from './events.js';

type MatchRow = typeof matches.$inferSelect;
type EventRow = typeof events.$inferSelect;
type NewMatch = typeof matches.$inferInsert;

function statusFor(m: Pick<MatchRow, 'winnerEntryId' | 'lockedByStaffId' | 'score1' | 'score2' | 'player1EntryId' | 'player2EntryId'>): MatchStatus {
  if (m.winnerEntryId !== null) return 'done';
  if (m.lockedByStaffId !== null || m.score1 + m.score2 > 0) return 'live';
  if (m.player1EntryId !== null && m.player2EntryId !== null) return 'ready';
  return 'pending';
}

function newMatch(eventId: number, m: Omit<NewMatch, 'eventId' | 'status'>): NewMatch {
  const row = {
    eventId,
    bracket: 'main' as const,
    score1: 0,
    score2: 0,
    winnerEntryId: null,
    isBye: false,
    lockedByStaffId: null,
    ...m,
  };
  return {
    ...row,
    player1EntryId: row.player1EntryId ?? null,
    player2EntryId: row.player2EntryId ?? null,
    status: statusFor({
      winnerEntryId: row.winnerEntryId ?? null,
      lockedByStaffId: null,
      score1: row.score1 ?? 0,
      score2: row.score2 ?? 0,
      player1EntryId: row.player1EntryId ?? null,
      player2EntryId: row.player2EntryId ?? null,
    }),
  };
}

function byeMatch(eventId: number, round: number, slot: number, player: number): NewMatch {
  return newMatch(eventId, {
    round,
    slot,
    player1EntryId: player,
    player2EntryId: null,
    winnerEntryId: player,
    score1: SWISS_BYE_SCORE,
    isBye: true,
    completedAt: new Date(),
  });
}

const BEFORE_START: EventRow['state'][] = ['registration', 'check_in'];

/** 開賽：決定名單、未報到記未到、產生賽程 */
export async function startEvent(eventId: number) {
  await db.transaction(async (tx) => {
    const event = await lockEvent(tx, eventId);
    if (!BEFORE_START.includes(event.state) || event.rosterBuiltAt) throw badRequest('這場賽事無法開賽');
    const rows = await tx.select().from(entries).where(eq(entries.eventId, eventId));
    const plan = buildRoster(rows.map(toEntryState), event.capacity);
    if (plan.participants.length < 2) throw badRequest('目前沒有足夠的已付款報到或保留席位選手，至少需要 2 位');

    if (plan.noShows.length) await tx.update(entries).set({ status: 'no_show' }).where(inArray(entries.id, plan.noShows));
    if (plan.promoted.length) await tx.update(entries).set({ status: 'confirmed' }).where(inArray(entries.id, plan.promoted));

    const opts = event.formatOptions;
    let inserts: NewMatch[] = [];
    if (event.format === 'single_elimination') {
      inserts = singleEliminationPlan(plan.participants, { seeding: opts.seeding, thirdPlaceMatch: opts.thirdPlaceMatch }).map((m) =>
        newMatch(eventId, {
          round: m.round,
          slot: m.slot,
          bracket: m.bracket,
          player1EntryId: m.player1,
          player2EntryId: m.player2,
          winnerEntryId: m.winner,
          isBye: m.isBye,
          completedAt: m.isBye ? new Date() : null,
        }),
      );
    } else if (event.format === 'swiss') {
      inserts = swissFirstRound(plan.participants, opts.seeding).map((p, slot) =>
        p.player2 === null
          ? byeMatch(eventId, 1, slot, p.player1)
          : newMatch(eventId, { round: 1, slot, player1EntryId: p.player1, player2EntryId: p.player2 }),
      );
    } else {
      const perRound = new Map<number, number>();
      inserts = roundRobinPlan(plan.participants).map((p) => {
        const slot = perRound.get(p.round) ?? 0;
        perRound.set(p.round, slot + 1);
        return newMatch(eventId, { round: p.round, slot, player1EntryId: p.player1, player2EntryId: p.player2 });
      });
    }
    await tx.insert(matches).values(inserts);
    await tx.update(events).set({ state: 'running', rosterBuiltAt: new Date() }).where(eq(events.id, eventId));
  });
}

/** 還沒有任何判分時，可以撤回賽程、重新開放報到 */
export async function reopenCheckIn(eventId: number) {
  await db.transaction(async (tx) => {
    const event = await lockEvent(tx, eventId);
    if (event.state !== 'running') throw badRequest('只有進行中的賽事可以重新開放報到');
    const rows = await tx.select().from(matches).where(eq(matches.eventId, eventId));
    const played = rows.some((m) => !m.isBye && (m.winnerEntryId !== null || m.score1 + m.score2 > 0));
    if (played) throw badRequest('已有場次開始判分，無法重新開放報到');
    await tx.delete(matches).where(eq(matches.eventId, eventId));
    await tx.update(entries).set({ status: 'confirmed' }).where(and(eq(entries.eventId, eventId), eq(entries.status, 'no_show')));
    await tx.update(events).set({ state: 'check_in', rosterBuiltAt: null }).where(eq(events.id, eventId));
  });
}

async function eventMatches(ex: Executor, eventId: number) {
  return ex.select().from(matches).where(eq(matches.eventId, eventId)).orderBy(asc(matches.bracket), asc(matches.round), asc(matches.slot));
}

function toResult(m: MatchRow) {
  return {
    round: m.round,
    slot: m.slot,
    bracket: m.bracket,
    player1: m.player1EntryId,
    player2: m.player2EntryId,
    winner: m.winnerEntryId,
    score1: m.score1,
    score2: m.score2,
    isBye: m.isBye,
  };
}

/** 單淘汰：把勝方（與準決賽敗方）放進後續場次 */
async function propagateSingleElimination(tx: Tx, eventId: number) {
  const rows = await eventMatches(tx, eventId);
  const expected = expectedSingleEliminationPlayers(rows.map(toResult));
  for (const m of rows) {
    const next = expected.get(matchKey(m));
    if (!next) continue;
    if (next.player1 === m.player1EntryId && next.player2 === m.player2EntryId) continue;
    const update = { player1EntryId: next.player1, player2EntryId: next.player2 };
    await tx
      .update(matches)
      .set({ ...update, status: statusFor({ ...m, ...update }), updatedAt: new Date() })
      .where(eq(matches.id, m.id));
  }
}

/** 瑞士制：一輪全部完賽後自動配下一輪 */
async function advanceSwiss(tx: Tx, event: EventRow) {
  const rows = await eventMatches(tx, event.id);
  const lastRound = Math.max(...rows.map((m) => m.round));
  const current = rows.filter((m) => m.round === lastRound);
  if (current.some((m) => m.winnerEntryId === null)) return;
  if (lastRound >= event.formatOptions.swissRounds) return;

  const participants = participantIds(rows);
  const standings = computeStandings(participants, rows.map(toResult), { useBuchholz: true });
  const round = lastRound + 1;
  const inserts = swissNextRound(standings).map((p, slot) =>
    p.player2 === null
      ? byeMatch(event.id, round, slot, p.player1)
      : newMatch(event.id, { round, slot, player1EntryId: p.player1, player2EntryId: p.player2 }),
  );
  await tx.insert(matches).values(inserts);
}

function participantIds(rows: MatchRow[]): number[] {
  const ids = new Set<number>();
  for (const m of rows) {
    if (m.round !== 1 || m.bracket !== 'main') continue;
    if (m.player1EntryId !== null) ids.add(m.player1EntryId);
    if (m.player2EntryId !== null) ids.add(m.player2EntryId);
  }
  return [...ids].sort((a, b) => a - b);
}

async function staffNames(ids: (number | null)[]): Promise<Map<number, string>> {
  const unique = [...new Set(ids.filter((id): id is number => id !== null))];
  if (unique.length === 0) return new Map();
  const rows = await db.select({ id: staffAccounts.id, name: staffAccounts.displayName }).from(staffAccounts).where(inArray(staffAccounts.id, unique));
  return new Map(rows.map((r) => [r.id, r.name] as const));
}

async function toViews(rows: MatchRow[]): Promise<MatchView[]> {
  const entryIds = rows.flatMap((m) => [m.player1EntryId, m.player2EntryId]).filter((id): id is number => id !== null);
  const [people, referees] = await Promise.all([
    entriesByIds([...new Set(entryIds)]),
    staffNames(rows.flatMap((m) => [m.lockedByStaffId, m.judgedByStaffId])),
  ]);
  const byId = new Map(people.map((p) => [p.id, p] as const));
  const player = (id: number | null) => {
    if (id === null) return null;
    const p = byId.get(id);
    return p ? { entryId: id, name: p.name, teamName: p.teamName } : null;
  };
  return rows.map((m) => ({
    id: m.id,
    round: m.round,
    slot: m.slot,
    bracket: m.bracket,
    status: m.status,
    player1: player(m.player1EntryId),
    player2: player(m.player2EntryId),
    score1: m.score1,
    score2: m.score2,
    winnerEntryId: m.winnerEntryId,
    refereeName: referees.get(m.lockedByStaffId ?? m.judgedByStaffId ?? -1) ?? null,
    isBye: m.isBye,
  }));
}

export async function getBoard(eventId: number): Promise<EventBoard> {
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  if (!event || event.state === 'draft') throw notFound('找不到這場賽事');
  const rows = await eventMatches(db, eventId);
  const views = await toViews(rows);

  let standings: StandingRow[] = [];
  if (event.format !== 'single_elimination' && rows.length) {
    const table = computeStandings(participantIds(rows), rows.map(toResult), { useBuchholz: event.format === 'swiss' });
    const people = new Map((await entriesByIds(table.map((s) => s.entryId))).map((p) => [p.id, p] as const));
    standings = table.map((s) => ({
      entryId: s.entryId,
      name: people.get(s.entryId)?.name ?? '',
      teamName: people.get(s.entryId)?.teamName ?? null,
      wins: s.wins,
      losses: s.losses,
      pointDiff: s.pointsFor - s.pointsAgainst,
      rank: s.rank,
    }));
  }

  const updated = rows.reduce((max, m) => (m.updatedAt > max ? m.updatedAt : max), event.rosterBuiltAt ?? event.createdAt);
  return {
    eventId,
    state: event.state,
    format: event.format,
    pointsToWin: event.formatOptions.pointsToWin,
    matches: views,
    standings,
    updatedAt: updated.toISOString(),
  };
}

async function requireRunning(tx: Tx, eventId: number): Promise<EventRow> {
  const event = await lockEvent(tx, eventId);
  if (event.state !== 'running') throw badRequest('賽事不在進行中');
  return event;
}

/** 一律先鎖賽事再鎖場次，避免判分與晉級互相等待 */
async function lockForScoring(tx: Tx, matchId: number): Promise<{ event: EventRow; m: MatchRow }> {
  const [peek] = await tx.select({ eventId: matches.eventId }).from(matches).where(eq(matches.id, matchId));
  if (!peek) throw notFound('找不到這個場次');
  const event = await requireRunning(tx, peek.eventId);
  const [m] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('update');
  if (!m) throw notFound('找不到這個場次');
  return { event, m };
}

function requireLockHolder(m: MatchRow, staff: StaffUser) {
  if (m.lockedByStaffId !== staff.id) throw conflict('請先接手這場再判分');
}

async function correctionContext(tx: Executor, event: EventRow, m: MatchRow, staff: StaffUser) {
  const rows = await eventMatches(tx, event.id);
  let downstreamStarted = false;
  if (event.format === 'single_elimination') {
    const mainRounds = Math.max(...rows.filter((r) => r.bracket === 'main').map((r) => r.round));
    const keys = new Set(singleEliminationDownstream(m, mainRounds).map(matchKey));
    downstreamStarted = rows.some((r) => keys.has(matchKey(r)) && (r.winnerEntryId !== null || r.score1 + r.score2 > 0 || r.lockedByStaffId !== null));
  } else if (event.format === 'swiss') {
    downstreamStarted = rows.some((r) => r.round > m.round);
  }
  const roundComplete = rows.filter((r) => r.bracket === m.bracket && r.round === m.round).every((r) => r.winnerEntryId !== null);
  return canCorrectMatch({
    matchDone: m.winnerEntryId !== null && !m.isBye,
    downstreamStarted,
    roundComplete,
    judgedBySelf: m.judgedByStaffId === staff.id,
    role: staff.role,
  });
}

export async function getMatchDetail(matchId: number, staff: StaffUser): Promise<MatchDetail> {
  const [m] = await db.select().from(matches).where(eq(matches.id, matchId));
  if (!m) throw notFound('找不到這個場次');
  const [event] = await db.select().from(events).where(eq(events.id, m.eventId));
  const [view] = await toViews([m]);
  const scoreRows = await db.select().from(scores).where(eq(scores.matchId, matchId)).orderBy(asc(scores.id));
  const names = await staffNames([m.lockedByStaffId, ...scoreRows.map((s) => s.staffId)]);
  return {
    ...view!,
    eventId: m.eventId,
    eventName: event!.name,
    lockedByStaffId: m.lockedByStaffId,
    lockedByName: m.lockedByStaffId ? (names.get(m.lockedByStaffId) ?? null) : null,
    scores: scoreRows.map((s) => ({
      id: s.id,
      entryId: s.entryId,
      finish: s.finish,
      points: s.points,
      refereeName: s.staffId ? (names.get(s.staffId) ?? null) : null,
      createdAt: s.createdAt.toISOString(),
    })),
    canCorrect: event!.state === 'running' ? await correctionContext(db, event!, m, staff) : false,
  };
}

export async function takeMatch(matchId: number, staff: StaffUser) {
  await db.transaction(async (tx) => {
    const { m } = await lockForScoring(tx, matchId);
    if (m.winnerEntryId !== null) throw badRequest('這場已完賽');
    if (m.player1EntryId === null || m.player2EntryId === null) throw badRequest('對手尚未確定');
    const decision = decideLock({ lockedBy: m.lockedByStaffId, lockedAt: m.lockedAt }, staff.id, staff.role, new Date());
    if (decision === 'held_by_other') {
      const names = await staffNames([m.lockedByStaffId]);
      throw conflict(`${names.get(m.lockedByStaffId!) ?? '其他裁判'} 正在判分這場`);
    }
    await tx
      .update(matches)
      .set({ lockedByStaffId: staff.id, lockedAt: new Date(), status: 'live', updatedAt: new Date() })
      .where(eq(matches.id, matchId));
  });
}

/** 放棄判分；clearScores 時一併清除本場得分 */
export async function releaseMatch(matchId: number, staff: StaffUser, clearScores: boolean) {
  await db.transaction(async (tx) => {
    const { m } = await lockForScoring(tx, matchId);
    if (m.lockedByStaffId !== staff.id && staff.role !== 'admin') throw forbidden('只有判分中的裁判或管理員可以解除');
    if (m.winnerEntryId !== null) throw badRequest('這場已完賽');
    const patch = { lockedByStaffId: null, lockedAt: null, score1: clearScores ? 0 : m.score1, score2: clearScores ? 0 : m.score2 };
    if (clearScores) await tx.delete(scores).where(eq(scores.matchId, matchId));
    await tx
      .update(matches)
      .set({ ...patch, status: statusFor({ ...m, ...patch }), updatedAt: new Date() })
      .where(eq(matches.id, matchId));
  });
}

async function retally(tx: Tx, m: MatchRow) {
  const rows = await tx.select().from(scores).where(eq(scores.matchId, m.id));
  const { score1, score2 } = tallyScores(rows, m.player1EntryId, m.player2EntryId);
  await tx.update(matches).set({ score1, score2, lockedAt: new Date(), updatedAt: new Date() }).where(eq(matches.id, m.id));
}

export async function addScore(matchId: number, staff: StaffUser, entryId: number, finish: FinishType) {
  await db.transaction(async (tx) => {
    const { m } = await lockForScoring(tx, matchId);
    requireLockHolder(m, staff);
    if (m.winnerEntryId !== null) throw badRequest('這場已完賽');
    if (entryId !== m.player1EntryId && entryId !== m.player2EntryId) throw badRequest('得分選手不在這場');
    await tx.insert(scores).values({ matchId, entryId, finish, points: FINISH_POINTS[finish], staffId: staff.id });
    await retally(tx, m);
  });
}

export async function deleteScore(matchId: number, scoreId: number, staff: StaffUser) {
  await db.transaction(async (tx) => {
    const { m } = await lockForScoring(tx, matchId);
    requireLockHolder(m, staff);
    if (m.winnerEntryId !== null) throw badRequest('這場已完賽，請先修正比分');
    const removed = await tx.delete(scores).where(and(eq(scores.id, scoreId), eq(scores.matchId, matchId))).returning();
    if (removed.length === 0) throw notFound('找不到這筆判分');
    await retally(tx, m);
  });
}

export async function completeMatch(matchId: number, staff: StaffUser) {
  await db.transaction(async (tx) => {
    const { event, m } = await lockForScoring(tx, matchId);
    requireLockHolder(m, staff);
    if (m.winnerEntryId !== null) throw badRequest('這場已完賽');
    const winner = decidedWinner(m.score1, m.score2, event.formatOptions.pointsToWin, m.player1EntryId, m.player2EntryId);
    if (winner === null) throw badRequest(`需有一方達到 ${event.formatOptions.pointsToWin} 分且不可平手`);
    await tx
      .update(matches)
      .set({
        winnerEntryId: winner,
        status: 'done',
        judgedByStaffId: staff.id,
        completedAt: new Date(),
        lockedByStaffId: null,
        lockedAt: null,
        updatedAt: new Date(),
      })
      .where(eq(matches.id, matchId));
    if (event.format === 'single_elimination') await propagateSingleElimination(tx, event.id);
    if (event.format === 'swiss') await advanceSwiss(tx, event);
  });
}

/** 修正已送出的比分：退回判分中，由同一位裁判刪改得分紀錄後重新確認 */
export async function reopenMatch(matchId: number, staff: StaffUser) {
  await db.transaction(async (tx) => {
    const { event, m } = await lockForScoring(tx, matchId);
    if (!(await correctionContext(tx, event, m, staff))) {
      throw forbidden('這場已無法自行修正：後續場次已開打，或該輪已全部完賽，請洽管理員');
    }
    await tx
      .update(matches)
      .set({ winnerEntryId: null, status: 'live', lockedByStaffId: staff.id, lockedAt: new Date(), completedAt: null, updatedAt: new Date() })
      .where(eq(matches.id, matchId));
    if (event.format === 'single_elimination') await propagateSingleElimination(tx, event.id);
  });
}

function allDone(event: EventRow, rows: MatchRow[]): boolean {
  if (rows.length === 0) return false;
  if (rows.some((m) => m.winnerEntryId === null)) return false;
  if (event.format === 'swiss') return Math.max(...rows.map((m) => m.round)) >= event.formatOptions.swissRounds;
  return true;
}

/** 完賽結算：寫入名次與積分 */
export async function finishEvent(eventId: number) {
  await db.transaction(async (tx) => {
    const event = await requireRunning(tx, eventId);
    const rows = await eventMatches(tx, eventId);
    if (!allDone(event, rows)) throw badRequest('還有場次未完賽');
    const participants = participantIds(rows);
    const placements = finalPlacements(event.format, participants, rows.map(toResult));
    const season = event.seasonId ? (await tx.select().from(seasons).where(eq(seasons.id, event.seasonId)))[0] : undefined;
    const rule = normalizePointsRule(season?.pointsRule);
    for (const entryId of participants) {
      const rank = placements.get(entryId) ?? null;
      await tx
        .update(entries)
        .set({ finalRank: rank, points: rank === null ? 0 : pointsForRank(rank, participants.length, rule) })
        .where(eq(entries.id, entryId));
    }
    await tx.update(events).set({ state: 'finished', finalizedAt: new Date() }).where(eq(events.id, eventId));
  });
}

export async function canFinish(eventId: number): Promise<boolean> {
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  if (!event || event.state !== 'running') return false;
  return allDone(event, await eventMatches(db, eventId));
}
