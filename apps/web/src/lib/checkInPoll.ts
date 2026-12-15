import type { EntryStatus, EventState } from '@funplanet/shared';

/** 等報到期間多久重抓一次自己的報名狀態 */
export const CHECK_IN_POLL_MS = 10_000;

/** 報名期間賽事頁多久重抓一次名單與剩餘名額；報名可能開放好幾天，比等報到時慢一點 */
export const REGISTRATION_POLL_MS = 15_000;

/** 開賽前多久開始輪詢：報名可能開放好幾天，只有比賽當天才需要盯著報到狀態 */
const WINDOW_MS = 12 * 60 * 60 * 1000;

/** 這場賽事現在是否可能有人在櫃台報到：報到中，或還在報名但已接近開賽 */
export function awaitingCheckIn(state: EventState, startsAt: string, now = Date.now()): boolean {
  if (state === 'check_in') return true;
  return state === 'registration' && Date.parse(startsAt) - now < WINDOW_MS;
}

/** 還沒報到、仍有效的報名（正取或候補） */
export function isPendingCheckIn(entry: { status: EntryStatus; checkedIn: boolean }): boolean {
  return !entry.checkedIn && (entry.status === 'confirmed' || entry.status === 'waitlisted');
}
