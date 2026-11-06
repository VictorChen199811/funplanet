import { shuffle, type Rng } from './rng.js';

export type BracketKind = 'main' | 'third';

export interface PlannedMatch {
  round: number;
  slot: number;
  bracket: BracketKind;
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
  bracket: BracketKind;
  player1: number | null;
  player2: number | null;
  winner: number | null;
}

export function matchKey(m: { bracket: BracketKind; round: number; slot: number }): string {
  return `${m.bracket}:${m.round}:${m.slot}`;
}

export function bracketSize(players: number): number {
  let size = 2;
  while (size < players) size *= 2;
  return size;
}

export function roundCount(size: number): number {
  return Math.log2(size);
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

export interface SingleEliminationOptions {
  seeding: 'registration' | 'random';
  thirdPlaceMatch: boolean;
  rng?: Rng;
}

/**
 * 產生完整單淘汰賽程。entryIds 依報名順序傳入；
 * 輪空給前段種子，第一輪輪空直接晉級。
 */
export function singleEliminationPlan(entryIds: readonly number[], options: SingleEliminationOptions): PlannedMatch[] {
  if (entryIds.length < 2) throw new Error('至少需要 2 位選手才能產生賽程');
  const seeds = options.seeding === 'random' ? shuffle(entryIds, options.rng) : [...entryIds];
  const size = bracketSize(seeds.length);
  const rounds = roundCount(size);
  const order = seedOrder(size);
  const matches: PlannedMatch[] = [];

  for (let slot = 0; slot < size / 2; slot++) {
    const p1 = seeds[order[slot * 2]! - 1] ?? null;
    const p2 = seeds[order[slot * 2 + 1]! - 1] ?? null;
    const isBye = p1 === null || p2 === null;
    matches.push({
      round: 1,
      slot,
      bracket: 'main',
      player1: p1 ?? p2,
      player2: p1 === null ? null : p2,
      winner: isBye ? (p1 ?? p2) : null,
      score1: 0,
      score2: 0,
      isBye,
    });
  }

  for (let round = 2; round <= rounds; round++) {
    const count = size / 2 ** round;
    for (let slot = 0; slot < count; slot++) {
      matches.push({ round, slot, bracket: 'main', player1: null, player2: null, winner: null, score1: 0, score2: 0, isBye: false });
    }
  }

  if (options.thirdPlaceMatch && rounds >= 2) {
    matches.push({ round: rounds, slot: 0, bracket: 'third', player1: null, player2: null, winner: null, score1: 0, score2: 0, isBye: false });
  }

  const expected = expectedSingleEliminationPlayers(matches);
  for (const m of matches) {
    if (m.round === 1 && m.bracket === 'main') continue;
    const next = expected.get(matchKey(m));
    if (next) {
      m.player1 = next.player1;
      m.player2 = next.player2;
    }
  }
  return matches;
}

function loserOf(m: MatchResult): number | null {
  if (m.winner === null) return null;
  if (m.player1 === m.winner) return m.player2;
  return m.player1;
}

/**
 * 依前一輪的勝方，算出第二輪之後每場應該是誰對誰。
 * 呼叫端比對資料庫現況，有差異就更新。
 */
export function expectedSingleEliminationPlayers(
  matches: readonly MatchResult[],
): Map<string, { player1: number | null; player2: number | null }> {
  const byKey = new Map(matches.map((m) => [matchKey(m), m] as const));
  const mainRounds = Math.max(...matches.filter((m) => m.bracket === 'main').map((m) => m.round));
  const result = new Map<string, { player1: number | null; player2: number | null }>();

  for (let round = 2; round <= mainRounds; round++) {
    for (const m of matches) {
      if (m.bracket !== 'main' || m.round !== round) continue;
      const a = byKey.get(matchKey({ bracket: 'main', round: round - 1, slot: m.slot * 2 }));
      const b = byKey.get(matchKey({ bracket: 'main', round: round - 1, slot: m.slot * 2 + 1 }));
      result.set(matchKey(m), { player1: a?.winner ?? null, player2: b?.winner ?? null });
    }
  }

  const third = byKey.get(matchKey({ bracket: 'third', round: mainRounds, slot: 0 }));
  if (third) {
    const semiA = byKey.get(matchKey({ bracket: 'main', round: mainRounds - 1, slot: 0 }));
    const semiB = byKey.get(matchKey({ bracket: 'main', round: mainRounds - 1, slot: 1 }));
    result.set(matchKey(third), {
      player1: semiA ? loserOf(semiA) : null,
      player2: semiB ? loserOf(semiB) : null,
    });
  }
  return result;
}

/** 這場的結果會影響到的後續場次（單淘汰） */
export function singleEliminationDownstream(
  match: { bracket: BracketKind; round: number; slot: number },
  mainRounds: number,
): { bracket: BracketKind; round: number; slot: number }[] {
  if (match.bracket === 'third' || match.round >= mainRounds) return [];
  const out: { bracket: BracketKind; round: number; slot: number }[] = [
    { bracket: 'main', round: match.round + 1, slot: Math.floor(match.slot / 2) },
  ];
  if (match.round === mainRounds - 1) out.push({ bracket: 'third', round: mainRounds, slot: 0 });
  return out;
}
