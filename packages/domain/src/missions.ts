import { MISSION_REPEATS, type MissionConfig, type MissionConfigs, type MissionKind, type MissionRepeat } from '@funplanet/shared';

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
      return {
        totalLimit: positiveOrNull(value.totalLimit),
        repeat: MISSION_REPEATS.includes(value.repeat as MissionRepeat) ? (value.repeat as MissionRepeat) : 'none',
      };
    case 'qr_single_use':
    case 'signup':
    case 'manual':
      return {};
  }
}

/** 台北時間的 YYYY-MM-DD */
function taipeiDate(at: Date): string {
  return new Date(at.getTime() + TAIPEI_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * 重複任務這一期的代號，寫進帳本的 refKey 讓同一期只能領一次；不重複的任務回傳 null。
 * 以台北時間計：每天 d:2026-11-20、每週（週一起算）w:2026-11-16、每月 m:2026-11。
 */
export function missionPeriodKey(repeat: MissionRepeat, at: Date): string | null {
  switch (repeat) {
    case 'none':
      return null;
    case 'daily':
      return `d:${taipeiDate(at)}`;
    case 'weekly':
      return `w:${taipeiDate(taipeiWeekStart(at))}`;
    case 'monthly':
      return `m:${taipeiDate(at).slice(0, 7)}`;
  }
}

/** 掃碼任務領點的帳本 refKey；重複任務多帶這一期的代號 */
export function missionClaimKey(missionId: number, userId: number, repeat: MissionRepeat, at: Date): string {
  const period = missionPeriodKey(repeat, at);
  return `mission:${missionId}:user:${userId}${period ? `:${period}` : ''}`;
}
