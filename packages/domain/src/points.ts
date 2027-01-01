export interface PointsBand {
  /** 參賽人數上限（含）。null 表示沒有上限，作為最後一檔 */
  maxParticipants: number | null;
  /** 依名次給分，第 1 名在索引 0 */
  table: number[];
}

export interface PointsRule {
  bands: PointsBand[];
}

/** 舊的兩檔格式，讀取時轉成 bands */
export interface LegacyPointsRule {
  table: number[];
  smallEventThreshold: number;
  smallTable: number[];
}

/** 對應目前榮譽戰：≤20、21–40、41 以上 */
export const DEFAULT_POINTS_RULE: PointsRule = {
  bands: [
    { maxParticipants: 20, table: [3, 1] },
    { maxParticipants: 40, table: [5, 3, 2] },
    { maxParticipants: null, table: [10, 5, 3] },
  ],
};

export function sortBands(bands: PointsBand[]): PointsBand[] {
  return [...bands].sort((a, b) => {
    if (a.maxParticipants === null) return 1;
    if (b.maxParticipants === null) return -1;
    return a.maxParticipants - b.maxParticipants;
  });
}

/** 只有一檔時一律不設人數上限，不然人數超過就沒有名次積分 */
export function normalizePointsRule(raw: unknown): PointsRule {
  if (!raw || typeof raw !== 'object') return DEFAULT_POINTS_RULE;
  const r = raw as Record<string, unknown>;
  if (Array.isArray(r.bands)) {
    const bands = r.bands
      .map((item) => asBand(item))
      .filter((b): b is PointsBand => b !== null);
    if (bands.length === 1) return { bands: [{ ...bands[0]!, maxParticipants: null }] };
    return bands.length > 0 ? { bands: sortBands(bands) } : DEFAULT_POINTS_RULE;
  }
  if (Array.isArray(r.table)) {
    const table = ints(r.table);
    const small = ints(r.smallTable);
    const threshold = Number(r.smallEventThreshold);
    const bands: PointsBand[] = [];
    if (small.length > 0 && Number.isInteger(threshold) && threshold > 0) {
      bands.push({ maxParticipants: threshold - 1, table: small });
    }
    if (table.length > 0) bands.push({ maxParticipants: null, table });
    return bands.length > 0 ? { bands: sortBands(bands) } : DEFAULT_POINTS_RULE;
  }
  return DEFAULT_POINTS_RULE;
}

export function pointsForRank(rank: number, participants: number, rule: unknown = DEFAULT_POINTS_RULE): number {
  if (rank < 1) return 0;
  const band = bandForParticipants(normalizePointsRule(rule), participants);
  return band?.table[rank - 1] ?? 0;
}

export function bandForParticipants(rule: PointsRule, participants: number): PointsBand | undefined {
  return sortBands(rule.bands).find((b) => b.maxParticipants === null || participants <= b.maxParticipants);
}

function asBand(item: unknown): PointsBand | null {
  if (!item || typeof item !== 'object') return null;
  const b = item as Record<string, unknown>;
  const table = ints(b.table);
  if (table.length === 0) return null;
  if (b.maxParticipants === null || b.maxParticipants === undefined) return { maxParticipants: null, table };
  const max = Number(b.maxParticipants);
  if (!Number.isInteger(max) || max < 1) return null;
  return { maxParticipants: max, table };
}

function ints(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  const nums = value.map(Number);
  return nums.every((n) => Number.isInteger(n) && n >= 0) ? nums : [];
}

export interface EventResult {
  eventId: number | null;
  eventName: string;
  date: string;
  venueId: string;
  participants: number;
  userId: number;
  /** 該場報名時所屬戰隊；戰隊積分依此累計 */
  teamId: number | null;
  rank: number;
  points: number;
  /** 買命時每條命各自的名次與積分（名次好的在前）；rank 0 表示只拿參賽積分。積分調整沒有 */
  placings?: { rank: number; points: number; rankPoints: number; attendancePoints: number }[];
  /**
   * team 只計入戰隊總分，不計入個人，也不算進隊員明細；
   * club 是團體賽關掉個人積分時的名次積分，只計入戰隊，但算進隊員明細
   */
  kind?: 'event' | 'adjustment' | 'team' | 'club';
}

/** 這筆是否計入個人排行榜 */
export function countsForPlayer(r: EventResult): boolean {
  return r.kind !== 'team' && r.kind !== 'club';
}

export interface PlayerTotal {
  userId: number;
  points: number;
  champions: number;
  runnersUp: number;
  thirds: number;
  records: EventResult[];
  rank: number;
}

/** 依積分、冠軍數、亞軍數、季軍數排序；全部相同時並列 */
export function aggregatePlayers(results: readonly EventResult[]): PlayerTotal[] {
  const totals = new Map<number, PlayerTotal>();
  for (const r of results) {
    if (!countsForPlayer(r)) continue;
    const t = totals.get(r.userId) ?? { userId: r.userId, points: 0, champions: 0, runnersUp: 0, thirds: 0, records: [], rank: 0 };
    t.points += r.points;
    if (r.kind !== 'adjustment') {
      if (r.rank === 1) t.champions += 1;
      if (r.rank === 2) t.runnersUp += 1;
      if (r.rank === 3) t.thirds += 1;
    }
    t.records.push(r);
    totals.set(r.userId, t);
  }
  const rows = [...totals.values()]
    .filter((t) => t.points > 0)
    .sort((a, b) => b.points - a.points || b.champions - a.champions || b.runnersUp - a.runnersUp || b.thirds - a.thirds);
  for (const row of rows) row.records.sort((a, b) => b.date.localeCompare(a.date));
  assignTiedRanks(rows, (a, b) =>
    a.points === b.points && a.champions === b.champions && a.runnersUp === b.runnersUp && a.thirds === b.thirds,
  );
  return rows;
}

export interface TeamTotal {
  teamId: number;
  points: number;
  /** 直接加減的戰隊積分，已經包含在 points 裡 */
  adjusted: number;
  members: { userId: number; points: number }[];
  rank: number;
}

/** 傳入同一隊的紀錄。先累計每人整季得分，保留全員明細，只有加總時才限制人數。 */
export function teamScore(results: readonly EventResult[], limit: number | null) {
  const byMember = new Map<number, number>();
  let adjusted = 0;
  for (const r of results) {
    if (r.kind === 'team') adjusted += r.points;
    else byMember.set(r.userId, (byMember.get(r.userId) ?? 0) + r.points);
  }
  const members = [...byMember.entries()]
    .map(([userId, points]) => ({ userId, points }))
    .filter((m) => m.points !== 0)
    .sort((a, b) => b.points - a.points || a.userId - b.userId);
  const counted = limit === null ? members : members.slice(0, limit);
  const memberPoints = counted.reduce((sum, m) => sum + m.points, 0);
  return { members, memberPoints, adjusted, points: memberPoints + adjusted };
}

export function aggregateTeams(results: readonly EventResult[], limit: number | null = null): TeamTotal[] {
  const byTeam = new Map<number, EventResult[]>();
  for (const r of results) {
    if (r.teamId === null || r.points === 0) continue;
    const records = byTeam.get(r.teamId) ?? [];
    records.push(r);
    byTeam.set(r.teamId, records);
  }
  const rows: TeamTotal[] = [...byTeam.entries()]
    .map(([teamId, records]) => {
      const { points, adjusted, members } = teamScore(records, limit);
      return { teamId, points, adjusted, members, rank: 0 };
    })
    .filter((t) => t.points > 0)
    .sort((a, b) => b.points - a.points);
  assignTiedRanks(rows, (a, b) => a.points === b.points);
  return rows;
}

function assignTiedRanks<T extends { rank: number }>(rows: T[], same: (a: T, b: T) => boolean): void {
  rows.forEach((row, i) => {
    const prev = rows[i - 1];
    row.rank = prev && same(prev, row) ? prev.rank : i + 1;
  });
}
