import { isEliminationFormat, type EventFormat } from '@funplanet/shared';
import { classificationDepth, eliminationEntrants, eliminationLayout, eliminationPlacements, type MatchResult } from './bracket.js';
import { heatPlacements, type HeatResult } from './heats.js';
import { computeStandings, type PlayedMatch } from './standings.js';

export interface PlacementOptions {
  thirdPlaceMatch: boolean;
  placings: number | null;
  classifyTo?: number | null;
}

export interface PlacementInput {
  format: EventFormat;
  options: PlacementOptions;
  /** 依報名順序，作為分組賽最後的破同分依據 */
  participants: readonly number[];
  main: readonly (MatchResult & PlayedMatch)[];
  playoff: readonly MatchResult[];
  /** 分組晉級的各組結果 */
  heats?: readonly HeatResult[];
}

/**
 * 最終名次。單淘汰依籤表與排位賽；瑞士制／循環賽依戰績，
 * 有決賽圈時晉級者依決賽圈排在前面，其餘依戰績接續。
 * 設定取前 N 名時，超過的選手不給名次。
 */
export function finalPlacements(input: PlacementInput): Map<number, number> {
  const depth = classificationDepth(input.options);
  let ranks: Map<number, number>;
  if (input.format === 'heats') {
    ranks = heatPlacements(input.heats ?? []);
  } else if (isEliminationFormat(input.format)) {
    ranks = eliminationPlacements(eliminationLayout(input.participants.length, depth), input.main);
  } else {
    const standings = computeStandings(input.participants, input.main, { useBuchholz: input.format === 'swiss' });
    const qualified = eliminationEntrants(input.playoff);
    if (qualified.length >= 2) {
      ranks = eliminationPlacements(eliminationLayout(qualified.length, depth), input.playoff);
      const rest = standings.filter((s) => !qualified.includes(s.entryId));
      rest.forEach((s, i) => ranks.set(s.entryId, qualified.length + i + 1));
    } else {
      ranks = new Map(standings.map((s) => [s.entryId, s.rank] as const));
    }
  }
  // 取前 N 名不會少於這場一定要分出的名次
  const cut = input.options.placings === null ? null : Math.max(input.options.placings, input.options.classifyTo ?? 0);
  if (cut !== null) {
    for (const [id, rank] of ranks) if (rank > cut) ranks.delete(id);
  }
  return ranks;
}

/** 買命的選手每場只以最好的那條命計分；回傳要計分的報名。沒有名次的命排在最後，同名次取先報名的 */
export function bestLives(entryIds: readonly number[], owners: ReadonlyMap<number, number>, ranks: ReadonlyMap<number, number>): Set<number> {
  const best = new Map<number, number>();
  for (const id of entryIds) {
    const owner = owners.get(id) ?? -id;
    const current = best.get(owner);
    const rank = ranks.get(id) ?? Infinity;
    if (current === undefined || rank < (ranks.get(current) ?? Infinity)) best.set(owner, id);
  }
  return new Set(best.values());
}
