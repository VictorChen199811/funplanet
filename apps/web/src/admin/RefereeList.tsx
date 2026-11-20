import { GAME_LABELS, heatLabel, matchLabel, WIN_ONLY_GAMES, type Game, type HeatView, type MatchView } from '@funplanet/shared';
import { Link } from 'react-router';
import { ErrorNote, Loading } from '../components/marks';
import { useResource } from '../lib/hooks';
import styles from './Referee.module.css';

interface RefereeEvent {
  eventId: number;
  eventName: string;
  venueId: string;
  game: Game;
  matches: MatchView[];
  heats: HeatView[];
}

export function RefereeList() {
  const res = useResource<RefereeEvent[]>('/staff/referee', { pollMs: 5000 });

  return (
    <div className="page-wide">
      <h1 className="page-title">判分</h1>
      <p className="page-lede">選一場接手判分。別的裁判正在判的場次會標出名字，請不要重複接手。</p>
      {res.loading && !res.data && <Loading />}
      {res.error && <ErrorNote message={res.error} onRetry={res.reload} />}
      {res.data && res.data.length === 0 && <p className="muted">目前沒有進行中的賽事。</p>}
      {res.data?.map((e) => (
        <section key={e.eventId} className="section">
          <h2 className="section-title">
            {e.eventName}　<span className="muted">{GAME_LABELS[e.game]}</span>
          </h2>
          {e.heats.length > 0 && (
            <ul className={styles.queue}>
              {e.heats.map((h) => (
                <li key={h.id}>
                  <Link to={`/admin/heats/${h.id}`} className={h.status === 'live' ? styles.queueLive : styles.queueItem}>
                    <span className={styles.queueRound}>{heatLabel(h)}</span>
                    <span className={styles.queuePlayers}>
                      {h.lanes.map((l) => (
                        <strong key={l.lane}>{l.player?.name}</strong>
                      ))}
                    </span>
                    <span className={styles.queueState}>{h.status === 'live' ? `${h.refereeName ?? '裁判'} 記錄中` : `${h.lanes.length} 人．等待裁判`}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {e.heats.length > 0 ? null : e.matches.length === 0 ? (
            <p className="muted">這一輪的場次都完賽了，等待下一輪對手確定。</p>
          ) : (
            <ul className={styles.queue}>
              {e.matches.map((m) => {
                return (
                  <li key={m.id}>
                    <Link to={`/admin/matches/${m.id}`} className={m.status === 'live' ? styles.queueLive : styles.queueItem}>
                      <span className={styles.queueRound}>{matchLabel(m)}</span>
                      <span className={styles.queuePlayers}>
                        <strong>{m.player1?.name}</strong>
                        <span className="muted">對</span>
                        <strong>{m.player2?.name}</strong>
                      </span>
                      <span className={styles.queueState}>
                        {m.status === 'live'
                          ? `${m.refereeName ?? '裁判'} 判分中${WIN_ONLY_GAMES.includes(e.game) ? '' : `　${m.score1} : ${m.score2}`}`
                          : '等待裁判'}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
