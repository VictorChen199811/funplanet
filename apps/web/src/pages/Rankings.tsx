import type { Member, PlayerRanking, TeamRanking } from '@funplanet/shared';
import { useState, type ReactNode } from 'react';
import { Link, NavLink } from 'react-router';
import { Avatar } from '../components/Avatar';
import { Nickname } from '../components/Nickname';
import { ErrorNote, Loading } from '../components/marks';
import { SeasonSelect } from '../components/SeasonSelect';
import { TitleBadge } from '../components/TitleBadge';
import { useApp } from '../lib/app';
import { formatMonthDay } from '../lib/format';
import { useResource } from '../lib/hooks';
import styles from './Rankings.module.css';

function Rung({
  rank,
  avatar,
  name,
  sub,
  profile,
  points,
  detail,
}: {
  rank: number;
  avatar: ReactNode;
  name: ReactNode;
  sub: ReactNode;
  profile?: ReactNode;
  points: number;
  detail: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <li className={rank === 1 ? styles.first : rank <= 3 ? styles.top : styles.rung}>
      <button type="button" className={styles.head} aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className={`${styles.rank} num`}>{rank}</span>
        {avatar}
        <span className={styles.who}>
          <span className={styles.name}>{name}</span>
          <span className={styles.sub}>{sub}</span>
        </span>
        <span className={`${styles.points} num`}>
          {points}
          <span className={styles.unit}>分</span>
        </span>
      </button>
      {profile && <div className={styles.profile}>{profile}</div>}
      {open && <div className={styles.detail}>{detail}</div>}
    </li>
  );
}

function playerProfile(p: PlayerRanking) {
  if (!p.instagram && !p.bio) return null;
  return (
    <>
      {p.instagram && (
        <a className={styles.instagram} href={`https://www.instagram.com/${p.instagram}/`} target="_blank" rel="noopener noreferrer">
          @{p.instagram}
        </a>
      )}
      {p.bio && <p className={styles.bio}>{p.bio}</p>}
    </>
  );
}

function playerSub(p: PlayerRanking) {
  const medals = [
    p.champions > 0 ? { label: '冠軍', count: p.champions, tone: styles.gold } : null,
    p.runnersUp > 0 ? { label: '亞軍', count: p.runnersUp, tone: styles.silver } : null,
    p.thirds > 0 ? { label: '季軍', count: p.thirds, tone: styles.bronze } : null,
  ].filter((medal) => medal !== null);
  if (!p.teamName && medals.length === 0) return null;
  return (
    <>
      {p.teamName && <span>{p.teamName}</span>}
      {medals.map((medal) => (
        <span key={medal.label} className={medal.tone}>
          {medal.label} <span className="num">{medal.count}</span>
        </span>
      ))}
    </>
  );
}

function playerRecords(p: PlayerRanking) {
  return (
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
  );
}

function PlayerName({ player, yours }: { player: PlayerRanking; yours: boolean }) {
  return (
    <span className={styles.name}>
      <Nickname name={player.name} title={player.title} />
      {player.title && <TitleBadge title={player.title} className={styles.title} />}
      {yours && <span className={styles.youMark}>你</span>}
    </span>
  );
}

function PlayerLadder({ rows, mineId, className }: { rows: PlayerRanking[]; mineId?: number; className?: string }) {
  return (
    <ol className={className ?? styles.ladder}>
      {rows.map((p) => (
        <Rung
          key={p.userId}
          rank={p.rank}
          avatar={<Avatar src={p.avatarUrl} name={p.name} size={44} title={p.title} />}
          name={<PlayerName player={p} yours={p.userId === mineId} />}
          points={p.points}
          sub={playerSub(p)}
          profile={playerProfile(p)}
          detail={playerRecords(p)}
        />
      ))}
    </ol>
  );
}

function matchesName(player: PlayerRanking, query: string): boolean {
  const q = query.trim().replace(/^@/, '').toLocaleLowerCase();
  return player.name.toLocaleLowerCase().includes(q) || player.instagram.toLocaleLowerCase().includes(q);
}

function Yours({ member, loading, row }: { member: Member | null; loading: boolean; row: PlayerRanking | undefined }) {
  if (loading) return null;
  return (
    <section className={styles.mine} aria-label="你的排名">
      <h2 className={styles.mineTitle}>你的排名</h2>
      {!member && (
        <p>
          登入後可以查看自己的排名。<Link to="/account">登入</Link>
        </p>
      )}
      {member && !row && <p>這個賽季還沒有你的積分。</p>}
      {member && row && <PlayerLadder rows={[row]} mineId={member.id} />}
    </section>
  );
}

function TeamLadder({ rows }: { rows: TeamRanking[] }) {
  return (
    <ol className={styles.ladder}>
      {rows.map((t) => (
        <Rung
          key={t.teamId}
          rank={t.rank}
          avatar={<Avatar src={t.logoUrl} name={t.name} size={44} />}
          name={t.name}
          points={t.points}
          sub={`${t.members.length} 位隊員得分`}
          detail={
            <>
              {t.description && <p className={styles.teamIntro}>{t.description}</p>}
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
            </>
          }
        />
      ))}
    </ol>
  );
}

export function RankingsPage({ kind }: { kind: 'players' | 'teams' }) {
  const { config, member, memberLoading } = useApp();
  const [seasonId, setSeasonId] = useState(config.currentSeasonId);
  const [query, setQuery] = useState('');
  const params = new URLSearchParams();
  if (seasonId) params.set('season', String(seasonId));
  const path = seasonId ? `/dojo/${kind === 'players' ? 'rankings' : 'teams'}?${params}` : null;
  const players = useResource<PlayerRanking[]>(kind === 'players' ? path : null);
  const teams = useResource<TeamRanking[]>(kind === 'teams' ? path : null);
  const res = kind === 'players' ? players : teams;
  const count = kind === 'players' ? players.data?.length : teams.data?.length;
  const needle = query.trim();
  const shownPlayers = players.data?.filter((p) => (needle ? matchesName(p, needle) : true));
  const mine = member ? players.data?.find((p) => p.userId === member.id) : undefined;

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
        {kind === 'players' && (
          <label className={`field ${styles.find}`}>
            <span className="field-label">查選手</span>
            <input className="input" value={query} placeholder="名稱或 Instagram" autoComplete="off" onChange={(e) => setQuery(e.target.value)} />
          </label>
        )}
      </div>

      <p className={styles.note}>
        {kind === 'players'
          ? '每場依完賽人數套用該賽季的名次積分，同分再比冠軍、亞軍、季軍場次。點選選手查看每場紀錄。'
          : '戰隊積分是隊員在賽季中取得的積分總和。點選戰隊查看介紹與隊員得分。'}
      </p>

      {!seasonId && <p className="muted">賽季還沒開始。</p>}
      {res.loading && !res.data && <Loading label="正在載入排名" />}
      {res.error && <ErrorNote message={res.error} onRetry={res.reload} />}
      {kind === 'players' && players.data && players.data.length > 0 && <Yours member={member} loading={memberLoading} row={mine} />}
      {needle && shownPlayers && (
        <p className={styles.resultNote} aria-live="polite">
          {shownPlayers.length > 0 ? `${shownPlayers.length} 位選手` : `找不到「${needle}」`}
        </p>
      )}
      {res.data && count === 0 && <p className={styles.empty}>這個範圍內還沒有人取得積分。</p>}
      {kind === 'players' && shownPlayers && shownPlayers.length > 0 && <PlayerLadder rows={shownPlayers} mineId={member?.id} />}
      {kind === 'teams' && teams.data && <TeamLadder rows={teams.data} />}
    </div>
  );
}
