import { shuffle, type Rng } from './rng.js';
import type { Standing } from './standings.js';

/** 奇數人數輪空：記 1 勝，並給 2 得分 */
export const SWISS_BYE_SCORE = 2;

export interface SwissPairing {
  player1: number;
  player2: number | null;
}

export function swissFirstRound(
  entryIds: readonly number[],
  seeding: 'registration' | 'random',
  rng?: Rng,
): SwissPairing[] {
  const order = seeding === 'random' ? shuffle(entryIds, rng) : [...entryIds];
  const pairs: SwissPairing[] = [];
  const bye = order.length % 2 === 1 ? order.pop()! : null;
  for (let i = 0; i < order.length; i += 2) {
    pairs.push({ player1: order[i]!, player2: order[i + 1]! });
  }
  if (bye !== null) pairs.push({ player1: bye, player2: null });
  return pairs;
}

/**
 * 依目前戰績配下一輪：同分段優先、避免重複對戰，
 * 奇數人數時把輪空給排名最後、且還沒輪空過的選手。
 */
export function swissNextRound(standings: readonly Standing[]): SwissPairing[] {
  const ranked = [...standings].sort((a, b) => a.rank - b.rank);
  let pool = ranked.map((s) => s.entryId);
  const met = new Map(ranked.map((s) => [s.entryId, new Set(s.opponents)] as const));
  let bye: number | null = null;

  if (pool.length % 2 === 1) {
    const candidate = [...ranked].reverse().find((s) => s.byes === 0) ?? ranked[ranked.length - 1]!;
    bye = candidate.entryId;
    pool = pool.filter((id) => id !== bye);
  }

  const pairs = pairAvoidingRematches(pool, met, { steps: 0 }) ?? pairInOrder(pool);
  const out: SwissPairing[] = pairs.map(([a, b]) => ({ player1: a, player2: b }));
  if (bye !== null) out.push({ player1: bye, player2: null });
  return out;
}

const MAX_PAIRING_STEPS = 50_000;

function pairAvoidingRematches(
  pool: readonly number[],
  met: Map<number, Set<number>>,
  budget: { steps: number },
): [number, number][] | null {
  if (pool.length === 0) return [];
  const [first, ...rest] = pool;
  for (let i = 0; i < rest.length; i++) {
    if (++budget.steps > MAX_PAIRING_STEPS) return null;
    const opponent = rest[i]!;
    if (met.get(first!)?.has(opponent)) continue;
    const remaining = rest.filter((_, j) => j !== i);
    const tail = pairAvoidingRematches(remaining, met, budget);
    if (tail) return [[first!, opponent], ...tail];
  }
  return null;
}

function pairInOrder(pool: readonly number[]): [number, number][] {
  const pairs: [number, number][] = [];
  for (let i = 0; i < pool.length; i += 2) pairs.push([pool[i]!, pool[i + 1]!]);
  return pairs;
}
