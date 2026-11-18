import { heatLayout } from '@funplanet/shared';
import { shuffle, type Rng } from './rng.js';

/** 一個位置：第 1 輪直接是選手；之後是「第幾輪第幾組的第幾名」 */
export type HeatSeat = { entryId: number } | { round: number; slot: number; place: number };

export interface PlannedHeat {
  round: number;
  slot: number;
  final: boolean;
  advance: number;
  seats: HeatSeat[];
}

export interface HeatOptions {
  size: number;
  advance: number;
  seeding: 'registration' | 'random';
}

/**
 * 開賽時排出整棵晉級樹。
 * 每輪依序發牌分組（第 i 位進第 i mod 組數 組）；晉級者依名次蛇形排序後再發牌，
 * 讓各組第 1 名分散到不同的下一組。
 */
export function heatPlan(entryIds: readonly number[], options: HeatOptions, rng?: Rng): PlannedHeat[] {
  if (entryIds.length < 2) throw new Error('至少需要 2 位選手才能產生賽程');
  const layout = heatLayout(entryIds.length, options.size, options.advance);
  const out: PlannedHeat[] = [];
  let pool: HeatSeat[] = (options.seeding === 'random' ? shuffle(entryIds, rng) : [...entryIds]).map((entryId) => ({ entryId }));

  layout.forEach((roundLayout, i) => {
    const round = i + 1;
    const final = i === layout.length - 1;
    const groups = roundLayout.groupSizes.length;
    const heats: PlannedHeat[] = roundLayout.groupSizes.map((_, slot) => ({ round, slot, final, advance: roundLayout.advances[slot]!, seats: [] }));
    pool.forEach((seat, k) => heats[k % groups]!.seats.push(seat));
    out.push(...heats);

    const maxAdvance = Math.max(...roundLayout.advances);
    const next: HeatSeat[] = [];
    for (let place = 1; place <= maxAdvance; place++) {
      const order = place % 2 === 1 ? heats : [...heats].reverse();
      for (const h of order) if (place <= h.advance) next.push({ round, slot: h.slot, place });
    }
    pool = next;
  });
  return out;
}

export interface HeatResult {
  round: number;
  final: boolean;
  advance: number;
  /** 依名次排好的選手 */
  order: readonly number[];
}

/**
 * 最終名次：決賽組依名次排 1…N；其餘依止步的輪次由後往前，
 * 同一輪止步的選手以在組內的名次排，組內名次相同者並列。
 */
export function heatPlacements(results: readonly HeatResult[]): Map<number, number> {
  const ranks = new Map<number, number>();
  let next = 1;
  const final = results.find((r) => r.final);
  if (final) {
    final.order.forEach((id, i) => ranks.set(id, i + 1));
    next = final.order.length + 1;
  }
  const rounds = [...new Set(results.filter((r) => !r.final).map((r) => r.round))].sort((a, b) => b - a);
  for (const round of rounds) {
    const byPlace = new Map<number, number[]>();
    for (const r of results.filter((h) => h.round === round && !h.final)) {
      r.order.slice(r.advance).forEach((id, i) => {
        const place = r.advance + i + 1;
        byPlace.set(place, [...(byPlace.get(place) ?? []), id]);
      });
    }
    for (const place of [...byPlace.keys()].sort((a, b) => a - b)) {
      const ids = byPlace.get(place)!;
      for (const id of ids) ranks.set(id, next);
      next += ids.length;
    }
  }
  return ranks;
}

