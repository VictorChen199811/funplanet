import { describe, expect, it } from 'vitest';
import { matchLabel, tiebreakSections } from '@funplanet/shared';
import { expectedEliminationPlayers, matchKey, type MatchResult, type PlannedMatch } from './bracket.js';
import { finalPlacements } from './placements.js';
import { computeStandings, type PlayedMatch } from './standings.js';
import { applyTiebreaks, nextTiebreakMatches, tieGroups, tiebreakEliminationUnits, type TieOptions, type TiebreakRow } from './tiebreak.js';

const win = (a: number, b: number, s1 = 4, s2 = 0): MatchResult & PlayedMatch => ({
  round: 1,
  slot: 0,
  bracket: 'main',
  player1: a,
  player2: b,
  winner: a,
  score1: s1,
  score2: s2,
  isBye: false,
});

/** 1→2→3→1 三角循環，比分都一樣：三人完全同分 */
const cycle = [win(1, 2), win(2, 3), win(3, 1)];
const open = (participants: number, extra: Partial<TieOptions> = {}): TieOptions => ({ participants, playoffSize: null, cut: null, ...extra });

/** 模擬 API：反覆產生下一批加賽、把能打的場次打完（勝方 4:0），淘汰賽依結果補上後續對手，直到沒有新場次 */
function settle(table: ReturnType<typeof computeStandings>, options: TieOptions, pick: (m: PlannedMatch) => number): TiebreakRow[] {
  const rows: TiebreakRow[] = [];
  for (let guard = 0; guard < 50; guard++) {
    for (const unit of tiebreakEliminationUnits(rows)) {
      const expected = expectedEliminationPlayers(unit.layout, unit.local);
      for (const l of unit.local) {
        const next = expected.get(matchKey(l));
        if (!next || l.source.winner !== null) continue;
        Object.assign(l.source, { player1: next.player1, player2: next.player2 }, next.winner !== undefined ? { winner: next.winner } : {});
      }
    }
    const ready = rows.find((m) => m.player1 !== null && m.player2 !== null && m.winner === null);
    if (ready) {
      const winner = pick(ready);
      const first = ready.player1 === winner;
      Object.assign(ready, { winner, score1: first ? 4 : 0, score2: first ? 0 : 4 });
      continue;
    }
    const next = nextTiebreakMatches(table, rows, options);
    if (next.length === 0) return rows;
    rows.push(...next.map((m) => ({ ...m })));
  }
  throw new Error('加賽打不完');
}

/** 依對戰組合決定勝方：key 是「小號-大號」 */
const byPair = (winners: Record<string, number>) => (m: PlannedMatch) => winners[`${Math.min(m.player1!, m.player2!)}-${Math.max(m.player1!, m.player2!)}`]!;

describe('循環賽同分加賽', () => {
  it('勝場、得失分、總得分都相同才算同分；冠軍同分叫冠軍賽', () => {
    const table = computeStandings([1, 2, 3, 4], [...cycle, win(1, 4), win(2, 4), win(3, 4)], { useBuchholz: false });
    expect(tieGroups(table, open(4))).toEqual([{ kind: 'place', lo: 1, hi: 3, entryIds: [1, 2, 3] }]);
    // 總得分不同就不加賽
    const uneven = computeStandings([1, 2, 3], [win(1, 2, 4, 0), win(2, 3, 4, 1), win(3, 1, 4, 2)], { useBuchholz: false });
    expect(tieGroups(uneven, open(3))).toEqual([]);
  });

  it('有決賽圈：整組都晉級不加賽，卡在晉級線上打資格賽；名次範圍外不加賽', () => {
    const table = computeStandings([1, 2, 3, 4], [...cycle, win(1, 4), win(2, 4), win(3, 4)], { useBuchholz: false });
    expect(tieGroups(table, open(4, { playoffSize: 3 }))).toEqual([]);
    expect(tieGroups(table, open(4, { playoffSize: 2 }))).toEqual([{ kind: 'qualify', lo: 1, hi: 3, entryIds: [1, 2, 3] }]);
    const bottom = computeStandings([4, 1, 2, 3], [win(4, 1), win(4, 2), win(4, 3), ...cycle], { useBuchholz: false });
    expect(tieGroups(bottom, open(4, { cut: 1 }))).toEqual([]);
    expect(tieGroups(bottom, open(4, { cut: 2 }))).toEqual([{ kind: 'place', lo: 2, hi: 4, entryIds: [1, 2, 3] }]);
  });

  it('先打小循環；小循環分出高下就不必再打淘汰賽', () => {
    const table = computeStandings([1, 2, 3], cycle, { useBuchholz: false });
    const first = nextTiebreakMatches(table, [], open(3));
    expect(first).toHaveLength(3);
    expect(first.every((m) => m.bracket === 't1-3:rr')).toBe(true);
    const rows = settle(table, open(3), (m) => Math.max(m.player1!, m.player2!));
    expect(rows).toHaveLength(3);
    expect(applyTiebreaks(table, rows).map((r) => r.entryId)).toEqual([3, 2, 1]);
  });

  it('小循環又三角循環：三人再打淘汰賽，報名最早的輪空，每個名次都分得出來', () => {
    const table = computeStandings([1, 2, 3], cycle, { useBuchholz: false });
    const pick = (m: PlannedMatch) => {
      const [a, b] = [m.player1!, m.player2!];
      if (m.bracket.endsWith(':rr')) return (a % 3) + 1 === b ? a : b;
      return a === 3 || b === 3 ? 3 : Math.min(a, b);
    };
    const rows = settle(table, open(3), pick);
    expect(rows.filter((m) => m.bracket.startsWith('t1-3:x1-3') && !m.isBye)).toHaveLength(2);
    const ranked = applyTiebreaks(table, rows);
    expect(ranked.map((r) => r.entryId)).toEqual([3, 1, 2]);
    expect(ranked.map((r) => r.rank)).toEqual([1, 2, 3]);
    expect(finalPlacements({ format: 'round_robin', options: { thirdPlaceMatch: false, placings: null }, participants: [1, 2, 3], main: cycle, playoff: [], tiebreak: rows })).toEqual(
      new Map([[3, 1], [1, 2], [2, 3]]),
    );
  });

  it('四人小循環後分成兩對同分：只有同分的兩人各打一場決定戰', () => {
    // 主賽程：9 全勝；1、2、3、4 彼此兩兩各贏一場，比分一樣 → 第 2–5 名四人同分
    const table = computeStandings([9, 1, 2, 3, 4], [win(9, 1), win(9, 2), win(9, 3), win(9, 4), win(1, 2), win(3, 4), win(2, 3), win(4, 1)], { useBuchholz: false });
    expect(tieGroups(table, open(5)).map((g) => [g.lo, g.hi])).toEqual([[2, 5]]);
    // 小循環：1、2 各 2 勝（同分），3、4 各 1 勝（同分）
    const rr = byPair({ '1-2': 1, '1-3': 1, '1-4': 4, '2-3': 2, '2-4': 2, '3-4': 3 });
    const rows = settle(table, open(5), (m) => (m.bracket.endsWith(':rr') ? rr(m) : Math.max(m.player1!, m.player2!)));
    const phases = [...new Set(rows.map((m) => m.bracket))].sort();
    expect(phases).toEqual(['t2-5:rr', 't2-5:x2-3', 't2-5:x4-5']);
    expect(applyTiebreaks(table, rows).map((r) => r.entryId)).toEqual([9, 2, 1, 4, 3]);
  });

  it('名稱：冠軍賽、資格賽、小循環輪次、再同分淘汰賽與排位賽', () => {
    expect(matchLabel({ stage: 'tiebreak', bracket: 't1-2:rr', round: 1 })).toBe('冠軍賽');
    expect(matchLabel({ stage: 'tiebreak', bracket: 't1-3:rr', round: 2 })).toBe('冠軍賽 小循環 第 2 輪');
    expect(matchLabel({ stage: 'tiebreak', bracket: 'q2-3:rr', round: 1 })).toBe('資格賽（第 2–3 名同分）');
    expect(matchLabel({ stage: 'tiebreak', bracket: 't1-3:x1-3', round: 1 })).toBe('冠軍賽（小循環再同分） 第 1 輪');
    expect(matchLabel({ stage: 'tiebreak', bracket: 't2-5:x2-5:p4-5', round: 1 })).toBe('加賽 第 4 名決定戰');
    const sections = tiebreakSections([
      { stage: 'tiebreak' as const, bracket: 't1-3:rr' },
      { stage: 'tiebreak' as const, bracket: 't1-3:x1-3' },
      { stage: 'tiebreak' as const, bracket: 't4-5:rr' },
    ]);
    expect(sections.map((s) => s.title)).toEqual(['冠軍賽', '第 4 名決定戰']);
    expect(sections[0]!.roundRobin).toHaveLength(1);
    expect(sections[0]!.eliminations.map((e) => [e.title, e.crown, e.matches[0]!.bracket])).toEqual([['冠軍賽（小循環再同分）', '冠軍', 'main']]);
  });
});
