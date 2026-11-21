import { placementBracket, type MatchBracket } from '@funplanet/shared';
import { shuffle, type Rng } from './rng.js';

export interface PlannedMatch {
  round: number;
  slot: number;
  bracket: MatchBracket;
  player1: number | null;
  player2: number | null;
  winner: number | null;
  score1: number;
  score2: number;
  isBye: boolean;
}

export interface MatchResult {
  round: number;
  slot: number;
  bracket: MatchBracket;
  player1: number | null;
  player2: number | null;
  winner: number | null;
}

export function matchKey(m: { bracket: string; round: number; slot: number }): string {
  return `${m.bracket}:${m.round}:${m.slot}`;
}

export function bracketSize(players: number): number {
  let size = 2;
  while (size < players) size *= 2;
  return size;
}

/** 標準種子排位：1 對最後一種子，前段種子分散到不同半區 */
export function seedOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const n = order.length * 2;
    order = order.flatMap((seed) => [seed, n + 1 - seed]);
  }
  return order;
}

/** 某場的勝方或敗方 */
export interface Feed {
  from: string;
  take: 'winner' | 'loser';
}

export interface LayoutMatch {
  bracket: MatchBracket;
  round: number;
  slot: number;
  /** 主籤表首輪依種子排入；第二位為 null 表示輪空 */
  seeds?: [number, number | null];
  /** 其餘場次由前面場次的勝敗方遞補；第二位為 null 表示輪空 */
  feeds?: [Feed, Feed | null];
}

/** 這些來源的選手都拿到 place；多於一位時並列 */
export interface PlacementRule {
  place: number;
  from: Feed[];
}

export interface EliminationLayout {
  /** 依晉級先後排列：每場的來源都在它前面 */
  matches: LayoutMatch[];
  placements: PlacementRule[];
}

/** 名次在這個數字以內的同輪敗者要加打排位賽；有季軍賽時至少到第 3 名，開賽時鎖定的 classifyTo 也要分出來 */
export function classificationDepth(options: { thirdPlaceMatch: boolean; placings: number | null; classifyTo?: number | null }): number {
  return Math.max(options.placings ?? 0, options.thirdPlaceMatch ? 3 : 0, options.classifyTo ?? 0);
}

/**
 * 單淘汰的完整結構。主籤表第 r 輪的敗者從第 size/2^r + 1 名起並列；
 * 起始名次在 depth 以內的組別再打一輪，勝方與敗方各自成組往下分，直到名次確定。
 */
export function eliminationLayout(players: number, depth: number): EliminationLayout {
  if (players < 2) throw new Error('至少需要 2 位選手才能產生賽程');
  const size = bracketSize(players);
  const rounds = Math.log2(size);
  const order = seedOrder(size);
  const matches: LayoutMatch[] = [];
  const placements: PlacementRule[] = [];

  for (let slot = 0; slot < size / 2; slot++) {
    const b = order[slot * 2 + 1]!;
    matches.push({ bracket: 'main', round: 1, slot, seeds: [order[slot * 2]!, b <= players ? b : null] });
  }
  for (let round = 2; round <= rounds; round++) {
    for (let slot = 0; slot < size / 2 ** round; slot++) {
      const prev = (s: number): Feed => ({ from: matchKey({ bracket: 'main', round: round - 1, slot: s }), take: 'winner' });
      matches.push({ bracket: 'main', round, slot, feeds: [prev(slot * 2), prev(slot * 2 + 1)] });
    }
  }

  /** 依種子預期的勝方與敗方，排位賽照預期敗者的種子排入，讓前段種子不會太早碰頭 */
  const expectedSeeds = new Map<string, { winner: number; loser: number }>();
  for (const m of matches) {
    const [a, b] = m.seeds ?? m.feeds!.map((f) => expectedSeeds.get(f!.from)!.winner);
    expectedSeeds.set(matchKey(m), { winner: Math.min(a!, b ?? Infinity), loser: Math.max(a!, b ?? 0) });
  }

  placements.push({ place: 1, from: [{ from: matchKey({ bracket: 'main', round: rounds, slot: 0 }), take: 'winner' }] });
  for (let round = 1; round <= rounds; round++) {
    const losers = matches
      .filter((m) => m.bracket === 'main' && m.round === round && !isByeSlot(m))
      .sort((x, y) => expectedSeeds.get(matchKey(x))!.loser - expectedSeeds.get(matchKey(y))!.loser)
      .map((m): Feed => ({ from: matchKey(m), take: 'loser' }));
    addGroup(size / 2 ** round + 1, losers);
  }
  return { matches, placements };

  function addGroup(lo: number, entrants: Feed[]) {
    if (entrants.length === 0) return;
    if (entrants.length === 1 || lo > depth) {
      placements.push({ place: lo, from: entrants });
      return;
    }
    const groupSize = bracketSize(entrants.length);
    const groupOrder = seedOrder(groupSize);
    const bracket = placementBracket(lo, lo + entrants.length - 1);
    const slots: { top: number; bottom: number; key: string; bye: boolean }[] = [];
    for (let slot = 0; slot < groupSize / 2; slot++) {
      const top = groupOrder[slot * 2]!;
      const bottom = groupOrder[slot * 2 + 1]!;
      const a = entrants[top - 1]!;
      const b = entrants[bottom - 1] ?? null;
      const m: LayoutMatch = { bracket, round: 1, slot, feeds: [a, b] };
      matches.push(m);
      slots.push({ top, bottom, key: matchKey(m), bye: b === null });
    }
    addGroup(
      lo,
      [...slots].sort((x, y) => x.top - y.top).map((s) => ({ from: s.key, take: 'winner' })),
    );
    addGroup(
      lo + groupSize / 2,
      slots
        .filter((s) => !s.bye)
        .sort((x, y) => x.bottom - y.bottom)
        .map((s) => ({ from: s.key, take: 'loser' })),
    );
  }
}

function isByeSlot(m: LayoutMatch): boolean {
  return m.seeds ? m.seeds[1] === null : m.feeds?.[1] === null;
}

export interface SingleEliminationOptions {
  seeding: 'registration' | 'random';
  depth: number;
  rng?: Rng;
  /** 報名屬於哪位選手；買命的同一人有多筆報名 */
  owners?: ReadonlyMap<number, number>;
}

/** 每人的第一條命排在前面，第二條命接在所有第一條命之後，依此類推；同一層維持原本順序 */
export function spreadLives(seeds: readonly number[], owner: (id: number) => number): number[] {
  const count = new Map<number, number>();
  return seeds
    .map((id, index) => {
      const tier = count.get(owner(id)) ?? 0;
      count.set(owner(id), tier + 1);
      return { id, tier, index };
    })
    .sort((a, b) => a.tier - b.tier || a.index - b.index)
    .map((s) => s.id);
}

/** 首輪若同一人的兩條命碰頭，和其他場的下半籤對調；真的換不開時（例如只剩自己）保持原樣 */
export function separateFirstRound(seeds: number[], layout: EliminationLayout, owner: (id: number) => number): void {
  const pairs = layout.matches.filter((m) => m.seeds && m.seeds[1] !== null).map((m) => [m.seeds![0] - 1, m.seeds![1]! - 1] as const);
  const clash = (a: number, b: number) => owner(seeds[a]!) === owner(seeds[b]!);
  for (const [a, b] of pairs) {
    if (!clash(a, b)) continue;
    const swap = pairs.find(([c, d]) => d !== b && owner(seeds[d]!) !== owner(seeds[a]!) && owner(seeds[b]!) !== owner(seeds[c]!));
    if (!swap) continue;
    const d = swap[1];
    [seeds[b], seeds[d]] = [seeds[d]!, seeds[b]!];
  }
}

/**
 * 產生完整單淘汰賽程。entryIds 依種子順序傳入（報名順序或分組賽名次）；
 * 輪空給前段種子，第一輪輪空直接晉級。
 */
export function singleEliminationPlan(entryIds: readonly number[], options: SingleEliminationOptions): PlannedMatch[] {
  let seeds = options.seeding === 'random' ? shuffle(entryIds, options.rng) : [...entryIds];
  const layout = eliminationLayout(seeds.length, options.depth);
  if (options.owners) {
    const owners = options.owners;
    const owner = (id: number) => owners.get(id) ?? -id;
    seeds = spreadLives(seeds, owner);
    separateFirstRound(seeds, layout, owner);
  }
  const matches: PlannedMatch[] = layout.matches.map((m) => {
    const player1 = m.seeds ? seeds[m.seeds[0] - 1]! : null;
    const player2 = m.seeds && m.seeds[1] !== null ? seeds[m.seeds[1] - 1]! : null;
    const isBye = isByeSlot(m);
    return {
      round: m.round,
      slot: m.slot,
      bracket: m.bracket,
      player1,
      player2,
      winner: m.seeds && isBye ? player1 : null,
      score1: 0,
      score2: 0,
      isBye,
    };
  });
  const expected = expectedEliminationPlayers(layout, matches);
  for (const m of matches) {
    const next = expected.get(matchKey(m));
    if (!next) continue;
    m.player1 = next.player1;
    m.player2 = next.player2;
    if (next.winner !== undefined) m.winner = next.winner;
  }
  return matches;
}

export interface ExpectedSlot {
  player1: number | null;
  player2: number | null;
  /** 只有輪空場的勝方由晉級決定 */
  winner?: number | null;
}

function pick(feed: Feed | null, state: Map<string, MatchResult>): number | null {
  if (!feed) return null;
  const m = state.get(feed.from);
  if (!m || m.winner === null) return null;
  if (feed.take === 'winner') return m.winner;
  return m.player1 === m.winner ? m.player2 : m.player1;
}

/**
 * 依已完賽的結果，算出非首輪場次每場應該是誰對誰。
 * 呼叫端比對資料庫現況，有差異就更新。
 */
export function expectedEliminationPlayers(layout: EliminationLayout, results: readonly MatchResult[]): Map<string, ExpectedSlot> {
  const state = new Map(results.map((m) => [matchKey(m), { ...m }] as const));
  const out = new Map<string, ExpectedSlot>();
  for (const m of layout.matches) {
    if (!m.feeds) continue;
    const key = matchKey(m);
    const slot: ExpectedSlot = { player1: pick(m.feeds[0], state), player2: pick(m.feeds[1], state) };
    if (m.feeds[1] === null) slot.winner = slot.player1;
    out.set(key, slot);
    const current = state.get(key);
    if (current) Object.assign(current, { player1: slot.player1, player2: slot.player2, winner: slot.winner !== undefined ? slot.winner : current.winner });
  }
  return out;
}

export function eliminationPlacements(layout: EliminationLayout, results: readonly MatchResult[]): Map<number, number> {
  const state = new Map(results.map((m) => [matchKey(m), m] as const));
  const ranks = new Map<number, number>();
  for (const rule of layout.placements) {
    for (const feed of rule.from) {
      const id = pick(feed, state);
      if (id !== null) ranks.set(id, rule.place);
    }
  }
  return ranks;
}

/** 這場的結果會影響到的所有後續場次（含輪空場之後的場次） */
export function eliminationDownstream(layout: EliminationLayout, match: { bracket: string; round: number; slot: number }): Set<string> {
  const out = new Set<string>();
  const queue = [matchKey(match)];
  while (queue.length) {
    const key = queue.pop()!;
    for (const m of layout.matches) {
      const next = matchKey(m);
      if (out.has(next) || !m.feeds?.some((f) => f?.from === key)) continue;
      out.add(next);
      queue.push(next);
    }
  }
  return out;
}

/** 主籤表首輪的選手，即這個淘汰賽的參賽者 */
export function eliminationEntrants(results: readonly MatchResult[]): number[] {
  const ids = new Set<number>();
  for (const m of results) {
    if (m.bracket !== 'main' || m.round !== 1) continue;
    if (m.player1 !== null) ids.add(m.player1);
    if (m.player2 !== null) ids.add(m.player2);
  }
  return [...ids];
}

export interface LateEntryMatch extends MatchResult {
  isBye: boolean;
  /** 已經有人判分、拿走或分出勝負（輪空自動晉級不算） */
  started: boolean;
}

export type LateEntryPlan =
  | {
      ok: true;
      /** 新選手填進的首輪輪空場 */
      target: { bracket: MatchBracket; round: number; slot: number };
      /** 原本在這個輪空位、改成和新選手對打的選手 */
      opponent: number;
      /** 人數變多後才需要的場次（排位賽等），要新增 */
      add: { bracket: MatchBracket; round: number; slot: number; isBye: boolean }[];
      /** 人數變多後不再需要的場次，要刪掉 */
      remove: string[];
    }
  | { ok: false; reason: 'full' | 'played' };

const feedsOf = (m: LayoutMatch) => JSON.stringify(m.seeds ?? m.feeds);

/**
 * 單淘汰中途加入一位選手：開賽後籤表是依人數排的，多一人時只有「第 N+1 號種子」的首輪輪空位能補，
 * 原本輪空的選手改和新選手打。籤表已滿，或補位會改動到已開打的場次時不能補。
 */
export function planLateEntry(results: readonly LateEntryMatch[], depth: number): LateEntryPlan {
  const players = eliminationEntrants(results).length;
  if (players < 2 || bracketSize(players + 1) !== bracketSize(players)) return { ok: false, reason: 'full' };
  const before = eliminationLayout(players, depth);
  const after = eliminationLayout(players + 1, depth);
  const target = after.matches.find((m) => m.seeds && m.seeds[1] === players + 1)!;
  const byKey = new Map(results.map((m) => [matchKey(m), m] as const));
  const current = byKey.get(matchKey(target));
  if (!current || !current.isBye || current.player1 === null) return { ok: false, reason: 'full' };

  const old = new Map(before.matches.map((m) => [matchKey(m), m] as const));
  const next = new Set(after.matches.map(matchKey));
  const remove = [...old.keys()].filter((key) => !next.has(key));
  const add = after.matches.filter((m) => !old.has(matchKey(m)));
  // 首輪輪空場、結構變了的場次、新增的場次，以及它們之後的所有場次，都還不能開打
  const touched = new Set<string>([...remove]);
  for (const m of after.matches) {
    const prev = old.get(matchKey(m));
    if (prev && feedsOf(prev) === feedsOf(m)) continue;
    touched.add(matchKey(m));
    for (const key of eliminationDownstream(after, m)) touched.add(key);
  }
  if ([...touched].some((key) => byKey.get(key)?.started)) return { ok: false, reason: 'played' };

  return {
    ok: true,
    target: { bracket: target.bracket, round: target.round, slot: target.slot },
    opponent: current.player1,
    add: add.map((m) => ({ bracket: m.bracket, round: m.round, slot: m.slot, isBye: isByeSlot(m) })),
    remove,
  };
}
