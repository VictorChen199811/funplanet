import type { EntryStatus } from '@funplanet/shared';

export interface EntryState {
  id: number;
  status: EntryStatus;
  /** 報名順序，越小越早 */
  position: number;
  checkedIn: boolean;
  reserved: boolean;
}

export function seatStatusForNewEntry(confirmedCount: number, capacity: number): 'confirmed' | 'waitlisted' {
  return confirmedCount < capacity ? 'confirmed' : 'waitlisted';
}

export function byPosition<T extends { position: number }>(a: T, b: T): number {
  return a.position - b.position;
}

/** 依目前名額，回傳應由候補轉為正取的報名，依報名順序 */
export function waitlistPromotions(entries: readonly EntryState[], capacity: number): number[] {
  const confirmed = entries.filter((e) => e.status === 'confirmed').length;
  const free = capacity - confirmed;
  if (free <= 0) return [];
  return entries
    .filter((e) => e.status === 'waitlisted')
    .sort(byPosition)
    .slice(0, free)
    .map((e) => e.id);
}

/** 候補順位，從 1 起算；不是候補時為 null */
export function waitlistPosition(entries: readonly EntryState[], entryId: number): number | null {
  const waitlist = entries.filter((e) => e.status === 'waitlisted').sort(byPosition);
  const index = waitlist.findIndex((e) => e.id === entryId);
  return index === -1 ? null : index + 1;
}

export interface RosterPlan {
  /** 依報名順序排好的參賽者 */
  participants: number[];
  /** 正取但未報到、也沒有保留席位，改記未到 */
  noShows: number[];
  /** 已報到的候補補上空位，轉為正取 */
  promoted: number[];
}

/**
 * 開賽時決定名單：已報到或保留席位的正取先入場，
 * 剩下的空位依序給已報到的候補。
 */
export function buildRoster(entries: readonly EntryState[], capacity: number): RosterPlan {
  const sorted = [...entries].sort(byPosition);
  const seated = sorted.filter((e) => e.status === 'confirmed' && (e.checkedIn || e.reserved));
  const noShows = sorted.filter((e) => e.status === 'confirmed' && !e.checkedIn && !e.reserved).map((e) => e.id);
  const free = Math.max(0, capacity - seated.length);
  const promoted = sorted
    .filter((e) => e.status === 'waitlisted' && e.checkedIn)
    .slice(0, free);
  const participants = [...seated, ...promoted].sort(byPosition).map((e) => e.id);
  return { participants, noShows, promoted: promoted.map((e) => e.id) };
}
