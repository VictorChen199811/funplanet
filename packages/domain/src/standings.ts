export interface PlayedMatch {
  player1: number | null;
  player2: number | null;
  winner: number | null;
  score1: number;
  score2: number;
  isBye: boolean;
}

export interface Standing {
  entryId: number;
  wins: number;
  losses: number;
  pointsFor: number;
  pointsAgainst: number;
  /** 對手勝場總和，瑞士制的第一破同分依據 */
  buchholz: number;
  byes: number;
  opponents: number[];
  rank: number;
}

/**
 * entryIds 依報名順序傳入，作為最後的破同分依據。
 * 只計入已有勝方的場次。
 */
export function computeStandings(
  entryIds: readonly number[],
  matches: readonly PlayedMatch[],
  options: { useBuchholz: boolean },
): Standing[] {
  const table = new Map<number, Standing>(
    entryIds.map((id) => [id, { entryId: id, wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0, buchholz: 0, byes: 0, opponents: [], rank: 0 }]),
  );

  for (const m of matches) {
    if (m.winner === null) continue;
    const a = m.player1 === null ? undefined : table.get(m.player1);
    const b = m.player2 === null ? undefined : table.get(m.player2);
    if (m.isBye) {
      const solo = a ?? b;
      if (!solo) continue;
      solo.wins += 1;
      solo.byes += 1;
      solo.pointsFor += m.player1 === solo.entryId ? m.score1 : m.score2;
      continue;
    }
    if (!a || !b) continue;
    a.pointsFor += m.score1;
    a.pointsAgainst += m.score2;
    b.pointsFor += m.score2;
    b.pointsAgainst += m.score1;
    a.opponents.push(b.entryId);
    b.opponents.push(a.entryId);
    if (m.winner === a.entryId) {
      a.wins += 1;
      b.losses += 1;
    } else {
      b.wins += 1;
      a.losses += 1;
    }
  }

  for (const s of table.values()) {
    s.buchholz = s.opponents.reduce((sum, id) => sum + (table.get(id)?.wins ?? 0), 0);
  }

  const order = new Map(entryIds.map((id, i) => [id, i] as const));
  const rows = [...table.values()].sort(
    (x, y) =>
      y.wins - x.wins ||
      (options.useBuchholz ? y.buchholz - x.buchholz : 0) ||
      y.pointsFor - y.pointsAgainst - (x.pointsFor - x.pointsAgainst) ||
      y.pointsFor - x.pointsFor ||
      order.get(x.entryId)! - order.get(y.entryId)!,
  );
  rows.forEach((row, i) => {
    row.rank = i + 1;
  });
  return rows;
}
