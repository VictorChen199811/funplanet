import { wornCustomFrameIds } from './avatarFrames.js';
import { wornRankingBars } from './rankingBars.js';
import { wornTeamFrameRanks } from './teamFrames.js';
import { currentSeason } from './config.js';
import { avatarOf } from './members.js';
import {
  buildRoster,
  canCorrectMatch,
  classificationDepth,
  computeStandings,
  decideLock,
  decidedWinner,
  eliminationDownstream,
  eliminationEntrants,
  eliminationLayout,
  expectedEliminationPlayers,
  normalizePointsRule,
  finalPlacements,
  matchKey,
  planLateEntry,
  pointsForRank,
  roundRobinPlan,
  singleEliminationPlan,
  SWISS_BYE_SCORE,
  swissFirstRound,
  swissNextRound,
  tallyScores,
  applyTiebreaks,
  nextTiebreakMatches,
  tiebreakEliminationUnits,
  type EliminationLayout,
  type PlannedMatch,
} from '@funplanet/domain';
import {
  FINISH_POINTS,
  parseTiebreakBracket,
  tiebreakGroupKey,
  GAME_LABELS,
  isEliminationFormat,
  PLAYABLE_GAMES,
  WIN_ONLY_GAMES,
  rankedPlaces,
  type EventBoard,
  type LateEntryStatus,
  type FinishType,
  type FormatOptions,
  type MatchDetail,
  type MatchPlayer,
  type MatchStage,
  type MatchStatus,
  type MatchView,
  type ReplacementStatus,
  type StandingRow,
  isRoundRobinFormat,
  isTeamFormat,
} from '@funplanet/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { db, type Executor, type Tx } from '../db/client.js';
import { entries, events, heatLanes, heats, matches, scores, staffAccounts, teams, users } from '../db/schema.js';
import type { StaffUser } from '../auth/session.js';
import { badRequest, conflict, forbidden, notFound } from '../http.js';
import { entriesByIds, eventSeats, lockEvent, toEntryState } from './events.js';
import { createNotifications, sendPush, type NotificationInput } from './notify.js';
import { eventGrantNotices, grantEventMissions, grantParticipationPoints, participationNotices } from './rewards.js';
import { decorationNotices, grantEventDecoration } from './eventDecorations.js';
import { equippedTitles, grantTitles, titleNotices , wornOf } from './titles.js';
import { clearSquadAnchors, lockSquadsForStart, squadsByAnchor, type SquadSide } from './squads.js';
import { claimLife } from './entries.js';
import { finalPairEntries } from './finalPair.js';
import { writeAudit } from './audit.js';
import { refundChangedBets, refundInvalidPodium, settleEventBets } from './bets.js';
import { createHeats, deleteHeats, heatParticipants, heatResults, heatsStarted, heatViews, loadHeats } from './heats.js';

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
    stage: 'main' as const,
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

function eliminationInserts(eventId: number, stage: MatchStage, planned: PlannedMatch[]): NewMatch[] {
  return planned.map((m) =>
    newMatch(eventId, {
      stage,
      round: m.round,
      slot: m.slot,
      bracket: m.bracket,
      player1EntryId: m.player1,
      player2EntryId: m.player2,
      winnerEntryId: m.winner,
      isBye: m.isBye,
      completedAt: m.winner !== null ? new Date() : null,
    }),
  );
}

/** 循環賽（個人或團體）：一次排好每一輪，每輪場次從 0 編號 */
function roundRobinInserts(eventId: number, participants: readonly number[]): NewMatch[] {
  const perRound = new Map<number, number>();
  return roundRobinPlan(participants).map((p) => {
    const slot = perRound.get(p.round) ?? 0;
    perRound.set(p.round, slot + 1);
    return newMatch(eventId, { round: p.round, slot, player1EntryId: p.player1, player2EntryId: p.player2 });
  });
}

const BEFORE_START: EventRow['state'][] = ['registration', 'check_in'];

/** 上場名單裡有人（或有隊）不只一條命 */
function hasRepeatLife(participants: readonly number[], owners: ReadonlyMap<number, number>): boolean {
  return new Set(participants.map((id) => owners.get(id) ?? -id)).size < participants.length;
}

/** 開賽：決定名單、未報到記未到、產生賽程 */
export async function startEvent(eventId: number) {
  await db.transaction(async (tx) => {
    const event = await lockEvent(tx, eventId);
    if (!BEFORE_START.includes(event.state) || event.rosterBuiltAt) throw badRequest('這場賽事無法開賽');
    if (!PLAYABLE_GAMES.includes(event.game)) throw badRequest(`${GAME_LABELS[event.game]}賽事尚未開放開賽`);
    const rows = await tx.select().from(entries).where(eq(entries.eventId, eventId));
    const plan = buildRoster(rows.map(toEntryState), eventSeats(event));
    if (plan.participants.length < 2) throw badRequest('目前沒有足夠的已付款報到或保留席位選手，至少需要 2 位');

    if (plan.noShows.length) await tx.update(entries).set({ status: 'no_show' }).where(inArray(entries.id, plan.noShows));
    if (plan.promoted.length) await tx.update(entries).set({ status: 'confirmed' }).where(inArray(entries.id, plan.promoted));

    const opts: FormatOptions = { ...event.formatOptions, classifyTo: rankedPlaces(event.prizes) };
    delete opts.lifeHalves;
    let inserts: NewMatch[] = [];
    if (event.format === 'heats') {
      await createHeats(tx, event, plan.participants);
    } else if (isTeamFormat(event.format)) {
      const { anchors, owners } = await lockSquadsForStart(tx, event, plan.participants);
      if (event.format === 'team_round_robin') {
        inserts = roundRobinInserts(eventId, anchors);
      } else {
        if (hasRepeatLife(anchors, owners)) opts.lifeHalves = true;
        inserts = eliminationInserts(
          eventId,
          'main',
          singleEliminationPlan(anchors, { seeding: opts.seeding, depth: classificationDepth(opts), owners, lifeHalves: opts.lifeHalves }),
        );
      }
    } else if (event.format === 'single_elimination') {
      const owners = new Map(rows.map((r) => [r.id, r.userId] as const));
      if (hasRepeatLife(plan.participants, owners)) opts.lifeHalves = true;
      inserts = eliminationInserts(
        eventId,
        'main',
        singleEliminationPlan(plan.participants, {
          seeding: opts.seeding,
          depth: classificationDepth(opts),
          owners,
          lifeHalves: opts.lifeHalves,
          apart: finalPairEntries(event, plan.participants, rows),
        }),
      );
    } else if (event.format === 'swiss') {
      inserts = swissFirstRound(plan.participants, opts.seeding).map((p, slot) =>
        p.player2 === null
          ? byeMatch(eventId, 1, slot, p.player1)
          : newMatch(eventId, { round: 1, slot, player1EntryId: p.player1, player2EntryId: p.player2 }),
      );
    } else {
      inserts = roundRobinInserts(eventId, plan.participants);
    }
    if (inserts.length) await tx.insert(matches).values(inserts);
    await tx.update(events).set({ state: 'running', rosterBuiltAt: new Date(), formatOptions: opts }).where(eq(events.id, eventId));
    await refundInvalidPodium(tx, eventId);
  });
}

/** 還沒有任何判分時，可以撤回賽程、重新開放報到 */
export async function reopenCheckIn(eventId: number) {
  await db.transaction(async (tx) => {
    const event = await lockEvent(tx, eventId);
    if (event.state !== 'running') throw badRequest('只有進行中的賽事可以重新開放報到');
    const rows = await tx.select().from(matches).where(eq(matches.eventId, eventId));
    const played = rows.some((m) => !m.isBye && (m.winnerEntryId !== null || m.score1 + m.score2 > 0));
    if (played || (await heatsStarted(tx, eventId))) throw badRequest('已有場次開始判分，無法重新開放報到');
    await tx.delete(matches).where(eq(matches.eventId, eventId));
    await refundChangedBets(tx, event);
    await deleteHeats(tx, eventId);
    await clearSquadAnchors(tx, eventId);
    await tx.update(entries).set({ status: 'confirmed' }).where(and(eq(entries.eventId, eventId), eq(entries.status, 'no_show')));
    await tx.update(events).set({ state: 'check_in', rosterBuiltAt: null }).where(eq(events.id, eventId));
  });
}

async function eventMatches(ex: Executor, eventId: number) {
  return ex
    .select()
    .from(matches)
    .where(eq(matches.eventId, eventId))
    .orderBy(asc(matches.stage), asc(matches.bracket), asc(matches.round), asc(matches.slot));
}

const inStage = (rows: MatchRow[], stage: MatchStage) => rows.filter((m) => m.stage === stage);

function isElimination(event: EventRow, stage: MatchStage): boolean {
  return stage === 'playoff' || stage === 'tiebreak' || isEliminationFormat(event.format);
}

/** 買命分半區只用在主籤表，決賽圈照標準排位 */
const lifeHalvesFor = (event: EventRow, stage: MatchStage) => stage === 'main' && Boolean(event.formatOptions.lifeHalves);

function layoutFor(event: EventRow, stageRows: MatchRow[]) {
  const stage = stageRows[0]?.stage ?? 'main';
  return eliminationLayout(eliminationEntrants(stageRows.map(toResult)).length, classificationDepth(event.formatOptions), lifeHalvesFor(event, stage));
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

/**
 * 一個階段裡各自獨立的淘汰賽：主籤表與決賽圈各一個；
 * 循環賽加賽每組同分選手各一個，場次換成組內籤表名稱（key 用組內名稱）。
 */
function eliminationUnits(event: EventRow, stageRows: MatchRow[]): { layout: EliminationLayout; rows: { row: MatchRow; key: string; result: ReturnType<typeof toResult> }[] }[] {
  if (stageRows[0]?.stage !== 'tiebreak') {
    return [{ layout: layoutFor(event, stageRows), rows: stageRows.map((row) => ({ row, key: matchKey(row), result: toResult(row) })) }];
  }
  return tiebreakEliminationUnits(stageRows.map((row) => ({ ...toResult(row), row }))).map((unit) => ({
    layout: unit.layout,
    rows: unit.local.map((local) => ({ row: local.row, key: matchKey(local), result: local })),
  }));
}

/** 淘汰賽：把勝敗方放進後續場次與排位賽；輪空場隨之決定勝方 */
async function propagateElimination(tx: Tx, event: EventRow, stage: MatchStage) {
  for (const unit of eliminationUnits(event, inStage(await eventMatches(tx, event.id), stage))) await propagateUnit(tx, unit);
}

async function propagateUnit(tx: Tx, unit: ReturnType<typeof eliminationUnits>[number]) {
  const expected = expectedEliminationPlayers(unit.layout, unit.rows.map((r) => r.result));
  for (const { row: m, key } of unit.rows) {
    const next = expected.get(key);
    if (!next) continue;
    const winner = next.winner !== undefined ? next.winner : m.winnerEntryId;
    if (next.player1 === m.player1EntryId && next.player2 === m.player2EntryId && winner === m.winnerEntryId) continue;
    const update = { player1EntryId: next.player1, player2EntryId: next.player2, winnerEntryId: winner };
    await tx
      .update(matches)
      .set({
        ...update,
        ...(next.winner !== undefined && { completedAt: winner === null ? null : new Date() }),
        status: statusFor({ ...m, ...update }),
        updatedAt: new Date(),
      })
      .where(eq(matches.id, m.id));
  }
}

function groupStageDone(event: EventRow, mainRows: MatchRow[]): boolean {
  if (mainRows.length === 0 || mainRows.some((m) => m.winnerEntryId === null)) return false;
  if (event.format === 'swiss') return Math.max(...mainRows.map((m) => m.round)) >= event.formatOptions.swissRounds;
  return true;
}

const isTiebreakRoundRobin = (m: MatchRow) => m.stage === 'tiebreak' && parseTiebreakBracket(m.bracket)?.phase.type === 'roundRobin';

/** 取前 N 名時一定要分出的名次；不限時為 null */
function placingCut(event: EventRow): number | null {
  const placings = event.formatOptions.placings ?? null;
  return placings === null ? null : Math.max(placings, event.formatOptions.classifyTo ?? 0);
}

/** 只看主賽程的戰績表（同分時為報名順序） */
function mainStandings(event: EventRow, rows: MatchRow[]) {
  return computeStandings(participantIds(rows), inStage(rows, 'main').map(toResult), { useBuchholz: event.format === 'swiss' });
}

/** 瑞士制／循環賽（含團體循環賽）的戰績表；循環賽已打完的同分加賽會套進名次 */
function rankedStandings(event: EventRow, rows: MatchRow[]) {
  const table = mainStandings(event, rows);
  const tiebreak = inStage(rows, 'tiebreak');
  return tiebreak.length ? applyTiebreaks(table, tiebreak.map(toResult)) : table;
}

/**
 * 循環賽（含團體循環賽）主賽程打完：完全同分的選手（或隊伍）先打小循環，小循環後仍同分的再打淘汰賽。
 * 有新場次要打或還有加賽沒打完時回傳 false。
 */
async function tiebreaksSettled(tx: Tx, event: EventRow, rows: MatchRow[]): Promise<boolean> {
  if (!isRoundRobinFormat(event.format)) return true;
  const existing = inStage(rows, 'tiebreak');
  const next = nextTiebreakMatches(mainStandings(event, rows), existing.map(toResult), {
    participants: participantIds(rows).length,
    playoffSize: event.formatOptions.playoffSize ?? null,
    cut: placingCut(event),
  });
  if (next.length) {
    await tx.insert(matches).values(eliminationInserts(event.id, 'tiebreak', next));
    return false;
  }
  return existing.every((m) => m.winnerEntryId !== null);
}

/** 瑞士制／循環賽打完（循環賽含同分加賽）後，依戰績取前幾名產生決賽圈，名次即種子順序 */
async function maybeStartPlayoff(tx: Tx, event: EventRow) {
  if (isEliminationFormat(event.format)) return;
  const rows = await eventMatches(tx, event.id);
  if (rows.some((m) => m.stage === 'playoff')) return;
  if (!groupStageDone(event, inStage(rows, 'main'))) return;
  if (!(await tiebreaksSettled(tx, event, rows))) return;
  const size = event.formatOptions.playoffSize;
  if (!size) return;
  const standings = rankedStandings(event, await eventMatches(tx, event.id));
  const qualified = standings.slice(0, size).map((s) => s.entryId);
  if (qualified.length < 2) return;
  const planned = singleEliminationPlan(qualified, { seeding: 'registration', depth: classificationDepth(event.formatOptions) });
  await tx.insert(matches).values(eliminationInserts(event.id, 'playoff', planned));
}

/** 瑞士制：一輪全部完賽後自動配下一輪，最後一輪打完後進決賽圈 */
async function advanceSwiss(tx: Tx, event: EventRow) {
  const rows = inStage(await eventMatches(tx, event.id), 'main');
  const lastRound = Math.max(...rows.map((m) => m.round));
  const current = rows.filter((m) => m.round === lastRound);
  if (current.some((m) => m.winnerEntryId === null)) return;
  if (lastRound >= event.formatOptions.swissRounds) {
    await maybeStartPlayoff(tx, event);
    return;
  }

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

/** 主賽程的所有選手；循環賽人數為奇數時有人第一輪休息、沒有場次，所以要看每一輪 */
function participantIds(rows: MatchRow[]): number[] {
  const ids = new Set<number>();
  for (const m of rows) {
    if (m.stage !== 'main' || m.bracket !== 'main') continue;
    if (m.player1EntryId !== null) ids.add(m.player1EntryId);
    if (m.player2EntryId !== null) ids.add(m.player2EntryId);
  }
  return [...ids].sort((a, b) => a - b);
}

export async function staffNames(ids: (number | null)[]): Promise<Map<number, string>> {
  const unique = [...new Set(ids.filter((id): id is number => id !== null))];
  if (unique.length === 0) return new Map();
  const rows = await db.select({ id: staffAccounts.id, name: staffAccounts.displayName }).from(staffAccounts).where(inArray(staffAccounts.id, unique));
  return new Map(rows.map((r) => [r.id, r.name] as const));
}

/** 對戰表上顯示的選手資料（頭像、稱號、頭像框、背景版） */
export async function playerViews(entryIds: (number | null)[]): Promise<(id: number | null) => MatchPlayer | null> {
  const people = await entriesByIds([...new Set(entryIds.filter((id): id is number => id !== null))]);
  const userIds = [...new Set(people.map((p) => p.userId))];
  const season = userIds.length ? await currentSeason() : null;
  const [avatars, titles, frames, customFrames, bars] = await Promise.all([
    userIds.length ? db.select({ id: users.id, avatarUrl: users.avatarUrl, avatarPath: users.avatarPath }).from(users).where(inArray(users.id, userIds)) : [],
    equippedTitles(userIds),
    season ? wornTeamFrameRanks(userIds, season.id) : new Map(),
    wornCustomFrameIds(userIds),
    wornRankingBars(userIds),
  ]);
  const avatarById = new Map(avatars.map((person) => [person.id, avatarOf(person)]));
  const byId = new Map(people.map((p) => [p.id, p] as const));
  return (id: number | null) => {
    if (id === null) return null;
    const p = byId.get(id);
    return p ? {
      entryId: id, userId: p.userId, name: p.name, teamName: p.teamName,
      avatarUrl: avatarById.get(p.userId) ?? null,
      ...wornOf(titles, p.userId),
      teamFrameRank: frames.get(p.userId) ?? null,
      equippedFrameId: customFrames.get(p.userId) ?? null,
      rankingBar: bars.get(p.userId) ?? null,
    } : null;
  };
}

/** 團體賽的一方顯示為隊伍：隊名，隊員列在下方 */
function squadPlayer(anchor: number, squad: SquadSide): MatchPlayer {
  return {
    entryId: anchor,
    name: squad.name,
    teamName: squad.members.map((m) => m.name).join('、'),
    members: squad.members.map((m) => ({ entryId: m.entryId, name: m.name })),
  };
}

async function toViews(event: EventRow, rows: MatchRow[]): Promise<MatchView[]> {
  const [individual, referees, squads] = await Promise.all([
    playerViews(rows.flatMap((m) => [m.player1EntryId, m.player2EntryId])),
    staffNames(rows.flatMap((m) => [m.lockedByStaffId, m.judgedByStaffId])),
    isTeamFormat(event.format) ? squadsByAnchor(event.id) : Promise.resolve(new Map<number, SquadSide>()),
  ]);
  const player = (id: number | null) => {
    const squad = id === null ? undefined : squads.get(id);
    return squad ? squadPlayer(id!, squad) : individual(id);
  };
  return rows.map((m) => ({
    id: m.id,
    round: m.round,
    slot: m.slot,
    stage: m.stage,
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
  const views = await toViews(event, rows);

  let standings: StandingRow[] = [];
  if (!isEliminationFormat(event.format) && rows.length) {
    const table = rankedStandings(event, rows);
    const people = new Map((await entriesByIds(table.map((s) => s.entryId))).map((p) => [p.id, p] as const));
    // 團體循環賽的參賽者是隊伍代表，戰績表顯示隊名與隊員，和場次卡一致
    const squads = isTeamFormat(event.format) ? await squadsByAnchor(eventId) : new Map<number, SquadSide>();
    standings = table.map((s) => ({
      entryId: s.entryId,
      name: squads.get(s.entryId)?.name ?? people.get(s.entryId)?.name ?? '',
      teamName: squads.has(s.entryId) ? squads.get(s.entryId)!.members.map((m) => m.name).join('、') : (people.get(s.entryId)?.teamName ?? null),
      wins: s.wins,
      losses: s.losses,
      pointDiff: s.pointsFor - s.pointsAgainst,
      rank: s.rank,
    }));
  }

  const heatRows = event.format === 'heats' ? await loadHeats(db, eventId) : [];
  const updated = [...rows, ...heatRows].reduce((max, m) => (m.updatedAt > max ? m.updatedAt : max), event.rosterBuiltAt ?? event.createdAt);
  return {
    eventId,
    state: event.state,
    game: event.game,
    format: event.format,
    pointsToWin: event.formatOptions.pointsToWin,
    matches: views,
    heats: await heatViews(heatRows),
    standings,
    updatedAt: updated.toISOString(),
  };
}

export async function requireRunning(tx: Tx, eventId: number): Promise<EventRow> {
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
  const stageRows = inStage(rows, m.stage);
  let downstreamStarted = false;
  const tiebreakGroup = m.stage === 'tiebreak' ? tiebreakGroupKey(m.bracket) : null;
  if (m.stage === 'tiebreak' && parseTiebreakBracket(m.bracket)?.phase.type === 'roundRobin') {
    // 小循環打完會產生再同分的淘汰賽；之後或決賽圈產生後就不能再改
    downstreamStarted = rows.some((r) => r.stage === 'playoff' || (tiebreakGroupKey(r.bracket) === tiebreakGroup && !isTiebreakRoundRobin(r)));
  } else if (isElimination(event, m.stage)) {
    const unit = eliminationUnits(event, stageRows).find((u) => u.rows.some((r) => r.row.id === m.id))!;
    const self = unit.rows.find((r) => r.row.id === m.id)!;
    const keys = eliminationDownstream(unit.layout, self.result);
    downstreamStarted = unit.rows.some(
      ({ row: r, key }) => keys.has(key) && !r.isBye && (r.winnerEntryId !== null || r.score1 + r.score2 > 0 || r.lockedByStaffId !== null),
    );
    // 加賽打完後已經產生決賽圈，加賽的結果就不能再改
    if (m.stage === 'tiebreak' && rows.some((r) => r.stage === 'playoff')) downstreamStarted = true;
  } else {
    downstreamStarted =
      rows.some((r) => r.stage === 'playoff' || r.stage === 'tiebreak') || (event.format === 'swiss' && stageRows.some((r) => r.round > m.round));
  }
  const roundComplete = stageRows.filter((r) => r.bracket === m.bracket && r.round === m.round).every((r) => r.winnerEntryId !== null);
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
  const [view] = await toViews(event!, [m]);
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
      memberEntryId: s.memberEntryId,
      finish: s.finish,
      points: s.points,
      refereeName: s.staffId ? (names.get(s.staffId) ?? null) : null,
      createdAt: s.createdAt.toISOString(),
    })),
    game: event!.game,
    canCorrect: event!.state === 'running' ? await correctionContext(db, event!, m, staff) : false,
    canDeleteAfterFinish: event!.state === 'finished' && staff.role === 'admin',
  };
}

export async function takeMatch(matchId: number, staff: StaffUser) {
  const pushes = await db.transaction(async (tx) => {
    const { event, m } = await lockForScoring(tx, matchId);
    if (m.winnerEntryId !== null) throw badRequest('這場已完賽');
    if (m.player1EntryId === null || m.player2EntryId === null) throw badRequest('對手尚未確定');
    const starting = m.lockedByStaffId === null;
    const decision = decideLock({ lockedBy: m.lockedByStaffId, lockedAt: m.lockedAt }, staff.id, staff.role, new Date());
    if (decision === 'held_by_other') {
      const names = await staffNames([m.lockedByStaffId]);
      throw conflict(`${names.get(m.lockedByStaffId!) ?? '其他裁判'} 正在判分這場`);
    }
    await tx
      .update(matches)
      .set({ lockedByStaffId: staff.id, lockedAt: new Date(), status: 'live', bettingClosedAt: m.bettingClosedAt ?? new Date(), updatedAt: new Date() })
      .where(eq(matches.id, matchId));
    if (!starting) return [];
    if (isTeamFormat(event.format)) return squadStartNotices(tx, event, m);
    const rows = await tx
      .select({ id: entries.id, userId: entries.userId, name: users.displayName })
      .from(entries)
      .innerJoin(users, eq(entries.userId, users.id))
      .where(inArray(entries.id, [m.player1EntryId, m.player2EntryId]));
    const nameOf = (entryId: number) => rows.find((r) => r.id === entryId)?.name;
    const items: NotificationInput[] = rows.map((player) => {
      const opponentId = player.id === m.player1EntryId ? m.player2EntryId : m.player1EntryId;
      const opponent = nameOf(opponentId!);
      return {
        userId: player.userId,
        title: '開始對戰',
        body: opponent ? `「${event.name}」對上${opponent}，請到場上準備。` : `「${event.name}」你的場次開始了，請到場上準備。`,
        eventId: event.id,
      };
    });
    await createNotifications(tx, items);
    return items;
  });
  await sendPush(pushes);
}

async function squadStartNotices(tx: Tx, event: EventRow, m: MatchRow): Promise<NotificationInput[]> {
  const squads = await squadsByAnchor(event.id, tx);
  const items: NotificationInput[] = [];
  for (const [mine, other] of [
    [m.player1EntryId, m.player2EntryId],
    [m.player2EntryId, m.player1EntryId],
  ] as const) {
    const squad = squads.get(mine!);
    const opponent = squads.get(other!)?.name;
    for (const member of squad?.members ?? []) {
      items.push({
        userId: member.userId,
        title: '開始對戰',
        body: opponent ? `「${event.name}」${squad!.name}對上${opponent}，請全隊到場上準備。` : `「${event.name}」你的隊伍開始對戰了，請到場上準備。`,
        eventId: event.id,
      });
    }
  }
  await createNotifications(tx, items);
  return items;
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

/**
 * 記一球得分。團體賽每對只打一局：entryId 是得分的隊伍那一方，memberEntryId 是實際得分的隊員，
 * 分數累加到隊伍，先達到目標分的隊伍獲勝。
 */
export async function addScore(matchId: number, staff: StaffUser, entryId: number, finish: FinishType, memberEntryId: number | null = null) {
  await db.transaction(async (tx) => {
    const { event, m } = await lockForScoring(tx, matchId);
    if (WIN_ONLY_GAMES.includes(event.game)) throw badRequest('這場只記勝負，請直接判定勝方');
    requireLockHolder(m, staff);
    if (m.winnerEntryId !== null) throw badRequest('這場已完賽');
    if (entryId !== m.player1EntryId && entryId !== m.player2EntryId) throw badRequest('得分選手不在這場');
    let member: number | null = null;
    if (isTeamFormat(event.format)) {
      if (memberEntryId === null) throw badRequest('請選擇得分的隊員');
      const squad = (await squadsByAnchor(event.id, tx)).get(entryId);
      if (!squad?.members.some((p) => p.entryId === memberEntryId)) throw badRequest('得分的隊員不在這一隊');
      member = memberEntryId;
    }
    await tx.insert(scores).values({ matchId, entryId, memberEntryId: member, finish, points: FINISH_POINTS[finish], staffId: staff.id });
    await retally(tx, m);
  });
}

/**
 * 賽事結束後，管理員刪除單筆判分紀錄：只刪紀錄並扣回比分，勝負、名次、積分與已發放的獎勵都不動。
 * 刪掉後若勝負會改變（勝方不再領先或沒達到目標分）就擋下，避免比分和結算結果對不起來。
 */
async function deleteFinishedScore(tx: Tx, event: EventRow, matchId: number, scoreId: number, staff: StaffUser) {
  if (staff.role !== 'admin') throw forbidden('賽事已結束，只有管理員可以刪除判分紀錄');
  const [m] = await tx.select().from(matches).where(eq(matches.id, matchId)).for('update');
  if (!m) throw notFound('找不到這個場次');
  const removed = await tx.delete(scores).where(and(eq(scores.id, scoreId), eq(scores.matchId, matchId))).returning();
  if (removed.length === 0) throw notFound('找不到這筆判分');
  const rows = await tx.select().from(scores).where(eq(scores.matchId, matchId));
  const { score1, score2 } = tallyScores(rows, m.player1EntryId, m.player2EntryId);
  if (m.winnerEntryId !== null && decidedWinner(score1, score2, event.formatOptions.pointsToWin, m.player1EntryId, m.player2EntryId) !== m.winnerEntryId) {
    throw conflict(`刪除後比分會變成 ${score1}:${score2}，勝負會改變，賽事結束後不能刪除這筆`);
  }
  await tx.update(matches).set({ score1, score2, updatedAt: new Date() }).where(eq(matches.id, matchId));
  await writeAudit(tx, {
    staffId: staff.id,
    action: 'event.finished-score.delete',
    entityType: 'match',
    entityId: String(matchId),
    summary: `${event.name}：第 ${m.round} 輪，比分 ${m.score1}:${m.score2} → ${score1}:${score2}`,
    payload: { eventId: event.id, scoreId, entryId: removed[0]!.entryId, finish: removed[0]!.finish, points: removed[0]!.points },
  });
}

/**
 * 刪除單筆判分紀錄。判分中由接手的裁判或管理員刪除；
 * 已完賽沿用修正比分的權限，刪除後這場退回判分中、由刪除的人接手重新確認勝負。
 * 賽事結束後只有管理員可以刪，且勝負不能改變（見 deleteFinishedScore）。
 */
export async function deleteScore(matchId: number, scoreId: number, staff: StaffUser) {
  await db.transaction(async (tx) => {
    const [peek] = await tx.select({ eventId: matches.eventId }).from(matches).where(eq(matches.id, matchId));
    if (!peek) throw notFound('找不到這個場次');
    const locked = await lockEvent(tx, peek.eventId);
    if (locked.state === 'finished') return deleteFinishedScore(tx, locked, matchId, scoreId, staff);
    const { event, m } = await lockForScoring(tx, matchId);
    const done = m.winnerEntryId !== null;
    if (done) {
      if (!(await correctionContext(tx, event, m, staff))) {
        throw forbidden('這場已無法自行修正：後續場次已開打，或該輪已全部完賽，請洽管理員');
      }
    } else if (m.lockedByStaffId !== staff.id && staff.role !== 'admin') {
      throw conflict('請先接手這場再判分');
    }
    const removed = await tx.delete(scores).where(and(eq(scores.id, scoreId), eq(scores.matchId, matchId))).returning();
    if (removed.length === 0) throw notFound('找不到這筆判分');
    if (done) {
      await tx
        .update(matches)
        .set({ winnerEntryId: null, status: 'live', lockedByStaffId: staff.id, lockedAt: new Date(), completedAt: null, updatedAt: new Date() })
        .where(eq(matches.id, matchId));
      if (isElimination(event, m.stage)) await propagateElimination(tx, event, m.stage);
      await refundChangedBets(tx, event);
    }
    await retally(tx, m);
  });
}

export async function completeMatch(matchId: number, staff: StaffUser) {
  await db.transaction(async (tx) => {
    const { event, m } = await lockForScoring(tx, matchId);
    requireLockHolder(m, staff);
    if (m.winnerEntryId !== null) throw badRequest('這場已完賽');
    if (WIN_ONLY_GAMES.includes(event.game)) throw badRequest('這場只記勝負，請直接判定勝方');
    const winner = decidedWinner(m.score1, m.score2, event.formatOptions.pointsToWin, m.player1EntryId, m.player2EntryId);
    if (winner === null) throw badRequest(`需有一方達到 ${event.formatOptions.pointsToWin} 分且不可平手`);
    await finishMatch(tx, event, m, winner, staff);
  });
}

/** 只記勝負的遊戲（逆轉金幣）：判分中的裁判直接指定勝方，比分記為 1:0 */
export async function setWinner(matchId: number, staff: StaffUser, entryId: number) {
  await db.transaction(async (tx) => {
    const { event, m } = await lockForScoring(tx, matchId);
    if (!WIN_ONLY_GAMES.includes(event.game)) throw badRequest('這場需要逐球判分');
    requireLockHolder(m, staff);
    if (m.winnerEntryId !== null) throw badRequest('這場已完賽');
    if (entryId !== m.player1EntryId && entryId !== m.player2EntryId) throw badRequest('勝方不在這場');
    const first = entryId === m.player1EntryId;
    await tx.update(matches).set({ score1: first ? 1 : 0, score2: first ? 0 : 1 }).where(eq(matches.id, matchId));
    await finishMatch(tx, event, m, entryId, staff);
  });
}

async function finishMatch(tx: Tx, event: EventRow, m: MatchRow, winner: number, staff: StaffUser) {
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
    .where(eq(matches.id, m.id));
  if (isElimination(event, m.stage)) await propagateElimination(tx, event, m.stage);
  // 加賽打完一場就看要不要產生再同分的淘汰賽或決賽圈
  if (m.stage === 'tiebreak') await maybeStartPlayoff(tx, event);
  else if (isElimination(event, m.stage)) return;
  else if (event.format === 'swiss') await advanceSwiss(tx, event);
  else await maybeStartPlayoff(tx, event);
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
      .set({
        winnerEntryId: null,
        status: 'live',
        lockedByStaffId: staff.id,
        lockedAt: new Date(),
        completedAt: null,
        updatedAt: new Date(),
        // 只記勝負的場次沒有得分紀錄，重開時一併清掉 1:0
        ...(WIN_ONLY_GAMES.includes(event.game) ? { score1: 0, score2: 0 } : {}),
      })
      .where(eq(matches.id, matchId));
    if (isElimination(event, m.stage)) await propagateElimination(tx, event, m.stage);
    await refundChangedBets(tx, event);
  });
}

/**
 * 取消判分：清空本場得分與勝負，回到等待裁判。
 * 判分中由接手的裁判或管理員取消；已完賽沿用修正比分的權限（後續場次未開打等）。
 */
export async function cancelMatch(matchId: number, staff: StaffUser) {
  await db.transaction(async (tx) => {
    const { event, m } = await lockForScoring(tx, matchId);
    if (m.isBye) throw badRequest('輪空場不需要判分');
    const done = m.winnerEntryId !== null;
    if (done) {
      if (!(await correctionContext(tx, event, m, staff))) {
        throw forbidden('這場已無法取消判分：後續場次已開打，或該輪已全部完賽，請洽管理員');
      }
    } else {
      if (m.lockedByStaffId === null && m.score1 + m.score2 === 0) throw badRequest('這場還沒有開始判分');
      if (m.lockedByStaffId !== null && m.lockedByStaffId !== staff.id && staff.role !== 'admin') {
        throw forbidden('只有判分中的裁判或管理員可以取消判分');
      }
    }
    await tx.delete(scores).where(eq(scores.matchId, matchId));
    const patch = { winnerEntryId: null, lockedByStaffId: null, score1: 0, score2: 0 };
    await tx
      .update(matches)
      .set({
        ...patch,
        lockedAt: null,
        judgedByStaffId: null,
        completedAt: null,
        status: statusFor({ ...m, ...patch }),
        updatedAt: new Date(),
      })
      .where(eq(matches.id, matchId));
    if (done && isElimination(event, m.stage)) await propagateElimination(tx, event, m.stage);
    await refundChangedBets(tx, event);
  });
}

function allDone(event: EventRow, rows: MatchRow[], heatRows: Awaited<ReturnType<typeof loadHeats>>): boolean {
  if (event.format === 'heats') return heatRows.length > 0 && heatRows.every((h) => h.completedAt !== null);
  if (!groupStageDone(event, inStage(rows, 'main'))) return false;
  if (inStage(rows, 'tiebreak').some((m) => m.winnerEntryId === null)) return false;
  if (isEliminationFormat(event.format) || !event.formatOptions.playoffSize) return true;
  const playoff = inStage(rows, 'playoff');
  return playoff.length > 0 && playoff.every((m) => m.winnerEntryId !== null);
}

/** 完賽結算：寫入名次與積分，並記下這場讓選手新取得的稱號 */
export async function finishEvent(eventId: number) {
  const pushes = await db.transaction(async (tx) => {
    const event = await requireRunning(tx, eventId);
    const rows = await eventMatches(tx, eventId);
    const heatRows = event.format === 'heats' ? await loadHeats(tx, eventId) : [];
    if (!allDone(event, rows, heatRows)) throw badRequest('還有場次未完賽');
    const participants = event.format === 'heats' ? heatParticipants(heatRows) : participantIds(rows);
    const placements = finalPlacements({
      format: event.format,
      options: {
        thirdPlaceMatch: event.formatOptions.thirdPlaceMatch,
        placings: event.formatOptions.placings ?? null,
        classifyTo: event.formatOptions.classifyTo ?? null,
        lifeHalves: lifeHalvesFor(event, 'main'),
      },
      participants,
      main: inStage(rows, 'main').map(toResult),
      playoff: inStage(rows, 'playoff').map(toResult),
      tiebreak: inStage(rows, 'tiebreak').map(toResult),
      heats: heatResults(heatRows),
    });
    const rule = normalizePointsRule(event.pointsRule);
    if (isTeamFormat(event.format)) return finishTeamEvent(tx, event, participants, placements, rule);
    const owners = new Map(
      (await tx.select({ id: entries.id, userId: entries.userId }).from(entries).where(inArray(entries.id, participants))).map(
        (r) => [r.id, r.userId] as const,
      ),
    );
    // 積分級距依命數：買命的每條命都算一人
    const lives = participants.length;
    for (const entryId of participants) {
      const rank = placements.get(entryId) ?? null;
      const ranked = rank === null ? 0 : pointsForRank(rank, lives, rule);
      // 參賽積分每條命各加一次，買幾次命就加幾次
      await tx
        .update(entries)
        .set({ finalRank: rank, points: ranked + event.attendancePoints })
        .where(eq(entries.id, entryId));
    }
    return closeEvent(tx, event, [...new Set(owners.values())]);
  });
  await sendPush(pushes);
}

async function closeEvent(tx: Tx, event: EventRow, players: number[]): Promise<NotificationInput[]> {
  await tx.update(events).set({ state: 'finished', finalizedAt: new Date() }).where(eq(events.id, event.id));
  const items = [
    ...(await settleEventBets(tx, event)),
    ...titleNotices(await grantTitles(tx, players)),
    ...participationNotices(event, await grantParticipationPoints(tx, event, players)),
    ...decorationNotices(event, await grantEventDecoration(tx, event, players)),
    ...eventGrantNotices(event, await grantEventMissions(tx, event, players)),
  ];
  await createNotifications(tx, items);
  return items;
}

/**
 * 團體賽結算：名次依隊伍，隊員都拿隊伍的名次；積分依隊伍數套用積分表（買命整隊再報名的隊伍與原隊算同一隊）。
 * 個人積分與戰隊積分都關掉時不給分，只記名次。
 */
async function finishTeamEvent(tx: Tx, event: EventRow, anchors: number[], placements: Map<number, number>, rule: ReturnType<typeof normalizePointsRule>) {
  const squads = await squadsByAnchor(event.id, tx);
  const scored = (event.formatOptions.teamIndividualPoints ?? true) || (event.formatOptions.teamClubPoints ?? true);
  const teams = new Set(anchors.map((anchor) => squads.get(anchor)?.lineage ?? -anchor)).size;
  const players: number[] = [];
  // 參賽積分每位隊員的每條命各一份（買命整隊再報名就再加一次），和名次積分一樣依個人／戰隊開關計入；兩項都關掉時不給
  const bonus = scored ? event.attendancePoints : 0;
  for (const anchor of anchors) {
    const rank = placements.get(anchor) ?? null;
    const points = (rank === null || !scored ? 0 : pointsForRank(rank, teams, rule)) + bonus;
    const members = squads.get(anchor)?.members ?? [];
    players.push(...members.map((member) => member.userId));
    const ids = members.length ? members.map((member) => member.entryId) : [anchor];
    await tx.update(entries).set({ finalRank: rank, points }).where(inArray(entries.id, ids));
  }
  return closeEvent(tx, event, [...new Set(players)]);
}

export async function canFinish(eventId: number): Promise<boolean> {
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  if (!event || event.state !== 'running') return false;
  return allDone(event, await eventMatches(db, eventId), event.format === 'heats' ? await loadHeats(db, eventId) : []);
}

/* ---------- 單淘汰現場補報 ---------- */

const LATE_ENTRY_REASONS = {
  full: '籤表已滿，沒有輪空位可以補',
  played: '輪空位的後續比賽已經開打，中途加人會動到已進行的對戰',
} as const;

const started = (m: MatchRow) => !m.isBye && (m.winnerEntryId !== null || m.score1 + m.score2 > 0 || m.lockedByStaffId !== null);

function lateEntryPlanFor(event: EventRow, rows: MatchRow[]) {
  return planLateEntry(
    inStage(rows, 'main').map((m) => ({ ...toResult(m), isBye: m.isBye, started: started(m) })),
    classificationDepth(event.formatOptions),
    lifeHalvesFor(event, 'main'),
  );
}

/** 工作台顯示：這場現在能不能現場補報、補進來會對上誰 */
export async function lateEntryStatus(eventId: number): Promise<LateEntryStatus | null> {
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  if (!event || event.state !== 'running' || event.format !== 'single_elimination') return null;
  const plan = lateEntryPlanFor(event, await eventMatches(db, eventId));
  if (!plan.ok) return { available: false, reason: LATE_ENTRY_REASONS[plan.reason], opponent: null };
  const [opponent] = await entriesByIds([plan.opponent]);
  return { available: true, reason: null, opponent: opponent?.name ?? null };
}

/**
 * 單淘汰開賽後現場補報：選手直接報到並填進首輪輪空位，原本輪空的選手改和他打。
 * 報名後沒來、開賽時記為未到的那筆報名會直接沿用；沒有的話新增一筆（買命同樣受上限限制）。
 */
export async function addLateEntry(eventId: number, userId: number, staff: StaffUser) {
  const pushes = await db.transaction(async (tx) => {
    const event = await lockEvent(tx, eventId);
    if (event.state !== 'running') throw badRequest('只有進行中的賽事可以現場補報');
    if (event.format !== 'single_elimination') throw badRequest('目前只有單淘汰可以現場補報');
    const [user] = await tx.select().from(users).where(eq(users.id, userId));
    if (!user) throw notFound('找不到這位選手');

    const rows = await eventMatches(tx, eventId);
    const plan = lateEntryPlanFor(event, rows);
    if (!plan.ok) throw badRequest(LATE_ENTRY_REASONS[plan.reason]);

    const mine = await tx.select().from(entries).where(eq(entries.eventId, eventId));
    const [opponent] = await tx.select().from(entries).where(eq(entries.id, plan.opponent));
    if (opponent?.userId === userId) throw badRequest('補進去首輪會對上自己的另一條命，無法補報');

    const now = new Date();
    const noShow = mine.filter((r) => r.userId === userId && r.status === 'no_show').sort((a, b) => a.life - b.life)[0];
    let entryId: number;
    if (noShow) {
      await tx.update(entries).set({ status: 'confirmed', checkedInAt: now, checkedInBy: staff.id }).where(eq(entries.id, noShow.id));
      entryId = noShow.id;
    } else {
      const life = await claimLife(tx, event, mine, userId);
      if (life === null) {
        throw conflict(event.formatOptions.maxEntries > 1 ? `這位選手已報名 ${event.formatOptions.maxEntries} 次，達到上限` : '這位選手已經在賽程中');
      }
      const [created] = await tx
        .insert(entries)
        .values({ eventId, userId, teamId: user.teamId, life, status: 'confirmed', checkedInAt: now, checkedInBy: staff.id })
        .returning({ id: entries.id });
      entryId = created!.id;
    }

    const at = (key: string) => rows.find((m) => m.stage === 'main' && matchKey(m) === key)!;
    const target = at(matchKey(plan.target));
    await tx
      .update(matches)
      .set({ player2EntryId: entryId, winnerEntryId: null, isBye: false, score1: 0, score2: 0, completedAt: null, status: 'ready', updatedAt: now })
      .where(eq(matches.id, target.id));
    const stale = plan.remove.map(at).filter(Boolean).map((m) => m.id);
    if (stale.length) await tx.delete(matches).where(inArray(matches.id, stale));
    if (plan.add.length) {
      await tx.insert(matches).values(plan.add.map((m) => newMatch(eventId, { stage: 'main', bracket: m.bracket, round: m.round, slot: m.slot, isBye: m.isBye })));
    }
    await propagateElimination(tx, event, 'main');
    await refundChangedBets(tx, event);
    await refundInvalidPodium(tx, eventId);

    const [opponentName] = await entriesByIds([plan.opponent], tx);
    const vs = opponentName?.name ?? '輪空位的選手';
    await writeAudit(tx, {
      staffId: staff.id,
      action: 'event.late-entry',
      entityType: 'event',
      entityId: String(eventId),
      summary: event.name,
      payload: { entryId, userId, playerName: user.displayName, opponentEntryId: plan.opponent, opponentName: vs, reusedNoShow: Boolean(noShow) },
    });
    const items: NotificationInput[] = [
      { userId, title: '已補進賽程', body: `你已補進「${event.name}」的賽程，第一輪對手是 ${vs}。`, eventId },
    ];
    if (opponent) items.push({ userId: opponent.userId, title: '第一輪有對手了', body: `「${event.name}」有選手現場補報，你的第一輪輪空改為對上 ${user.displayName}。`, eventId });
    await createNotifications(tx, items);
    return items;
  });
  await sendPush(pushes);
}

/* ---------- 替換賽程中的選手 ---------- */

interface ScheduleSlots {
  matchIds: number[];
  heatIds: number[];
  /** 其中有場次或組別已經開打（接手判分、有得分或已完賽） */
  started: boolean;
}

type LoadedHeats = Awaited<ReturnType<typeof loadHeats>>;

/** 每位在賽程中的選手出現在哪些場次／組；輪空場不算開打 */
function scheduleSlots(rows: MatchRow[], heatRows: LoadedHeats): Map<number, ScheduleSlots> {
  const map = new Map<number, ScheduleSlots>();
  const slot = (id: number) => {
    let s = map.get(id);
    if (!s) map.set(id, (s = { matchIds: [], heatIds: [], started: false }));
    return s;
  };
  for (const m of rows) {
    for (const id of new Set([m.player1EntryId, m.player2EntryId, m.winnerEntryId])) {
      if (id === null) continue;
      const s = slot(id);
      s.matchIds.push(m.id);
      if (started(m)) s.started = true;
    }
  }
  for (const h of heatRows) {
    const begun = h.lockedByStaffId !== null || h.completedAt !== null;
    for (const lane of h.lanes) {
      if (lane.entryId === null) continue;
      const s = slot(lane.entryId);
      s.heatIds.push(h.id);
      if (begun) s.started = true;
    }
  }
  return map;
}

const replaceable = (event: EventRow) => event.state === 'running' && !isTeamFormat(event.format);

/** 工作台顯示：哪些選手還能換下、哪些有報名但不在賽程裡的人可以換上 */
export async function replacementStatus(eventId: number): Promise<ReplacementStatus | null> {
  const [event] = await db.select().from(events).where(eq(events.id, eventId));
  if (!event || !replaceable(event)) return null;
  const [rows, heatRows] = await Promise.all([eventMatches(db, eventId), event.format === 'heats' ? loadHeats(db, eventId) : []]);
  const slots = scheduleSlots(rows, heatRows);
  const outIds = [...slots].filter(([, s]) => !s.started).map(([id]) => id);
  const people = await entriesByIds(outIds);
  const outgoing = people.map((p) => ({ entryId: p.id, name: p.name, teamName: p.teamName })).sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));

  const registered = await db
    .select({ entry: entries, name: users.displayName, memberNo: users.memberNo, teamName: teams.name })
    .from(entries)
    .innerJoin(users, eq(entries.userId, users.id))
    .leftJoin(teams, eq(entries.teamId, teams.id))
    .where(eq(entries.eventId, eventId))
    .orderBy(asc(entries.id));
  const seen = new Set<number>();
  const candidates: ReplacementStatus['candidates'] = [];
  for (const r of registered) {
    if (r.entry.status === 'cancelled' || slots.has(r.entry.id) || seen.has(r.entry.userId)) continue;
    seen.add(r.entry.userId);
    candidates.push({ userId: r.entry.userId, name: r.name, memberNo: r.memberNo, teamName: r.teamName, status: r.entry.status });
  }
  return { outgoing, candidates };
}

/**
 * 已排好的賽程上，把一位還沒開打的選手換成另一位選手：換上的人接手他所有的場次（含輪空），
 * 換下的人記為未到。換上的人有報名但不在賽程裡時沿用那筆報名，否則新增一筆（買命同樣受上限限制）。
 */
export async function replaceEntry(eventId: number, outgoingEntryId: number, userId: number, staff: StaffUser) {
  const pushes = await db.transaction(async (tx) => {
    const event = await lockEvent(tx, eventId);
    if (event.state !== 'running') throw badRequest('只有進行中的賽事可以替換選手');
    if (isTeamFormat(event.format)) throw badRequest('團體賽請在隊伍裡調整隊員');
    const [user] = await tx.select().from(users).where(eq(users.id, userId));
    if (!user) throw notFound('找不到這位選手');

    const rows = await eventMatches(tx, eventId);
    const heatRows = event.format === 'heats' ? await loadHeats(tx, eventId) : [];
    const slots = scheduleSlots(rows, heatRows);
    const slot = slots.get(outgoingEntryId);
    if (!slot) throw badRequest('這位選手不在賽程中');
    if (slot.started) throw badRequest('這位選手已有場次開打，無法替換');

    const mine = await tx.select().from(entries).where(eq(entries.eventId, eventId));
    const out = mine.find((r) => r.id === outgoingEntryId)!;
    if (out.userId === userId) throw badRequest('換上的是同一位選手');

    // 對手（或同組的人）是換上選手的另一條命時不能換
    const owners = new Map(mine.map((r) => [r.id, r.userId] as const));
    const others = [
      ...rows.filter((m) => slot.matchIds.includes(m.id)).flatMap((m) => [m.player1EntryId, m.player2EntryId]),
      ...heatRows.filter((h) => slot.heatIds.includes(h.id)).flatMap((h) => h.lanes.map((l) => l.entryId)),
    ];
    if (others.some((id) => id !== null && id !== outgoingEntryId && owners.get(id) === userId)) {
      throw badRequest('換上去會和自己的另一條命同場，無法替換');
    }

    const now = new Date();
    const spare = mine.filter((r) => r.userId === userId && r.status !== 'cancelled' && !slots.has(r.id)).sort((a, b) => a.life - b.life)[0];
    let entryId: number;
    if (spare) {
      await tx.update(entries).set({ status: 'confirmed', checkedInAt: spare.checkedInAt ?? now, checkedInBy: spare.checkedInBy ?? staff.id }).where(eq(entries.id, spare.id));
      entryId = spare.id;
    } else {
      const life = await claimLife(tx, event, mine, userId);
      if (life === null) {
        throw conflict(event.formatOptions.maxEntries > 1 ? `這位選手已報名 ${event.formatOptions.maxEntries} 次，達到上限` : '這位選手已經在賽程中');
      }
      const [created] = await tx
        .insert(entries)
        .values({ eventId, userId, teamId: user.teamId, life, status: 'confirmed', checkedInAt: now, checkedInBy: staff.id })
        .returning({ id: entries.id });
      entryId = created!.id;
    }

    const swap = (id: number | null) => (id === outgoingEntryId ? entryId : id);
    for (const m of rows.filter((r) => slot.matchIds.includes(r.id))) {
      await tx
        .update(matches)
        .set({ player1EntryId: swap(m.player1EntryId), player2EntryId: swap(m.player2EntryId), winnerEntryId: swap(m.winnerEntryId), updatedAt: now })
        .where(eq(matches.id, m.id));
    }
    for (const h of heatRows.filter((r) => slot.heatIds.includes(r.id))) {
      await tx
        .update(heatLanes)
        .set({ entryId })
        .where(and(eq(heatLanes.heatId, h.id), eq(heatLanes.entryId, outgoingEntryId)));
      const seats = h.seats.map((s) => ('entryId' in s && s.entryId === outgoingEntryId ? { entryId } : s));
      await tx.update(heats).set({ seats, updatedAt: now }).where(eq(heats.id, h.id));
    }
    await tx.update(entries).set({ status: 'no_show' }).where(eq(entries.id, outgoingEntryId));
    await refundChangedBets(tx, event);
    await refundInvalidPodium(tx, eventId);

    const [outName] = await entriesByIds([outgoingEntryId], tx);
    await writeAudit(tx, {
      staffId: staff.id,
      action: 'event.replace-entry',
      entityType: 'event',
      entityId: String(eventId),
      summary: event.name,
      payload: { outgoingEntryId, outgoingName: outName?.name ?? null, entryId, userId, playerName: user.displayName, reusedEntry: Boolean(spare) },
    });
    const items: NotificationInput[] = [
      { userId, title: '已替補進賽程', body: `你已替補進「${event.name}」的賽程，接手 ${outName?.name ?? '原選手'} 的位置。`, eventId },
      { userId: out.userId, title: '賽程位置已替換', body: `你在「${event.name}」賽程中的位置已由 ${user.displayName} 替補。`, eventId },
    ];
    await createNotifications(tx, items);
    return items;
  });
  await sendPush(pushes);
}
