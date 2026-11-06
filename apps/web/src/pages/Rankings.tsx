import type { PlayerRanking, TeamRanking } from '@funplanet/shared';
import { useState, type ReactNode } from 'react';
import { Link, NavLink } from 'react-router';
import { ErrorNote, Loading } from '../components/marks';
import { SeasonSelect } from '../components/SeasonSelect';
import { useApp } from '../lib/app';
import { formatMonthDay } from '../lib/format';
import { useResource } from '../lib/hooks';
import styles from './Rankings.module.css';

function Rung({ rank, name, sub, points, detail }: { rank: number; name: string; sub: ReactNode; points: number; detail: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <li className={rank === 1 ? styles.first : rank <= 3 ? styles.top : styles.rung}>
      <button type="button" className={styles.head} aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className={`${styles.rank} num`}>{rank}</span>
        <span className={styles.who}>
          <span className={styles.name}>{name}</span>
          <span className={styles.sub}>{sub}</span>
        </span>
        <span className={`${styles.points} num`}>
          {points}
          <span className={styles.unit}>分</span>
        </span>
      </button>
      {open && <div className={styles.detail}>{detail}</div>}
    </li>
  );
}

function PlayerLadder({ rows }: { rows: PlayerRanking[] }) {
  return (
    <ol className={styles.ladder}>
      {rows.map((p) => {
        const medals = [p.champions && `冠軍 ${p.champions}`, p.runnersUp && `亞軍 ${p.runnersUp}`, p.thirds && `季軍 ${p.thirds}`].filter(Boolean);
        return (
          <Rung
            key={p.userId}
            rank={p.rank}
            name={p.name}
            points={p.points}
            sub={[p.teamName, ...medals].filter(Boolean).join('　')}
            detail={
              <table className="table">
                <caption className="visually-hidden">{p.name} 的賽事紀錄</caption>
                <thead>
                  <tr>
                    <th scope="col">日期</th>
                    <th scope="col">賽事</th>
                    <th scope="col">名次</th>
                    <th scope="col">積分</th>
                  </tr>
                </thead>
                <tbody>
                  {p.records.map((r, i) => (
                    <tr key={r.eventId ? `e-${r.eventId}` : `a-${r.date}-${i}`}>
                      <td className="num">{formatMonthDay(r.date)}</td>
                      <td>{r.eventId ? <Link to={`/events/${r.eventId}`}>{r.eventName}</Link> : r.eventName}</td>
                      <td className="num">
                        {r.eventId ? (
                          <>
                            {r.rank}
                            <span className="muted"> / {r.participants}</span>
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="num">{r.points > 0 ? `+${r.points}` : r.points}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            }
          />
        );
      })}
    </ol>
  );
}

function TeamLadder({ rows }: { rows: TeamRanking[] }) {
  return (
    <ol className={styles.ladder}>
      {rows.map((t) => (
        <Rung
          key={t.teamId}
          rank={t.rank}
          name={t.name}
          points={t.points}
          sub={`${t.members.length} 位隊員得分`}
          detail={
            <ul className={styles.members}>
              {[...t.members]
                .sort((a, b) => b.points - a.points)
                .map((m) => (
                  <li key={m.userId}>
                    <span>{m.name}</span>
                    <span className="num">{m.points} 分</span>
                  </li>
                ))}
            </ul>
          }
        />
      ))}
    </ol>
  );
}

export function RankingsPage({ kind }: { kind: 'players' | 'teams' }) {
  const { config } = useApp();
  const [seasonId, setSeasonId] = useState(config.currentSeasonId);
  const params = new URLSearchParams();
  if (seasonId) params.set('season', String(seasonId));
  const path = seasonId ? `/dojo/${kind === 'players' ? 'rankings' : 'teams'}?${params}` : null;
  const players = useResource<PlayerRanking[]>(kind === 'players' ? path : null);
  const teams = useResource<TeamRanking[]>(kind === 'teams' ? path : null);
  const res = kind === 'players' ? players : teams;
  const count = kind === 'players' ? players.data?.length : teams.data?.length;

  return (
    <div className="page">
      <h1 className="page-title">排名</h1>
      <nav className="tabs" aria-label="排名類型">
        <NavLink to="/rankings" end className="tab">
          個人
        </NavLink>
        <NavLink to="/teams" className="tab">
          戰隊
        </NavLink>
      </nav>

      <div className={styles.filters}>
        <SeasonSelect seasons={config.seasons} value={seasonId} onChange={setSeasonId} />
      </div>

      <p className={styles.note}>
        {kind === 'players'
          ? '每場依完賽人數套用該賽季的名次積分，同分再比冠軍、亞軍、季軍場次。點選選手查看每場紀錄。'
          : '戰隊積分是隊員在賽季中取得的積分總和。點選戰隊查看隊員得分。'}
      </p>

      {!seasonId && <p className="muted">賽季還沒開始。</p>}
      {res.loading && !res.data && <Loading label="正在載入排名" />}
      {res.error && <ErrorNote message={res.error} onRetry={res.reload} />}
      {res.data && count === 0 && <p className={styles.empty}>這個範圍內還沒有人取得積分。</p>}
      {kind === 'players' && players.data && <PlayerLadder rows={players.data} />}
      {kind === 'teams' && teams.data && <TeamLadder rows={teams.data} />}
    </div>
  );
}
