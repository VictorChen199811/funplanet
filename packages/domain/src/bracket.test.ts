import { describe, expect, it } from 'vitest';
import {
  bracketSize,
  classificationDepth,
  eliminationDownstream,
  eliminationLayout,
  eliminationPlacements,
  expectedEliminationPlayers,
  firstRoundByes,
  matchKey,
  planLateEntry,
  seedOrder,
  topHalfCount,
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

describe('買命分半區', () => {
  /** persons 位選手，前 buyers 位各多買一條命；報名 id 依報名順序，第二條命接在最後 */
  function field(persons: number, buyers: number) {
    const owners = new Map<number, number>();
    for (let p = 1; p <= persons; p++) owners.set(p, p);
    for (let p = 1; p <= buyers; p++) owners.set(persons + p, p);
    return owners;
  }
  const firstRound = (plan: PlannedMatch[]) => plan.filter((m) => m.bracket === 'main' && m.round === 1);
  const half = (plan: PlannedMatch[], top: boolean) => {
    const quarter = firstRound(plan).length / 2;
    return firstRound(plan).filter((m) => (m.slot < quarter) === top);
  };
  const players = (ms: PlannedMatch[]) => ms.flatMap((m) => [m.player1, m.player2]).filter((p): p is number => p !== null);
  /** 首輪相鄰兩場（第二輪會碰頭）裡同一人的命出現在兩邊的次數 */
  const secondRoundClashes = (plan: PlannedMatch[], owners: ReadonlyMap<number, number>) => {
    const r1 = firstRound(plan).sort((x, y) => x.slot - y.slot);
    let clashes = 0;
    for (let s = 0; s < r1.length; s += 2) {
      const a = players([r1[s]!]).map((x) => owners.get(x));
      const b = players([r1[s + 1]!]).map((x) => owners.get(x));
      if (a.some((o) => b.includes(o))) clashes++;
    }
    return clashes;
  };

  it('64 人：上半區全是第一條命，買命的人兩條命分在兩邊，只會在決賽碰頭', () => {
    const owners = field(40, 24);
    for (const seeding of ['registration', 'random'] as const) {
      const plan = singleEliminationPlan([...owners.keys()], { seeding, depth: 0, owners, lifeHalves: true, rng: seededRng(3) });
      const top = players(half(plan, true));
      const bottom = players(half(plan, false));
      expect(top).toHaveLength(32);
      expect(top.every((id) => id <= 40)).toBe(true);
      // 沒買命的 8 位移到下半區，買命的第一條命都在上半區
      expect(top.filter((id) => id <= 24)).toHaveLength(24);
      expect(bottom.filter((id) => id > 40)).toHaveLength(24);
      expect(plan.some((m) => m.isBye)).toBe(false);
    }
  });

  it('買的命原本的下半區放不下時，輪空挪到上半區，買的命全在下半區', () => {
    // 30 人、20 人買命，共 50 筆：64 籤。原本下半區只放得下 18 條命，改成下半區放 20 條買的命
    const owners = field(30, 20);
    for (const seeding of ['registration', 'random'] as const) {
      const plan = singleEliminationPlan([...owners.keys()], { seeding, depth: 0, owners, lifeHalves: true, rng: seededRng(7) });
      const top = players(half(plan, true));
      const bottom = players(half(plan, false));
      expect(top.sort((x, y) => x - y)).toEqual(ids(30));
      expect(bottom.every((id) => id > 30)).toBe(true);
      expect(bottom).toHaveLength(20);
      // 上半區 2 個輪空給第一條命，下半區 12 個輪空給買的命，其餘 4 場買的命互打
      expect(half(plan, true).filter((m) => m.isBye)).toHaveLength(2);
      expect(half(plan, false).filter((m) => m.isBye)).toHaveLength(12);
      for (const m of firstRound(plan).filter((p) => !p.isBye)) expect(owners.get(m.player1!)).not.toBe(owners.get(m.player2!));
    }
  });

  it('買的命原本的下半區放得下時，籤表和原本一樣：輪空都在下半區', () => {
    // 34 人、14 人買命，共 48 筆：下半區 16 個位置放得下 14 條買的命
    const owners = field(34, 14);
    const plan = singleEliminationPlan([...owners.keys()], { seeding: 'registration', depth: 0, owners, lifeHalves: true });
    expect(half(plan, true).some((m) => m.isBye)).toBe(false);
    expect(half(plan, false).filter((m) => m.isBye)).toHaveLength(16);
    expect(players(half(plan, true)).every((id) => id <= 34)).toBe(true);
    expect([...firstRoundByes(plan)].sort((x, y) => x - y)).toEqual(
      eliminationLayout(48, 0, true).matches.filter((m) => m.round === 1 && m.seeds![1] === null).map((m) => m.slot),
    );
  });

  it('買的命都在下半區，下半區的輪空先給買的命', () => {
    const cases: [number, number][] = [[30, 20], [45, 10], [30, 5], [20, 2], [9, 1], [40, 24], [12, 11]];
    for (const [persons, buyers] of cases) {
      const owners = field(persons, buyers);
      for (const seeding of ['registration', 'random'] as const) {
        const plan = singleEliminationPlan([...owners.keys()], { seeding, depth: 0, owners, lifeHalves: true, rng: seededRng(persons) });
        expect(players(half(plan, true)).filter((id) => id > persons)).toEqual([]);
        const bottomByes = half(plan, false).filter((m) => m.isBye).map((m) => m.player1!);
        // 下半區的輪空不是全給了買的命，就是買的命全拿到輪空
        expect(bottomByes.filter((id) => id > persons)).toHaveLength(Math.min(bottomByes.length, buyers));
        const firstByes = firstRound(plan).filter((m) => m.isBye).map((m) => m.player1!).filter((id) => id <= persons).sort((x, y) => x - y);
        // 依報名順序排時，第一條命的輪空給報名早的；隨機抽籤時看抽籤結果
        if (seeding === 'registration') expect(firstByes).toEqual(ids(firstByes.length));
      }
    }
  });

  it('買的命比半區還多時，多出來的才放上半區', () => {
    // 20 人都買 3 條命，共 60 筆：64 籤，下半區最多 32 條，另 8 條買的命放上半區
    const owners = new Map<number, number>();
    for (let i = 1; i <= 60; i++) owners.set(i, ((i - 1) % 20) + 1);
    const plan = singleEliminationPlan([...owners.keys()], { seeding: 'random', depth: 0, owners, lifeHalves: true, rng: seededRng(5) });
    expect(players(half(plan, false)).every((id) => id > 20)).toBe(true);
    expect(players(half(plan, false))).toHaveLength(32);
    expect(players(half(plan, true)).filter((id) => id > 20)).toHaveLength(8);
  });

  it('第 45 場的名單：買的命 36 條全在下半區，首輪與第二輪都不會自己打自己', () => {
    // 1 條命 12 人、2 條命 18 人、3 條命 9 人，共 75 筆
    const owners = new Map<number, number>();
    let id = 0;
    for (let p = 1; p <= 39; p++) {
      const lives = p <= 12 ? 1 : p <= 30 ? 2 : 3;
      for (let l = 0; l < lives; l++) owners.set(++id, p);
    }
    const repeat = (x: number) => [...owners.keys()].filter((y) => owners.get(y) === owners.get(x))[0] !== x;
    for (let run = 1; run <= 200; run++) {
      const plan = singleEliminationPlan([...owners.keys()], { seeding: 'random', depth: 8, owners, lifeHalves: true, rng: seededRng(run) });
      expect(players(half(plan, true)).some(repeat)).toBe(false);
      expect(players(half(plan, false)).filter(repeat)).toHaveLength(36);
      expect(half(plan, false).filter((m) => !m.isBye)).toHaveLength(4);
      expect(secondRoundClashes(plan, owners)).toBe(0);
      for (const m of firstRound(plan).filter((p) => !p.isBye)) expect(owners.get(m.player1!)).not.toBe(owners.get(m.player2!));
    }
  });

  it('第二輪會碰頭的兩場避開同一人的命', () => {
    for (const [persons, triples] of [[12, 6], [20, 10], [30, 9], [9, 9]] as const) {
      const owners = new Map<number, number>();
      let id = 0;
      for (let p = 1; p <= persons; p++) for (let l = 0; l < (p <= triples ? 3 : 1); l++) owners.set(++id, p);
      for (let run = 1; run <= 50; run++) {
        const plan = singleEliminationPlan([...owners.keys()], { seeding: 'random', depth: 0, owners, lifeHalves: true, rng: seededRng(run * 31 + persons) });
        expect(secondRoundClashes(plan, owners), `${persons}/${triples}/${run}`).toBe(0);
      }
    }
  });

  it('任何人數都排得出合法籤表：下半區先吃輪空，吃不下才放上半區', () => {
    for (let n = 3; n <= 64; n++) {
      const layout = eliminationLayout(n, 0, true);
      const size = bracketSize(n);
      const quarter = size / 4;
      const r1 = layout.matches.filter((m) => m.bracket === 'main' && m.round === 1);
      const seeds = r1.flatMap((m) => m.seeds!).filter((x): x is number => x !== null);
      expect(new Set(seeds)).toEqual(new Set(ids(n)));
      const bottomByes = r1.filter((m) => m.slot >= quarter && m.seeds![1] === null).length;
      expect(bottomByes).toBe(Math.min(size - n, quarter));
      expect(r1.filter((m) => m.slot < quarter).flatMap((m) => m.seeds!).filter((x) => x !== null)).toHaveLength(topHalfCount(n));
    }
  });

  it('舊賽事：依賽程上的輪空重建的結構，和依人數推算的完全相同', () => {
    for (let n = 2; n <= 128; n++) {
      for (const lifeHalves of [false, true]) {
        for (const depth of [0, 3, 8, 12]) {
          const byCount = eliminationLayout(n, depth, lifeHalves);
          const standard = new Set(byCount.matches.filter((m) => m.round === 1 && m.bracket === 'main' && m.seeds![1] === null).map((m) => m.slot));
          expect(eliminationLayout(n, depth, lifeHalves, standard)).toEqual(byCount);
        }
      }
    }
  });

  it('沒傳 owners 時照標準排位', () => {
    const a = singleEliminationPlan(ids(10), { seeding: 'registration', depth: 0, lifeHalves: true });
    const b = singleEliminationPlan(ids(10), { seeding: 'registration', depth: 0 });
    expect(a).toEqual(b);
  });

  it('分半區籤表也能中途補報：第一條命補上半區、買的命補下半區', () => {
    const owners = field(30, 20);
    const plan = singleEliminationPlan([...owners.keys()], { seeding: 'registration', depth: 3, owners, lifeHalves: true });
    const rows = plan.map((m) => ({ ...m, started: false }));
    const top = planLateEntry(rows, 3, true, { half: 'top' });
    const bottom = planLateEntry(rows, 3, true, { half: 'bottom' });
    if (!top.ok || !bottom.ok) throw new Error('應該可以補');
    expect(top.target.slot).toBeLessThan(16);
    expect(bottom.target.slot).toBeGreaterThanOrEqual(16);
    // 下半區輪空的都是買的命
    expect(bottom.opponent).toBeGreaterThan(30);
  });

  it('偏好的半區沒有輪空位時改補另一半區', () => {
    // 原本的排法：輪空都在下半區
    const owners = field(34, 14);
    const rows = singleEliminationPlan([...owners.keys()], { seeding: 'registration', depth: 3, owners, lifeHalves: true }).map((m) => ({ ...m, started: false }));
    const plan = planLateEntry(rows, 3, true, { half: 'top' });
    if (!plan.ok) throw new Error('應該可以補');
    expect(plan.target.slot).toBeGreaterThanOrEqual(16);
  });

  it('沒有指定半區時照原本的規則補第 N+1 號種子的輪空位', () => {
    const owners = field(34, 14);
    const rows = singleEliminationPlan([...owners.keys()], { seeding: 'registration', depth: 3, owners, lifeHalves: true }).map((m) => ({ ...m, started: false }));
    const plan = planLateEntry(rows, 3, true);
    if (!plan.ok) throw new Error('應該可以補');
    const target = eliminationLayout(49, 3, true).matches.find((m) => m.seeds && m.seeds[1] === 49)!;
    expect(plan.target.slot).toBe(target.slot);
  });

  it('補報會對上自己的另一條命時，換下一個輪空位；都換不開就不能補', () => {
    const owners = field(34, 14);
    const rows = singleEliminationPlan([...owners.keys()], { seeding: 'registration', depth: 3, owners, lifeHalves: true }).map((m) => ({ ...m, started: false }));
    const first = planLateEntry(rows, 3, true, { half: 'bottom' });
    if (!first.ok) throw new Error('應該可以補');
    const self = owners.get(first.opponent)!;
    const next = planLateEntry(rows, 3, true, { half: 'bottom', avoid: (x) => owners.get(x) === self });
    if (!next.ok) throw new Error('應該可以補');
    expect(next.target.slot).not.toBe(first.target.slot);
    expect(owners.get(next.opponent)).not.toBe(self);
    expect(planLateEntry(rows, 3, true, { avoid: () => true })).toEqual({ ok: false, reason: 'self' });
  });

  it('輪空挪到上半區的籤表：一路打完也排得出名次，補報後也一樣', () => {
    const owners = field(30, 20);
    const plan = singleEliminationPlan([...owners.keys()], { seeding: 'random', depth: 8, owners, lifeHalves: true, rng: seededRng(11) });
    const layout = eliminationLayout(50, 8, true, firstRoundByes(plan));
    const finish = (rows: PlannedMatch[], lay: typeof layout) => {
      for (let pass = 0; pass < 50; pass++) {
        const expected = expectedEliminationPlayers(lay, rows);
        for (const m of rows) {
          const next = expected.get(matchKey(m));
          if (next) Object.assign(m, { player1: next.player1, player2: next.player2, ...(next.winner !== undefined ? { winner: next.winner } : {}) });
          if (!m.isBye && m.winner === null && m.player1 !== null && m.player2 !== null) m.winner = Math.min(m.player1, m.player2);
        }
      }
      return eliminationPlacements(lay, rows);
    };
    const ranks = finish(plan.map((m) => ({ ...m })), layout);
    for (const r of [1, 2, 3, 4, 5, 6, 7, 8]) expect([...ranks.values()].filter((x) => x === r)).toHaveLength(1);
    expect(ranks.size).toBe(50);

    // 補一條買的命進下半區後，依實際輪空重建的結構照樣打得完
    const late = planLateEntry(plan.map((m) => ({ ...m, started: false })), 8, true, { half: 'bottom' });
    if (!late.ok) throw new Error('應該可以補');
    const rows = plan.map((m) => ({ ...m }));
    const target = rows.find((m) => matchKey(m) === matchKey(late.target))!;
    Object.assign(target, { player2: 999, isBye: false, winner: null });
    const after = finish(rows, eliminationLayout(51, 8, true, firstRoundByes(rows)));
    expect(after.size).toBe(51);
    for (const r of [1, 2, 3, 4, 5, 6, 7, 8]) expect([...after.values()].filter((x) => x === r)).toHaveLength(1);
  });

  it('打完可以排出名次', () => {
    const owners = field(12, 5);
    const plan = singleEliminationPlan([...owners.keys()], { seeding: 'registration', depth: 4, owners, lifeHalves: true });
    const layout = eliminationLayout(17, 4, true);
    for (let pass = 0; pass < 50; pass++) {
      const expected = expectedEliminationPlayers(layout, plan);
      for (const m of plan) {
        const next = expected.get(matchKey(m));
        if (next) Object.assign(m, { player1: next.player1, player2: next.player2, ...(next.winner !== undefined ? { winner: next.winner } : {}) });
        if (m.winner === null && m.player1 !== null && m.player2 !== null) m.winner = Math.min(m.player1, m.player2);
      }
    }
    const ranks = eliminationPlacements(layout, plan);
    expect([...ranks.values()].filter((r) => r === 1)).toHaveLength(1);
    expect([1, 2, 3, 4].every((r) => [...ranks.values()].includes(r))).toBe(true);
  });
});

describe('指定兩人只在冠亞戰相遇', () => {
  /** 主籤表首輪每位選手在上半區（0）或下半區（1） */
  const halfOf = (plan: PlannedMatch[], players: number) => {
    const quarter = bracketSize(players) / 4;
    const out = new Map<number, number>();
    for (const m of plan) {
      if (m.bracket !== 'main' || m.round !== 1) continue;
      for (const p of [m.player1, m.player2]) if (p !== null) out.set(p, m.slot < quarter ? 0 : 1);
    }
    return out;
  };

  it('不論人數、抽籤結果與挑哪兩人，兩人都在不同半區，且每人恰好出現一次', () => {
    for (let players = 3; players <= 20; players++) {
      for (let seed = 1; seed <= 5; seed++) {
        for (const [a, b] of [[1, 2], [1, players], [players - 1, players], [2, 3]] as const) {
          const plan = singleEliminationPlan(ids(players), { seeding: 'random', depth: 4, rng: seededRng(seed), apart: [a, b] });
          const half = halfOf(plan, players);
          expect(half.size).toBe(players);
          expect(half.get(a)).not.toBe(half.get(b));
        }
      }
    }
  });

  it('依報名順序排種子時，已經分開的兩人不動籤表', () => {
    const plain = singleEliminationPlan(ids(8), { seeding: 'registration', depth: 0 });
    const apart = singleEliminationPlan(ids(8), { seeding: 'registration', depth: 0, apart: [1, 2] });
    expect(apart).toEqual(plain);
  });

  it('能不改輪空就不改：被換走的人拿到和原本一樣的輪空與否', () => {
    // 6 人：種子 1、2 輪空，3–6 首輪對打；指定 3、6（同在下半區對打）
    const plan = singleEliminationPlan(ids(6), { seeding: 'registration', depth: 0, apart: [3, 6] });
    const half = halfOf(plan, 6);
    expect(half.get(3)).not.toBe(half.get(6));
    const byes = plan.filter((m) => m.round === 1 && m.isBye).map((m) => m.player1).sort();
    expect(byes).toEqual([1, 2]);
  });

  it('買命分半區時，兩人仍分在不同半區，首輪不會同一人自己對打', () => {
    // 1、2 各買兩條命（5、6 是他們的第二條命）
    const owners = new Map([[1, 1], [2, 2], [3, 3], [4, 4], [5, 1], [6, 2], [7, 7], [8, 8], [9, 9]]);
    for (let seed = 1; seed <= 20; seed++) {
      const plan = singleEliminationPlan(ids(9), { seeding: 'random', depth: 0, rng: seededRng(seed), owners, lifeHalves: true, apart: [1, 2] });
      const half = halfOf(plan, 9);
      expect(half.get(1)).not.toBe(half.get(2));
      for (const m of plan.filter((x) => x.round === 1 && !x.isBye)) expect(owners.get(m.player1!)).not.toBe(owners.get(m.player2!));
    }
  });
});
