import { isEliminationFormat, type EventFormat } from '@funplanet/shared';
import { classificationDepth, eliminationEntrants, eliminationLayout, eliminationPlacements, firstRoundByes, type MatchResult } from './bracket.js';
import { heatPlacements, type HeatResult } from './heats.js';
import { computeStandings, type PlayedMatch } from './standings.js';
import { applyTiebreaks } from './tiebreak.js';

export interface PlacementOptions {
  thirdPlaceMatch: boolean;
  placings: number | null;
  classifyTo?: number | null;
  /** 主籤表是買命分半區排的 */
  lifeHalves?: boolean;
}

export interface PlacementInput {
  format: EventFormat;
  options: PlacementOptions;
  /** 依報名順序，作為分組賽最後的破同分依據 */
  participants: readonly number[];
  /** isBye 有傳時以它判斷首輪輪空，沒傳時看第二位是否為空 */
  main: readonly (MatchResult & PlayedMatch & { isBye?: boolean })[];
  playoff: readonly MatchResult[];
  /** 循環賽同分加賽 */
  tiebreak?: readonly (MatchResult & PlayedMatch)[];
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
    ranks = eliminationPlacements(eliminationLayout(input.participants.length, depth, input.options.lifeHalves, firstRoundByes(input.main)), input.main);
  } else {
    const table = computeStandings(input.participants, input.main, { useBuchholz: input.format === 'swiss' });
    const standings = input.tiebreak?.length ? applyTiebreaks(table, input.tiebreak) : table;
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
