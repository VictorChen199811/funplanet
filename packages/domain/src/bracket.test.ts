import { describe, expect, it } from 'vitest';
import {
  bracketSize,
  classificationDepth,
  eliminationDownstream,
  eliminationLayout,
  eliminationPlacements,
  expectedEliminationPlayers,
  matchKey,
  planLateEntry,
  seedOrder,
  singleEliminationPlan,
  spreadLives,
  type PlannedMatch,
} from './bracket.js';
import { finalPlacements } from './placements.js';
import { seededRng } from './rng.js';

const ids = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

/** 依籤表一路打完；pick 決定每場勝方，預設種子小的贏 */
function play(players: number, depth: number, pick: (m: PlannedMatch) => number = (m) => Math.min(m.player1!, m.player2!)) {
  const plan = singleEliminationPlan(ids(players), { seeding: 'registration', depth });
  const layout = eliminationLayout(players, depth);
  for (let pass = 0; pass < 50; pass++) {
    const expected = expectedEliminationPlayers(layout, plan);
    let changed = false;
    for (const m of plan) {
      const next = expected.get(matchKey(m));
      if (next) {
        m.player1 = next.player1;
        m.player2 = next.player2;
        if (next.winner !== undefined) m.winner = next.winner;
      }
      if (!m.isBye && m.winner === null && m.player1 !== null && m.player2 !== null) {
        m.winner = pick(m);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return { plan, layout, ranks: eliminationPlacements(layout, plan) };
}

const brackets = (plan: PlannedMatch[]) => [...new Set(plan.map((m) => m.bracket))];

describe('單淘汰', () => {
  it('種子排位讓前兩種子分在不同半區', () => {
    expect(seedOrder(4)).toEqual([1, 4, 2, 3]);
    expect(seedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
  });

  it('人數補到 2 的次方', () => {
    expect(bracketSize(5)).toBe(8);
    expect(bracketSize(8)).toBe(8);
    expect(bracketSize(23)).toBe(32);
  });

  it('輪空給前段種子並直接晉級', () => {
    const plan = singleEliminationPlan([1, 2, 3, 4, 5], { seeding: 'registration', depth: 0 });
    const first = plan.filter((m) => m.bracket === 'main' && m.round === 1);
    expect(first).toHaveLength(4);
    const byes = first.filter((m) => m.isBye);
    expect(byes.map((m) => m.winner).sort()).toEqual([1, 2, 3]);
    expect(first.every((m) => m.player1 !== null)).toBe(true);
    const round2 = plan.filter((m) => m.bracket === 'main' && m.round === 2);
    expect(round2.flatMap((m) => [m.player1, m.player2]).filter((p) => p !== null).sort()).toEqual([1, 2, 3]);
  });

  it('隨機配對使用傳入的亂數，結果可重現', () => {
    const a = singleEliminationPlan(ids(8), { seeding: 'random', depth: 0, rng: seededRng(7) });
    const b = singleEliminationPlan(ids(8), { seeding: 'random', depth: 0, rng: seededRng(7) });
    expect(a).toEqual(b);
  });

  it('準決賽敗者進季軍賽，名次分出 1 到 4', () => {
    const { plan, ranks } = play(8, 3);
    const third = plan.find((m) => m.bracket === 'p3-4')!;
    expect([third.player1, third.player2].sort()).toEqual([3, 4]);
    expect([1, 2, 3, 4].map((id) => ranks.get(id))).toEqual([1, 2, 3, 4]);
    expect(ranks.get(8)).toBe(5);
  });

  it('沒有季軍賽時準決賽敗者並列第三', () => {
    const { plan, ranks } = play(4, 0);
    expect(brackets(plan)).toEqual(['main']);
    expect(ranks.get(3)).toBe(3);
    expect(ranks.get(4)).toBe(3);
  });

  it('3 人加季軍賽：首輪敗者直接第三名，不產生打不完的季軍賽', () => {
    const { plan, ranks } = play(3, 3);
    expect(brackets(plan)).toEqual(['main']);
    expect(plan.every((m) => m.winner !== null)).toBe(true);
    expect([1, 2, 3].map((id) => ranks.get(id))).toEqual([1, 2, 3]);
  });

  it('16 人取前 12 名：排位賽分出 1 到 12 名，13 名以後並列', () => {
    const { plan, ranks } = play(16, 12);
    expect(brackets(plan).sort()).toEqual(['main', 'p11-12', 'p3-4', 'p5-6', 'p5-8', 'p7-8', 'p9-10', 'p9-12', 'p9-16'].sort());
    expect(plan.every((m) => m.winner !== null)).toBe(true);
    const places = ids(16).map((id) => ranks.get(id)!);
    expect(places.slice(0, 12)).toEqual(ids(12));
    expect(places.slice(12)).toEqual([13, 13, 13, 13]);
  });

  it('12 人取前 12 名：前 4 種子首輪輪空，每個名次都分出來', () => {
    const { plan, ranks } = play(12, 12);
    expect(plan.filter((m) => m.bracket === 'main' && m.round === 1 && m.isBye)).toHaveLength(4);
    expect(plan.every((m) => m.winner !== null)).toBe(true);
    expect(ids(12).map((id) => ranks.get(id))).toEqual(ids(12));
  });

  it('11 人取前 12 名：排位賽人數不足時給前段輪空', () => {
    const { plan, ranks } = play(11, 12);
    const group = plan.filter((m) => m.bracket === 'p9-11');
    expect(group).toHaveLength(2);
    expect(group.filter((m) => m.isBye)).toHaveLength(1);
    expect(plan.every((m) => m.winner !== null)).toBe(true);
    expect([...ranks.values()].sort((a, b) => a - b)).toEqual(ids(11));
  });

  it('取前 8 名時 9 名以後不打排位賽', () => {
    const { plan, ranks } = play(16, 8);
    expect(brackets(plan).some((b) => b.startsWith('p9'))).toBe(false);
    expect(ranks.get(9)).toBe(9);
    expect(ranks.get(16)).toBe(9);
  });

  it('季軍賽開關與取前名次取較深者', () => {
    expect(classificationDepth({ thirdPlaceMatch: true, placings: null })).toBe(3);
    expect(classificationDepth({ thirdPlaceMatch: false, placings: 12 })).toBe(12);
    expect(classificationDepth({ thirdPlaceMatch: false, placings: null })).toBe(0);
  });

  it('後續場次：準決賽影響決賽與季軍賽，首輪也會影響排位賽', () => {
    const layout = eliminationLayout(8, 8);
    expect([...eliminationDownstream(layout, { bracket: 'main', round: 2, slot: 1 })].sort()).toEqual(['main:3:0', 'p3-4:1:0']);
    const fromFirst = eliminationDownstream(layout, { bracket: 'main', round: 1, slot: 3 });
    expect(fromFirst.has('main:2:1')).toBe(true);
    expect([...fromFirst].some((k) => k.startsWith('p5-8'))).toBe(true);
    expect(eliminationDownstream(layout, { bracket: 'main', round: 3, slot: 0 }).size).toBe(0);
  });

  it('少於 2 人無法開賽', () => {
    expect(() => singleEliminationPlan([1], { seeding: 'registration', depth: 0 })).toThrow();
  });
});

describe('最終名次', () => {
  const played = (plan: PlannedMatch[]) => plan.map((m) => ({ ...m, score1: 0, score2: 0 }));

  it('取前 N 名時，超過的選手沒有名次', () => {
    const { plan } = play(16, 12);
    const ranks = finalPlacements({
      format: 'single_elimination',
      options: { thirdPlaceMatch: true, placings: 12 },
      participants: ids(16),
      main: played(plan),
      playoff: [],
    });
    expect(ranks.size).toBe(12);
    expect(ranks.get(13)).toBeUndefined();
  });

  it('鎖定至少分出前 4 名時，沒勾季軍賽也會打出第 3、4 名', () => {
    const options = { thirdPlaceMatch: false, placings: null, classifyTo: 4 };
    expect(classificationDepth(options)).toBe(4);
    const { plan } = play(8, classificationDepth(options));
    const ranks = finalPlacements({ format: 'single_elimination', options, participants: ids(8), main: played(plan), playoff: [] });
    expect([1, 2, 3, 4].map((id) => ranks.get(id))).toEqual([1, 2, 3, 4]);
  });

  it('獎項 6 個時分出前 6 名，取前幾名設得比較少也不會砍掉', () => {
    const options = { thirdPlaceMatch: true, placings: 2, classifyTo: 6 };
    const { plan } = play(8, classificationDepth(options));
    const ranks = finalPlacements({ format: 'single_elimination', options, participants: ids(8), main: played(plan), playoff: [] });
    expect(ids(6).map((id) => ranks.get(id))).toEqual([1, 2, 3, 4, 5, 6]);
    expect(ranks.get(7)).toBeUndefined();
  });

  it('決賽圈晉級者依決賽圈排名，其餘依分組賽戰績接續', () => {
    const group = [
      { round: 1, slot: 0, bracket: 'main' as const, player1: 1, player2: 6, winner: 1, score1: 4, score2: 0, isBye: false },
      { round: 1, slot: 1, bracket: 'main' as const, player1: 2, player2: 5, winner: 2, score1: 4, score2: 1, isBye: false },
      { round: 1, slot: 2, bracket: 'main' as const, player1: 3, player2: 4, winner: 3, score1: 4, score2: 2, isBye: false },
    ];
    const { plan } = play(4, 3, (m) => Math.max(m.player1!, m.player2!));
    const ranks = finalPlacements({
      format: 'swiss',
      options: { thirdPlaceMatch: true, placings: null },
      participants: ids(6),
      main: group,
      playoff: plan,
    });
    expect([4, 3, 2, 1].map((id) => ranks.get(id))).toEqual([1, 2, 3, 4]);
    expect(ranks.get(5)).toBe(5);
    expect(ranks.get(6)).toBe(6);
  });
});

describe('買命', () => {
  it('第二條命排在所有第一條命之後，輪空先給第一條命', () => {
    expect(spreadLives([1, 2, 3, 4, 5], (id) => ({ 1: 10, 2: 10, 3: 20, 4: 10, 5: 30 })[id]!)).toEqual([1, 3, 5, 2, 4]);
  });

  it('首輪不會自己打自己', () => {
    // 6 人，其中 3 人各買一條命，共 9 筆報名
    const owners = new Map([
      [1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6],
      [7, 1], [8, 2], [9, 3],
    ]);
    for (let s = 1; s <= 200; s++) {
      const plan = singleEliminationPlan(ids(9), { seeding: 'random', depth: 0, owners, rng: seededRng(s) });
      for (const m of plan.filter((p) => p.bracket === 'main' && p.round === 1 && !p.isBye)) {
        expect(owners.get(m.player1!)).not.toBe(owners.get(m.player2!));
      }
    }
  });

  it('只有同一人時無法避開，照樣產生賽程', () => {
    const plan = singleEliminationPlan([1, 2], { seeding: 'registration', depth: 0, owners: new Map([[1, 1], [2, 1]]) });
    expect(plan).toHaveLength(1);
  });
});

describe('中途補報', () => {
  const fresh = (players: number, depth: number) =>
    singleEliminationPlan(ids(players), { seeding: 'registration', depth }).map((m) => ({ ...m, started: false }));

  it('5 人：補進第 6 號種子的輪空位，對上原本輪空的 3 號種子', () => {
    const plan = planLateEntry(fresh(5, 3), 3);
    expect(plan).toMatchObject({ ok: true, target: { bracket: 'main', round: 1 }, opponent: 3 });
  });

  it('籤表已滿（8 人）時不能補', () => {
    expect(planLateEntry(fresh(8, 3), 3)).toEqual({ ok: false, reason: 'full' });
  });

  it('首輪其他場已經打完不影響補位', () => {
    const rows = fresh(5, 3);
    const real = rows.find((m) => m.round === 1 && !m.isBye)!;
    Object.assign(real, { winner: real.player1, started: true });
    expect(planLateEntry(rows, 3).ok).toBe(true);
  });

  it('輪空選手的下一場已經開打時不能補', () => {
    const rows = fresh(5, 3);
    const plan = planLateEntry(rows, 3);
    if (!plan.ok) throw new Error('應該可以補');
    const layout = eliminationLayout(6, 3);
    const next = [...eliminationDownstream(layout, plan.target)].find((key) => key.startsWith('main:2:'))!;
    rows.find((m) => matchKey(m) === next)!.started = true;
    expect(planLateEntry(rows, 3)).toEqual({ ok: false, reason: 'played' });
  });

  it('取前 12 名時，人數變多需要的排位賽列在新增，不再需要的列在刪除', () => {
    const plan = planLateEntry(fresh(11, 12), 12);
    if (!plan.ok) throw new Error('應該可以補');
    const before = new Set(eliminationLayout(11, 12).matches.map(matchKey));
    const after = new Set(eliminationLayout(12, 12).matches.map(matchKey));
    expect(plan.add.map(matchKey).sort()).toEqual([...after].filter((k) => !before.has(k)).sort());
    expect([...plan.remove].sort()).toEqual([...before].filter((k) => !after.has(k)).sort());
  });
});
