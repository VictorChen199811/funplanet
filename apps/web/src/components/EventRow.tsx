import { EventThumbnail } from './EventThumbnail';
import { eventFormatLabel, GAME_LABELS, type EventSummary } from '@funplanet/shared';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { formatFee, formatTime } from '../lib/format';
import { SeatTrack, StatusMark } from './marks';
import styles from './EventRow.module.css';

/** dense：手機上縮小縮圖與上下留白，一頁能看到更多場次（後台列表用） */
export function EventRow({ event, href = `/events/${event.id}`, extra, dense = false }: { event: EventSummary; href?: string; extra?: ReactNode; dense?: boolean }) {
  const ended = event.state === 'finished' || event.state === 'cancelled';
  return (
    <li>
      <Link to={href} className={`${ended ? styles.rowEnded : styles.row}${dense ? ` ${styles.dense}` : ''}`}>
        <span className={styles.thumbnail}><EventThumbnail url={event.coverUrl} /></span>
        <span className={styles.body}>
          <span className={styles.name}>{event.name}</span>
          <span className={styles.meta}>
            <time className="num" dateTime={event.startsAt}>{formatTime(event.startsAt)}</time>
            <StatusMark state={event.state} />
            <span className={styles.game} data-game={event.game}>{GAME_LABELS[event.game]}</span>
            {eventFormatLabel(event) && <span>{eventFormatLabel(event)}</span>}
            <span>{formatFee(event.entryFee)}</span>
            {extra}
          </span>
        </span>
        <span className={styles.seats}>
          <SeatTrack dense event={event} />
        </span>
      </Link>
    </li>
  );
}
