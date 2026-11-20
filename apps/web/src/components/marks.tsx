import { STATE_LABELS, type EventState, type EventSummary } from '@funplanet/shared';
import styles from './marks.module.css';

/** 報名中是空心環、進行中是實心點、結束的只剩灰字 */
export function StatusMark({ state }: { state: EventState }) {
  const shape = state === 'registration' ? 'ring' : state === 'check_in' || state === 'running' ? 'dot' : 'none';
  return (
    <span className={state === 'finished' || state === 'cancelled' ? styles.statusEnded : styles.status}>
      {shape !== 'none' && <span className={shape === 'ring' ? styles.ring : styles.dot} aria-hidden="true" />}
      {STATE_LABELS[state]}
    </span>
  );
}

const MAX_DOTS = 16;

type SeatFields = Pick<EventSummary, 'confirmed' | 'capacity' | 'seats' | 'teamSize' | 'waitlisted'>;

/** 可收人數與每隊人數；舊版 API 沒有這兩個欄位時退回一人一個名額 */
export function seatInfo(event: SeatFields): { seats: number; teamSize: number | null } {
  return { seats: event.seats ?? event.capacity, teamSize: event.teamSize ?? null };
}

/** 團體賽一人一筆報名，名額卻是隊伍數：已報名的人數換算成佔掉幾隊（不足一隊也算一隊） */
export function teamsTaken(confirmed: number, teamSize: number): number {
  return Math.ceil(confirmed / teamSize);
}

/**
 * 名額軌道：每個點代表一段名額，黑點為已報名。列表用 dense，窄螢幕只顯示數字。
 * 團體賽的名額以隊伍計，數字顯示佔掉幾隊。
 */
export function SeatTrack({
  event,
  dense = false,
}: {
  event: SeatFields;
  dense?: boolean;
}) {
  const { confirmed, capacity, waitlisted } = event;
  const { seats, teamSize } = seatInfo(event);
  const dots = Math.min(capacity, MAX_DOTS);
  const filled = confirmed >= seats ? dots : Math.round((confirmed / seats) * dots);
  const taken = teamSize ? teamsTaken(confirmed, teamSize) : confirmed;
  const label = teamSize
    ? `已報名 ${confirmed} 人，佔 ${taken} 隊名額（每隊 ${teamSize} 人），名額 ${capacity} 隊${waitlisted ? `，候補 ${waitlisted} 人` : ''}`
    : `已報名 ${confirmed} 人，名額 ${capacity} 人${waitlisted ? `，候補 ${waitlisted} 人` : ''}`;
  return (
    <span className={dense ? `${styles.track} ${styles.trackDense}` : styles.track} role="img" aria-label={label}>
      <span className={styles.dots} aria-hidden="true">
        {Array.from({ length: dots }, (_, i) => (
          <span key={i} className={i < filled ? styles.seatTaken : styles.seat} />
        ))}
      </span>
      <span className="num" aria-hidden="true">
        {taken}/{capacity}
        {teamSize !== null && ' 隊'}
        {waitlisted > 0 && <span className={styles.wait}>候補 {waitlisted}{teamSize !== null && ' 人'}</span>}
      </span>
    </span>
  );
}

export function Loading({ label = '載入中' }: { label?: string }) {
  return (
    <p className={styles.loading} role="status">
      {label}
    </p>
  );
}

export function ErrorNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="notice notice-error" role="alert">
      <p>{message}</p>
      {onRetry && (
        <button type="button" className="btn-link" onClick={onRetry}>
          重新載入
        </button>
      )}
    </div>
  );
}
