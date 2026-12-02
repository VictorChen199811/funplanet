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

/**
 * 買命分半區的籤位：上半區給第一條命，下半區給第二條命以後並承接輪空。
 * 種子號碼的位置固定，人數多一位時只會把一個輪空位補上（和標準排位一樣，中途補報照常可用）：
 * 種子 1..H/2 在上半區、H/2+1..H 在下半區（這兩段遇到輪空時拿輪空，所以輪空先落在下半區），
 * H+1..3H/2 補滿上半區，3H/2+1..2H 補滿下半區。H 是半區大小。
 * 人數少於籤表的 3/4 時，下半區每場都已輪空，剩下的輪空只能放在上半區。
 */
export function halvesOrder(size: number): number[] {
  if (size < 4) return seedOrder(size);
  const h = size / 2;
  const local = seedOrder(h);
  const top = local.map((j) => (j <= h / 2 ? j : h / 2 + j));
  const bottom = local.map((j) => (j <= h / 2 ? h / 2 + j : h + j));
  return [...top, ...bottom];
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
 * 已排好的主籤表首輪有哪幾場是輪空（依 slot）。開賽後一律以賽程上實際的輪空為準，
 * 不再依人數推算：分半區時買命多，輪空位置會和人數推出來的不同。
 */
export function firstRoundByes(results: readonly (MatchResult & { isBye?: boolean })[]): Set<number> {
  const byes = new Set<number>();
  for (const m of results) {
    if (m.bracket !== 'main' || m.round !== 1) continue;
    if (m.isBye ?? m.player2 === null) byes.add(m.slot);
  }
  return byes;
}

/**
 * 單淘汰的完整結構。主籤表第 r 輪的敗者從第 size/2^r + 1 名起並列；
 * 起始名次在 depth 以內的組別再打一輪，勝方與敗方各自成組往下分，直到名次確定。
 * byes 是首輪實際輪空的場次（slot）；沒傳時依人數推算，第 N 號種子以後的籤位是輪空。
 * 傳入的輪空只改變首輪哪幾場輪空，第二輪以後的晉級路線不變。
 */
export function eliminationLayout(players: number, depth: number, lifeHalves = false, byes?: ReadonlySet<number>): EliminationLayout {
  if (players < 2) throw new Error('至少需要 2 位選手才能產生賽程');
  const size = bracketSize(players);
  const rounds = Math.log2(size);
  const order = lifeHalves ? halvesOrder(size) : seedOrder(size);
  const matches: LayoutMatch[] = [];
  const placements: PlacementRule[] = [];

  for (let slot = 0; slot < size / 2; slot++) {
    const b = order[slot * 2 + 1]!;
    const bye = byes ? byes.has(slot) : b > players;
    matches.push({ bracket: 'main', round: 1, slot, seeds: [order[slot * 2]!, bye ? null : b] });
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
  /** 買命分半區：第一條命集中在上半區，第二條命以後與輪空在下半區（需搭配 owners） */
  lifeHalves?: boolean;
  /** 管理員指定的兩筆報名：排在不同半區，最快只會在冠亞戰相遇 */
  apart?: readonly [number, number] | null;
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

/** 分半區時上半區有幾個籤位：盡量讓輪空都落在下半區，但下半區每場至少要有一位選手 */
export function topHalfCount(players: number): number {
  const size = bracketSize(players);
  if (size < 4) return 1;
  return Math.min(size / 2, players - size / 4);
}

/**
 * 依種子號碼排好的報名，分成四種籤位：
 * - 輪空一律先給第二條命以後（報名早的先），給完才輪到第一條命；下半區的輪空先發，下半區排滿才用上半區的。
 * - 要打首輪的上半區籤位給第一條命，放不下時沒買命的選手（最晚的先）移到下半區，讓買命的人兩條命分在兩邊；
 *   第一條命不夠時，由最早的第二條命以後補滿。
 * - 其餘放進下半區。
 */
export function splitLives(seeds: readonly number[], owner: (id: number) => number): number[] {
  const players = seeds.length;
  const size = bracketSize(players);
  const lives = new Map<number, number>();
  for (const id of seeds) lives.set(owner(id), (lives.get(owner(id)) ?? 0) + 1);
  // 第幾條命看報名先後（id 小的先報），不受隨機抽籤影響
  const tier = new Map<number, number>();
  const byOwner = new Map<number, number[]>();
  for (const id of seeds) byOwner.set(owner(id), [...(byOwner.get(owner(id)) ?? []), id]);
  for (const list of byOwner.values()) [...list].sort((a, b) => a - b).forEach((id, i) => tier.set(id, i));
  const ordered = seeds
    .map((id, index) => ({ id, index }))
    .sort((a, b) => tier.get(a.id)! - tier.get(b.id)! || a.index - b.index)
    .map((s) => s.id);
  const firsts = ordered.filter((id) => tier.get(id) === 0);
  const repeats = ordered.filter((id) => tier.get(id)! > 0);

  // 每個種子號碼是哪一種籤位
  type Seat = 'topBye' | 'top' | 'bottomBye' | 'bottom';
  const seatOf = new Map<number, Seat>();
  const order = halvesOrder(size);
  for (let p = 0; p < size; p += 2) {
    const top = p < size / 2;
    const [a, b] = [order[p]!, order[p + 1]!];
    if (a <= players) seatOf.set(a, b <= players ? (top ? 'top' : 'bottom') : top ? 'topBye' : 'bottomBye');
    if (b <= players) seatOf.set(b, top ? 'top' : 'bottom');
  }
  const seats = (kind: Seat) => [...seatOf.values()].filter((k) => k === kind).length;

  const byes = seats('bottomBye') + seats('topBye');
  const receivers = [...repeats, ...firsts].slice(0, byes);
  const taken = new Set(receivers);
  const restFirsts = firsts.filter((id) => !taken.has(id));
  const topCandidates = [
    ...restFirsts.filter((id) => lives.get(owner(id))! > 1),
    ...restFirsts.filter((id) => lives.get(owner(id)) === 1),
    ...repeats.filter((id) => !taken.has(id)),
  ];
  const topPlaying = topCandidates.slice(0, seats('top'));
  for (const id of topPlaying) taken.add(id);
  // 下半區輪空先放第二條命，再放沒買命的；買命的人第一條命的輪空盡量留在上半區，和自己的第二條命分開
  const bySide = [
    ...receivers.filter((id) => tier.get(id)! > 0),
    ...receivers.filter((id) => tier.get(id) === 0 && lives.get(owner(id)) === 1),
    ...receivers.filter((id) => tier.get(id) === 0 && lives.get(owner(id))! > 1),
  ];
  const groups: Record<Seat, number[]> = {
    bottomBye: bySide.slice(0, seats('bottomBye')),
    topBye: bySide.slice(seats('bottomBye')),
    top: topPlaying,
    bottom: ordered.filter((id) => !taken.has(id)),
  };
  const next: Record<Seat, number> = { bottomBye: 0, topBye: 0, top: 0, bottom: 0 };
  const out: number[] = [];
  for (let seed = 1; seed <= players; seed++) {
    const kind = seatOf.get(seed)!;
    out.push(groups[kind][next[kind]++]!);
  }
  return out;
}

/**
 * 首輪若同一人的兩條命碰頭，和其他場的下半籤對調；真的換不開時（例如只剩自己）保持原樣。
 * sameHalf 時只和同一半區的場次對調，維持分半區的安排。
 */
export function separateFirstRound(seeds: number[], layout: EliminationLayout, owner: (id: number) => number, sameHalf = false): void {
  const quarter = bracketSize(seeds.length) / 4;
  const firstRound = layout.matches.filter((m) => m.seeds && m.seeds[1] !== null);
  const pairs = firstRound.map((m) => [m.seeds![0] - 1, m.seeds![1]! - 1] as const);
  const half = firstRound.map((m) => (sameHalf && m.slot >= quarter ? 1 : 0));
  const clash = (a: number, b: number) => owner(seeds[a]!) === owner(seeds[b]!);
  for (const [i, [a, b]] of pairs.entries()) {
    if (!clash(a, b)) continue;
    const swap = pairs.find(
      ([c, d], j) => d !== b && half[j] === half[i] && owner(seeds[d]!) !== owner(seeds[a]!) && owner(seeds[b]!) !== owner(seeds[c]!),
    );
    if (!swap) continue;
    const d = swap[1];
    [seeds[b], seeds[d]] = [seeds[d]!, seeds[b]!];
  }
}

/** 首輪籤位：第 2s、2s+1 位是首輪第 s 場的兩位選手，null 表示輪空 */
type Seats = (number | null)[];

/** 依版面把種子順序的報名放進首輪籤位 */
function seatsFromSeeds(layout: EliminationLayout, seeds: readonly number[]): Seats {
  return layout.matches
    .filter((m) => m.bracket === 'main' && m.round === 1)
    .flatMap((m) => [seeds[m.seeds![0] - 1]!, m.seeds![1] === null ? null : seeds[m.seeds![1] - 1]!]);
}

function byesOf(seats: Seats): Set<number> {
  const byes = new Set<number>();
  for (let i = 0; i < seats.length; i += 2) if (seats[i + 1] === null) byes.add(i / 2);
  return byes;
}

/**
 * 分半區時下半區放幾條命。買的命（第二條命以後）原本的下半區放得下就照舊；
 * 放不下時把輪空挪去上半區，讓下半區有位置給買的命互打，買的命不會被擠到上半區。
 * 下半區最多一整個半區，上半區每場也至少要留一位選手。
 */
export function bottomHalfLives(players: number, repeats: number): number {
  const size = bracketSize(players);
  const base = players - topHalfCount(players);
  if (size < 4) return base;
  return Math.max(base, Math.min(repeats, size / 2, players - size / 4));
}

/** 依報名先後算出每筆報名是第幾條命（0 是第一條命），不受抽籤影響 */
function lifeTiers(seeds: readonly number[], owner: (id: number) => number): Map<number, number> {
  const byOwner = new Map<number, number[]>();
  for (const id of seeds) byOwner.set(owner(id), [...(byOwner.get(owner(id)) ?? []), id]);
  const tier = new Map<number, number>();
  for (const list of byOwner.values()) [...list].sort((a, b) => a - b).forEach((id, i) => tier.set(id, i));
  return tier;
}

/**
 * 買的命多到原本的下半區放不下時：下半區放 bottomLives 條買的命，其中一部分首輪互打；
 * 上半區放全部第一條命（買的命比整個半區還多時，多出來的也放上半區）。
 * 各半區照標準種子排位，前面的人拿輪空：下半區輪空先給報名早的買命，上半區先給多出來的買命、再給第一條命。
 */
function packedHalvesSeats(seeds: readonly number[], owner: (id: number) => number, bottomLives: number): Seats {
  const tier = lifeTiers(seeds, owner);
  const ordered = seeds
    .map((id, index) => ({ id, index }))
    .sort((a, b) => tier.get(a.id)! - tier.get(b.id)! || a.index - b.index)
    .map((s) => s.id);
  const firsts = ordered.filter((id) => tier.get(id) === 0);
  const repeats = ordered.filter((id) => tier.get(id)! > 0);
  const bottom = repeats.slice(0, bottomLives);
  const top = [...repeats.slice(bottomLives), ...firsts];
  const local = seedOrder(bracketSize(seeds.length) / 2);
  const place = (list: number[]): Seats => local.map((j) => (j <= list.length ? list[j - 1]! : null));
  return [...place(top), ...place(bottom)];
}

/** 首輪同一人的命碰頭時，和同一半區另一場的下半籤對調 */
function separateSeats(seats: Seats, owner: (id: number) => number): void {
  const half = seats.length / 2;
  for (let i = 0; i < seats.length; i += 2) {
    const a = seats[i]!;
    const b = seats[i + 1];
    if (b == null || owner(a) !== owner(b)) continue;
    const lo = i < half ? 0 : half;
    for (let k = lo; k < lo + half; k += 2) {
      const c = seats[k]!;
      const d = seats[k + 1];
      if (k === i || d == null || owner(d) === owner(a) || owner(b) === owner(c)) continue;
      seats[i + 1] = d;
      seats[k + 1] = b;
      break;
    }
  }
}

/**
 * 第二輪會碰頭的兩場（首輪第 2k、2k+1 場）裡有同一人的命時，把其中一場整場和同一半區另一場對調。
 * 只和輪空狀態相同的場次對調，首輪對手、誰拿輪空、上下半區都不變；真的換不開時保持原樣。
 */
export function separateSecondRound(seats: (number | null)[], owner: (id: number) => number): void {
  const count = seats.length / 2;
  const quarter = count / 2;
  if (quarter < 2) return;
  const ownersOf = (s: number) => [seats[s * 2], seats[s * 2 + 1]].filter((id): id is number => id != null).map(owner);
  const clash = (s: number, t: number) => ownersOf(s).some((o) => ownersOf(t).includes(o));
  const bye = (s: number) => seats[s * 2 + 1] == null;
  const swap = (s: number, t: number) => {
    [seats[s * 2], seats[t * 2]] = [seats[t * 2]!, seats[s * 2]!];
    [seats[s * 2 + 1], seats[t * 2 + 1]] = [seats[t * 2 + 1]!, seats[s * 2 + 1]!];
  };
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    for (let s = 0; s < count; s += 2) {
      if (!clash(s, s + 1)) continue;
      const lo = s < quarter ? 0 : quarter;
      // 兩場都可以拿去換：要打的場次少時，只換其中一場常常找不到同類型的場次
      search: for (const x of [s + 1, s]) {
        const other = x ^ 1;
        for (let t = lo; t < lo + quarter; t++) {
          if (t === s || t === s + 1 || bye(t) !== bye(x)) continue;
          // 對調後：other 和 t 原本那場碰頭，t 的鄰場和 x 原本那場碰頭
          if (clash(other, t) || clash(t ^ 1, x)) continue;
          swap(x, t);
          changed = true;
          break search;
        }
      }
    }
    if (!changed) return;
  }
}

/**
 * 買命分半區的首輪籤位。買的命在原本的下半區放得下時照 splitLives 排；
 * 放不下時改成買的命全放下半區、輪空挪到上半區。最後避開首輪與第二輪自己打自己。
 */
function halvesSeats(seeds: readonly number[], owner: (id: number) => number): Seats {
  const players = seeds.length;
  const tier = lifeTiers(seeds, owner);
  const repeats = seeds.filter((id) => tier.get(id)! > 0).length;
  const bottomLives = bottomHalfLives(players, repeats);
  let seats: Seats;
  if (bottomLives === players - topHalfCount(players)) {
    const layout = eliminationLayout(players, 0, true);
    const split = splitLives(seeds, owner);
    separateFirstRound(split, layout, owner, true);
    seats = seatsFromSeeds(layout, split);
  } else {
    seats = packedHalvesSeats(seeds, owner, bottomLives);
    separateSeats(seats, owner);
  }
  separateSecondRound(seats, owner);
  return seats;
}

/**
 * 讓指定的兩筆報名分在不同半區，兩人都一路贏才會在冠亞戰碰頭。
 * 同一半區時，把其中一人和另一半區的某位選手對調；挑選順序：
 * 首輪不會變成同一人的兩條命對打 > 輪空與否相同（不改變誰拿輪空）> 分半區時同樣是第一條命或第二條命以後 > 種子號碼最接近。
 */
export function separatePair(
  seeds: number[],
  layout: EliminationLayout,
  pair: readonly [number, number],
  owner: (id: number) => number,
  lifeHalves = false,
): void {
  const [a, b] = pair;
  if (a === b) return;
  const size = bracketSize(seeds.length);
  if (size < 4) return;
  // 種子號碼（從 0 起）→ 半區、首輪對手、是否輪空
  const half = new Map<number, number>();
  const opponent = new Map<number, number | null>();
  for (const m of layout.matches) {
    if (!m.seeds) continue;
    const side = m.slot < size / 4 ? 0 : 1;
    const [x, y] = [m.seeds[0] - 1, m.seeds[1] === null ? null : m.seeds[1] - 1];
    half.set(x, side);
    opponent.set(x, y);
    if (y !== null) {
      half.set(y, side);
      opponent.set(y, x);
    }
  }
  const ia = seeds.indexOf(a);
  const ib = seeds.indexOf(b);
  if (ia < 0 || ib < 0 || half.get(ia) !== half.get(ib)) return;

  // 第幾條命看報名先後（id 小的先報），和 splitLives 相同
  const tier = new Map<number, number>();
  const byOwner = new Map<number, number[]>();
  for (const id of seeds) byOwner.set(owner(id), [...(byOwner.get(owner(id)) ?? []), id]);
  for (const list of byOwner.values()) [...list].sort((x, y) => x - y).forEach((id, i) => tier.set(id, i));

  /** 把 seeds[from] 和 seeds[to] 對調的代價；越小越好 */
  const cost = (from: number, to: number) => {
    const swapped = (i: number) => (i === from ? seeds[to]! : i === to ? seeds[from]! : seeds[i]!);
    const clashAt = (i: number) => {
      const o = opponent.get(i);
      return o !== null && o !== undefined && owner(swapped(i)) === owner(swapped(o));
    };
    const clash = clashAt(from) || clashAt(to) ? 1 : 0;
    const bye = (opponent.get(from) === null) !== (opponent.get(to) === null) ? 1 : 0;
    const life = lifeHalves && (tier.get(seeds[from]!)! > 0) !== (tier.get(seeds[to]!)! > 0) ? 1 : 0;
    // 種子距離一定小於 k，依序比較：首輪撞同一人 > 輪空 > 第幾條命 > 種子距離
    const k = seeds.length;
    return clash * 4 * k + bye * 2 * k + life * k + Math.abs(from - to);
  };

  let best: { from: number; to: number; cost: number } | null = null;
  for (const from of [ib, ia]) {
    for (let to = 0; to < seeds.length; to++) {
      if (half.get(to) === half.get(from)) continue;
      const c = cost(from, to);
      if (!best || c < best.cost) best = { from, to, cost: c };
    }
  }
  if (!best) return;
  [seeds[best.from], seeds[best.to]] = [seeds[best.to]!, seeds[best.from]!];
}

/**
 * 產生完整單淘汰賽程。entryIds 依種子順序傳入（報名順序或分組賽名次）；
 * 輪空給前段種子，第一輪輪空直接晉級。
 */
export function singleEliminationPlan(entryIds: readonly number[], options: SingleEliminationOptions): PlannedMatch[] {
  let seeds = options.seeding === 'random' ? shuffle(entryIds, options.rng) : [...entryIds];
  const lifeHalves = Boolean(options.lifeHalves && options.owners);
  let layout: EliminationLayout;
  let seats: Seats;
  if (lifeHalves) {
    const owners = options.owners!;
    seats = halvesSeats(seeds, (id) => owners.get(id) ?? -id);
    layout = eliminationLayout(seeds.length, options.depth, true, byesOf(seats));
  } else {
    layout = eliminationLayout(seeds.length, options.depth);
    if (options.owners) {
      const owners = options.owners;
      const owner = (id: number) => owners.get(id) ?? -id;
      seeds = spreadLives(seeds, owner);
      separateFirstRound(seeds, layout, owner);
    }
    seats = seatsFromSeeds(layout, seeds);
  }
  if (options.apart) {
    const owners = options.owners;
    separatePair(seeds, layout, options.apart, (id) => owners?.get(id) ?? -id, lifeHalves);
  }
  const matches: PlannedMatch[] = layout.matches.map((m) => {
    const player1 = m.seeds ? seats[m.slot * 2]! : null;
    const player2 = m.seeds ? (seats[m.slot * 2 + 1] ?? null) : null;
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
  | { ok: false; reason: 'full' | 'played' | 'self' };

const feedsOf = (m: LayoutMatch) => JSON.stringify(m.seeds ?? m.feeds);

/** 分半區時補報的偏好：要補到哪一半區，以及不能對上誰（例如自己的另一條命） */
export interface LateEntryPreference {
  half?: 'top' | 'bottom';
  avoid?: (opponent: number) => boolean;
}

/**
 * 單淘汰中途加入一位選手：補進首輪某個輪空位，原本輪空的選手改和新選手打。樹狀圖不變，只有那場不再輪空。
 * 一般籤表補「第 N+1 號種子」的輪空位，和人數多一位時的標準排位相同。
 * 分半區時依偏好先找該半區的輪空位（第一條命補上半區、買的命補下半區），同一半區內一樣照種子順序，
 * 該半區補不了才找另一半區；對上的人在 avoid 裡時換下一個輪空位。
 * 籤表已滿，或補位會改動到已開打的場次時不能補。
 */
export function planLateEntry(
  results: readonly LateEntryMatch[],
  depth: number,
  lifeHalves = false,
  prefer: LateEntryPreference = {},
): LateEntryPlan {
  const players = eliminationEntrants(results).length;
  if (players < 2 || bracketSize(players + 1) !== bracketSize(players)) return { ok: false, reason: 'full' };
  const size = bracketSize(players);
  const order = lifeHalves ? halvesOrder(size) : seedOrder(size);
  const byes = firstRoundByes(results);
  const before = eliminationLayout(players, depth, lifeHalves, byes);
  const byKey = new Map(results.map((m) => [matchKey(m), m] as const));
  const away = (slot: number) => (lifeHalves && prefer.half && slot < size / 4 !== (prefer.half === 'top') ? 1 : 0);
  const candidates = results
    .filter((m) => m.bracket === 'main' && m.round === 1 && m.isBye && m.player1 !== null)
    .sort((a, b) => away(a.slot) - away(b.slot) || order[a.slot * 2 + 1]! - order[b.slot * 2 + 1]!);
  if (candidates.length === 0) return { ok: false, reason: 'full' };

  let played = false;
  for (const current of lifeHalves ? candidates : candidates.slice(0, 1)) {
    if (prefer.avoid?.(current.player1!)) continue;
    const after = eliminationLayout(players + 1, depth, lifeHalves, new Set([...byes].filter((s) => s !== current.slot)));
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
    if ([...touched].some((key) => byKey.get(key)?.started)) {
      played = true;
      continue;
    }
    return {
      ok: true,
      target: { bracket: 'main', round: 1, slot: current.slot },
      opponent: current.player1!,
      add: add.map((m) => ({ bracket: m.bracket, round: m.round, slot: m.slot, isBye: isByeSlot(m) })),
      remove,
    };
  }
  return { ok: false, reason: played ? 'played' : 'self' };
}
