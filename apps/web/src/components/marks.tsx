import { STATE_LABELS, type EventState } from '@funplanet/shared';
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

/** 名額軌道：每個點代表一段名額，黑點為已報名。列表用 dense，窄螢幕只顯示數字 */
export function SeatTrack({
  confirmed,
  capacity,
  waitlisted = 0,
  dense = false,
}: {
  confirmed: number;
  capacity: number;
  waitlisted?: number;
  dense?: boolean;
}) {
  const dots = Math.min(capacity, MAX_DOTS);
  const filled = confirmed >= capacity ? dots : Math.round((confirmed / capacity) * dots);
  const label = `已報名 ${confirmed} 人，名額 ${capacity} 人${waitlisted ? `，候補 ${waitlisted} 人` : ''}`;
  return (
    <span className={dense ? `${styles.track} ${styles.trackDense}` : styles.track} role="img" aria-label={label}>
      <span className={styles.dots} aria-hidden="true">
        {Array.from({ length: dots }, (_, i) => (
          <span key={i} className={i < filled ? styles.seatTaken : styles.seat} />
        ))}
      </span>
      <span className="num" aria-hidden="true">
        {confirmed}/{capacity}
        {waitlisted > 0 && <span className={styles.wait}>候補 {waitlisted}</span>}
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
