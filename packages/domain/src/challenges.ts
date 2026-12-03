/** 館主挑戰的規則：無 I/O，方便單元測試 */

export interface MilestoneRule {
  id: number;
  wins: number;
  disabled?: boolean;
}

/**
 * 勝場達到門檻、還沒領過、也沒停用的里程碑，依門檻由低到高。
 * 一次跨過好幾個門檻（例如新增了比目前勝場低的里程碑）會全部列出，補發給選手。
 */
export function reachedMilestones<T extends MilestoneRule>(wins: number, milestones: readonly T[], claimed: Iterable<number>): T[] {
  const done = new Set(claimed);
  return milestones.filter((m) => !m.disabled && m.wins <= wins && !done.has(m.id)).sort((a, b) => a.wins - b.wins || a.id - b.id);
}

export interface ChallengerTally {
  userId: number;
  wins: number;
  tries: number;
}

/** 挑戰榜：勝場多的在前；同勝場時挑戰次數少的在前；兩者都相同時並列（1、1、3） */
export function rankChallengers<T extends ChallengerTally>(rows: readonly T[]): (T & { rank: number })[] {
  const sorted = [...rows].sort((a, b) => b.wins - a.wins || a.tries - b.tries || a.userId - b.userId);
  let rank = 0;
  return sorted.map((row, i) => {
    const prev = sorted[i - 1];
    if (!prev || prev.wins !== row.wins || prev.tries !== row.tries) rank = i + 1;
    return { ...row, rank };
  });
}
