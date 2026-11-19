import type { MissionConfig, MissionConfigs, MissionKind } from '@funplanet/shared';

const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** 這個時間點所在那一週的起點：台北時間週一 00:00 */
export function taipeiWeekStart(at: Date): Date {
  const local = new Date(at.getTime() + TAIPEI_OFFSET_MS);
  const sinceMonday = (local.getUTCDay() + 6) % 7;
  const mondayLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - sinceMonday * DAY_MS;
  return new Date(mondayLocal - TAIPEI_OFFSET_MS);
}

/** 扣掉本週已拿的點數後，這次實際能發幾點 */
export function cappedGrant(points: number, weeklyCap: number | null, usedThisWeek: number): number {
  if (points <= 0) return 0;
  if (weeklyCap === null) return points;
  return Math.max(0, Math.min(points, weeklyCap - usedThisWeek));
}

export interface MissionWindow {
  active: boolean;
  startsAt: Date | null;
  endsAt: Date | null;
}

export function missionOpen(m: MissionWindow, at: Date): boolean {
  if (!m.active) return false;
  if (m.startsAt && at < m.startsAt) return false;
  if (m.endsAt && at >= m.endsAt) return false;
  return true;
}

const positiveOrNull = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/** 依任務類型整理設定，未知欄位捨棄；讀舊資料與寫入前都會經過這裡 */
export function normalizeMissionConfig<K extends MissionKind>(kind: K, raw: unknown): MissionConfigs[K];
export function normalizeMissionConfig(kind: MissionKind, raw: unknown): MissionConfig {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  switch (kind) {
    case 'event_participation':
      return { weeklyCap: positiveOrNull(value.weeklyCap) };
    case 'qr_scan':
      return { totalLimit: positiveOrNull(value.totalLimit) };
    case 'qr_single_use':
      return {};
  }
}
