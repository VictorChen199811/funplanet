import { FORMAT_LABELS, type EventSummary } from '@funplanet/shared';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { formatFee, formatTime } from '../lib/format';
import { SeatTrack, StatusMark } from './marks';
import styles from './EventRow.module.css';

export function EventRow({ event, href = `/events/${event.id}`, extra }: { event: EventSummary; href?: string; extra?: ReactNode }) {
  const ended = event.state === 'finished' || event.state === 'cancelled';
  return (
    <li>
      <Link to={href} className={ended ? styles.rowEnded : styles.row}>
        <time className={`${styles.time} num`} dateTime={event.startsAt}>
          {formatTime(event.startsAt)}
        </time>
        <span className={styles.body}>
          <span className={styles.name}>{event.name}</span>
          <span className={styles.meta}>
            <StatusMark state={event.state} />
            <span>{FORMAT_LABELS[event.format]}</span>
            <span>{formatFee(event.entryFee)}</span>
            {extra}
          </span>
        </span>
        <span className={styles.seats}>
          <SeatTrack dense confirmed={event.confirmed} capacity={event.capacity} waitlisted={event.waitlisted} />
        </span>
      </Link>
    </li>
  );
}
