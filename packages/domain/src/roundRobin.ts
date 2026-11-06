export interface RoundRobinPairing {
  round: number;
  player1: number;
  player2: number;
}

/** 圓桌法：每人與其他人各打一場，人數為奇數時每輪有一人休息 */
export function roundRobinPlan(entryIds: readonly number[]): RoundRobinPairing[] {
  if (entryIds.length < 2) throw new Error('至少需要 2 位選手才能產生賽程');
  const ring: (number | null)[] = [...entryIds];
  if (ring.length % 2 === 1) ring.push(null);
  const n = ring.length;
  const out: RoundRobinPairing[] = [];

  for (let round = 1; round < n; round++) {
    for (let i = 0; i < n / 2; i++) {
      const a = ring[i]!;
      const b = ring[n - 1 - i]!;
      if (a !== null && b !== null) out.push({ round, player1: a, player2: b });
    }
    ring.splice(1, 0, ring.pop()!);
  }
  return out;
}
