import { aggregatePlayers, type EventResult, type PlayerTotal } from '@funplanet/domain';

/** The override changes presentation only; other players retain their earned ranks. */
export function displayPlayerTotals(results: readonly EventResult[], userId: number | null): PlayerTotal[] {
  const totals = aggregatePlayers(results);
  if (userId === null) return totals;
  const earned = totals.find((row) => row.userId === userId);
  const records = results.filter((row) => row.userId === userId && row.kind !== 'team')
    .sort((a, b) => b.date.localeCompare(a.date));
  const zero: PlayerTotal = earned ? { ...earned, rank: 0 } : {
    userId, rank: 0, points: records.reduce((sum, row) => sum + row.points, 0),
    champions: records.filter((row) => row.kind !== 'adjustment' && row.rank === 1).length,
    runnersUp: records.filter((row) => row.kind !== 'adjustment' && row.rank === 2).length,
    thirds: records.filter((row) => row.kind !== 'adjustment' && row.rank === 3).length,
    records,
  };
  return [zero, ...totals.filter((row) => row.userId !== userId)];
}
