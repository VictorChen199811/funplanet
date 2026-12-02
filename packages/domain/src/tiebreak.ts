import {
  parseTiebreakBracket,
  placementBracket,
  placementRange,
  tiebreakEliminationBracket,
  tiebreakGroupKey,
  tiebreakPhaseKey,
  tiebreakRoundRobinBracket,
  type PlacementBracket,
  type TiebreakGroupInfo,
} from '@funplanet/shared';
import { eliminationEntrants, eliminationLayout, eliminationPlacements, singleEliminationPlan, type EliminationLayout, type MatchResult, type PlannedMatch } from './bracket.js';
import { roundRobinPlan } from './roundRobin.js';
import { computeStandings, type PlayedMatch, type Standing } from './standings.js';

/**
 * 循環賽加賽：勝場、得失分、總得分都相同的選手，不再用報名順序決定名次。
 * 1. 同分的人先打一輪小循環，依小循環的勝場、得失分、總得分排出組內名次。
 * 2. 小循環後仍完全同分的人（例如三角循環），再打小淘汰賽（含排位賽），每個名次都一定分得出來。
 */

export interface TieGroup extends TiebreakGroupInfo {
  /** 依戰績表順序（同分時為報名順序），作為小循環與淘汰賽的種子 */
  entryIds: number[];
}

export interface TieOptions {
  /** 全場上場人數 */
  participants: number;
  playoffSize: number | null;
  /** 取前 N 名時一定要分出的名次；不限時為 null */
  cut: number | null;
}

export type TiebreakRow = MatchResult & PlayedMatch;

const sameRecord = (a: Standing, b: Standing) =>
  a.wins === b.wins && a.pointsFor - a.pointsAgainst === b.pointsFor - b.pointsAgainst && a.pointsFor === b.pointsFor;

/**
 * 找出需要加賽的同分組。standings 的第一列是全場第 offset + 1 名。
 * - 有決賽圈：整組都晉級的不必加賽（名次由決賽圈決定）；卡在晉級線上的打資格賽；整組未晉級的照名次加賽。
 * - 只取前 N 名時，整組都在名次外的不必加賽。
 */
export function tieGroups(standings: readonly Standing[], options: TieOptions, offset = 0): TieGroup[] {
  // 決賽圈全員都會晉級時，整場名次都由決賽圈決定
  if (options.playoffSize !== null && options.playoffSize >= options.participants) return [];
  const playoff = options.playoffSize !== null && options.playoffSize >= 2 ? options.playoffSize : null;
  const groups: TieGroup[] = [];
  for (let i = 0; i < standings.length; ) {
    let j = i + 1;
    while (j < standings.length && sameRecord(standings[i]!, standings[j]!)) j++;
    const lo = offset + i + 1;
    const hi = offset + j;
    const entryIds = standings.slice(i, j).map((s) => s.entryId);
    i = j;
    if (entryIds.length < 2) continue;
    if (playoff !== null && hi <= playoff) continue;
    if (options.cut !== null && lo > options.cut) continue;
    groups.push({ kind: playoff !== null && lo <= playoff ? 'qualify' : 'place', lo, hi, entryIds });
  }
  return groups;
}

/** 組內籤表 ↔ 全場名次：淘汰賽內第 a 名是全場第 lo + a - 1 名 */
function toGlobal(inner: string, lo: number): PlacementBracket {
  const range = placementRange(inner);
  return range ? placementBracket(range.lo + lo - 1, range.hi + lo - 1) : 'main';
}

function toLocal(inner: PlacementBracket, lo: number): PlacementBracket {
  const range = placementRange(inner);
  return range ? placementBracket(range.lo - lo + 1, range.hi - lo + 1) : 'main';
}

/** 一組同分選手的小循環 */
export function tiebreakRoundRobinPlan(group: TieGroup): PlannedMatch[] {
  const bracket = tiebreakRoundRobinBracket(group);
  const slots = new Map<number, number>();
  return roundRobinPlan(group.entryIds).map((p) => {
    const slot = slots.get(p.round) ?? 0;
    slots.set(p.round, slot + 1);
    return { round: p.round, slot, bracket, player1: p.player1, player2: p.player2, winner: null, score1: 0, score2: 0, isBye: false };
  });
}

/** 小循環後仍同分的選手打的小淘汰賽：每個名次都要分出來 */
export function tiebreakEliminationPlan(group: TiebreakGroupInfo, tied: TieGroup): PlannedMatch[] {
  return singleEliminationPlan(tied.entryIds, { seeding: 'registration', depth: tied.entryIds.length }).map((m) => ({
    ...m,
    bracket: tiebreakEliminationBracket(group, tied.lo, tied.hi, toGlobal(m.bracket, tied.lo)),
  }));
}

export interface TiebreakEliminationUnit<T extends MatchResult> {
  key: string;
  lo: number;
  hi: number;
  layout: EliminationLayout;
  /** 換成淘汰賽內籤表名稱的結果，可直接交給淘汰賽的計算 */
  local: (T & { source: T })[];
}

/** 把加賽裡的淘汰賽依段分開，並換成淘汰賽內籤表名稱；小循環不在其中 */
export function tiebreakEliminationUnits<T extends MatchResult>(rows: readonly T[]): TiebreakEliminationUnit<T>[] {
  const units = new Map<string, TiebreakEliminationUnit<T>>();
  for (const row of rows) {
    const info = parseTiebreakBracket(row.bracket);
    if (!info || info.phase.type !== 'elimination') continue;
    const { lo, hi, inner } = info.phase;
    const key = tiebreakPhaseKey(row.bracket)!;
    let unit = units.get(key);
    if (!unit) {
      unit = { key, lo, hi, layout: eliminationLayout(hi - lo + 1, hi - lo + 1), local: [] };
      units.set(key, unit);
    }
    unit.local.push({ ...row, bracket: toLocal(inner, lo), source: row });
  }
  return [...units.values()];
}

/** 淘汰賽排出的名次順序；還沒全部打完時回傳 null */
function eliminationOrder(unit: TiebreakEliminationUnit<MatchResult>): number[] | null {
  const ranks = eliminationPlacements(unit.layout, unit.local);
  if (ranks.size < eliminationEntrants(unit.local).length) return null;
  return [...ranks].sort((a, b) => a[1] - b[1]).map(([id]) => id);
}

interface GroupState {
  info: TiebreakGroupInfo;
  rows: TiebreakRow[];
}

function groupsOf(rows: readonly TiebreakRow[]): Map<string, GroupState> {
  const groups = new Map<string, GroupState>();
  for (const row of rows) {
    const info = parseTiebreakBracket(row.bracket);
    const key = tiebreakGroupKey(row.bracket);
    if (!info || !key) continue;
    const group = groups.get(key) ?? { info: { kind: info.kind, lo: info.lo, hi: info.hi }, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }
  return groups;
}

const isRoundRobin = (row: MatchResult) => parseTiebreakBracket(row.bracket)?.phase.type === 'roundRobin';

/** 小循環打完後的組內戰績表（全場名次從 group.lo 起算）；還沒打完時回傳 null */
function roundRobinStandings(entryIds: readonly number[], rows: readonly TiebreakRow[]): Standing[] | null {
  const rr = rows.filter(isRoundRobin);
  if (rr.length === 0 || rr.some((m) => m.winner === null)) return null;
  return computeStandings(entryIds, rr, { useBuchholz: false });
}

/**
 * 主賽程打完後，接下來要產生的加賽場次：
 * 還沒加賽的同分組產生小循環；小循環打完後仍完全同分的人產生淘汰賽。
 * table 是只看主賽程的戰績表（同分時為報名順序）。
 */
export function nextTiebreakMatches(table: readonly Standing[], rows: readonly TiebreakRow[], options: TieOptions): PlannedMatch[] {
  const existing = groupsOf(rows);
  const out: PlannedMatch[] = [];
  for (const group of tieGroups(table, options)) {
    const state = existing.get(tiebreakGroupKey(tiebreakRoundRobinBracket(group))!);
    if (!state) {
      out.push(...tiebreakRoundRobinPlan(group));
      continue;
    }
    const mini = roundRobinStandings(group.entryIds, state.rows);
    if (!mini) continue;
    const phases = new Set(state.rows.map((r) => tiebreakPhaseKey(r.bracket)));
    for (const tied of tieGroups(mini, options, group.lo - 1)) {
      const plan = tiebreakEliminationPlan(group, tied);
      if (!phases.has(tiebreakPhaseKey(plan[0]!.bracket))) out.push(...plan);
    }
  }
  return out;
}

/** 把已打完的加賽結果套進戰績表，重新排序並給名次 */
export function applyTiebreaks<S extends Standing>(standings: readonly S[], tiebreak: readonly TiebreakRow[]): S[] {
  const rows = [...standings];
  for (const { info, rows: groupRows } of groupsOf(tiebreak).values()) {
    const start = info.lo - 1;
    const slice = rows.slice(start, info.hi);
    const ids = slice.map((s) => s.entryId);
    const mini = roundRobinStandings(ids, groupRows);
    if (!mini || slice.length !== info.hi - info.lo + 1) continue;
    // 主賽程已鎖定，這組選手應該正好佔住這段名次；對不上就不套用
    const participants = new Set(groupRows.flatMap((r) => [r.player1, r.player2]));
    if (!ids.every((id) => participants.has(id))) continue;
    const order = mini.map((s) => s.entryId);
    for (const unit of tiebreakEliminationUnits(groupRows)) {
      const decided = eliminationOrder(unit);
      if (!decided) continue;
      const from = unit.lo - info.lo;
      const segment = order.slice(from, from + decided.length);
      if (segment.length === decided.length && decided.every((id) => segment.includes(id))) order.splice(from, decided.length, ...decided);
    }
    const byId = new Map(slice.map((s) => [s.entryId, s] as const));
    rows.splice(start, order.length, ...order.map((id) => byId.get(id)!));
  }
  return rows.map((row, i) => ({ ...row, rank: i + 1 }));
}
