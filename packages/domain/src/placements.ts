import type { EventFormat } from '@funplanet/shared';
import { bracketSize, roundCount, type MatchResult } from './bracket.js';
import { computeStandings, type PlayedMatch } from './standings.js';

/**
 * 單淘汰名次：冠亞軍由決賽決定；有季軍賽時分出三、四名，
 * 沒有時準決賽敗者並列第三。其餘依淘汰輪次並列。
 */
export function singleEliminationPlacements(entryIds: readonly number[], matches: readonly MatchResult[]): Map<number, number> {
  const size = bracketSize(entryIds.length);
  const rounds = roundCount(size);
  const ranks = new Map<number, number>();

  for (const m of matches) {
    if (m.bracket !== 'main' || m.winner === null) continue;
    const loser = m.player1 === m.winner ? m.player2 : m.player1;
    if (loser === null) continue;
    ranks.set(loser, size / 2 ** m.round + 1);
  }

  const final = matches.find((m) => m.bracket === 'main' && m.round === rounds);
  if (final?.winner != null) ranks.set(final.winner, 1);

  const third = matches.find((m) => m.bracket === 'third');
  if (third?.winner != null) {
    const loser = third.player1 === third.winner ? third.player2 : third.player1;
    ranks.set(third.winner, 3);
    if (loser !== null) ranks.set(loser, 4);
  }
  return ranks;
}

export function finalPlacements(
  format: EventFormat,
  entryIds: readonly number[],
  matches: readonly (MatchResult & PlayedMatch)[],
): Map<number, number> {
  if (format === 'single_elimination') return singleEliminationPlacements(entryIds, matches);
  const standings = computeStandings(entryIds, matches, { useBuchholz: format === 'swiss' });
  return new Map(standings.map((s) => [s.entryId, s.rank] as const));
}
