import { GAME_LABELS, parseGame, type Game, type Member, type PlayerRanking, type RankingBarImage, type TeamRanking } from '@funplanet/shared';
import { useState, type ReactNode } from 'react';
import { Link, NavLink, useSearchParams } from 'react-router';
import { Avatar } from '../components/Avatar';
import { GameTabs } from '../components/GameTabs';
import { InstagramMark } from '../components/InstagramMark';
import { teamRankFrame } from '../components/teamFrames';
import { teamRankingBar } from '../components/teamRankingBars';
import { Nickname } from '../components/Nickname';
import { ErrorNote, Loading } from '../components/marks';
import { SeasonSelect } from '../components/SeasonSelect';
import { TitleBadge } from '../components/TitleBadge';
import { useApp } from '../lib/app';
import { useResource } from '../lib/hooks';
import styles from './Rankings.module.css';

function InstagramLink({ handle }: { handle: string }) {
  return (
    <a
      className={styles.instagram}
      href={`https://www.instagram.com/${encodeURIComponent(handle)}/`}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Instagram @${handle}`}
    >
      <InstagramMark className={styles.igIcon} />
      <span>@{handle}</span>
    </a>
  );
}

function RankingBarEffect({ bar }: { bar: RankingBarImage }) {
  return (
    <picture className={styles.effect} aria-hidden="true">
      {bar.animatedUrl && <source media="(prefers-reduced-motion: reduce)" srcSet={bar.staticUrl} />}
      <img
        src={bar.animatedUrl ?? bar.staticUrl}
        alt=""
        onError={(event) => {
          if (event.currentTarget.getAttribute('src') !== bar.staticUrl) event.currentTarget.src = bar.staticUrl;
        }}
      />
    </picture>
  );
}

export function Rung({
  rank,
  avatar,
  name,
  sub,
  points,
  href,
  detail,
  bar,
  foot,
  className = '',
}: {
  rank: number;
  avatar: ReactNode;
  name: ReactNode;
  sub: ReactNode;
  points: number;
  href?: string;
  detail?: ReactNode;
  bar?: RankingBarImage | null;
  foot?: ReactNode;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const body = (
    <>
      <span className={`${styles.rank} num`}>{rank}</span>
      {avatar}
      <span className={styles.who}>
        <span className={styles.name}>{name}</span>
        {sub && <span className={styles.sub}>{sub}</span>}
      </span>
      <span className={`${styles.points} num`}>
        {points}
        <span className={styles.unit}>分</span>
      </span>
    </>
  );
  return (
    <li className={`${rank === 1 ? styles.first : rank >= 1 && rank <= 3 ? styles.top : styles.rung} ${className}`}>
      <div className={styles.plate}>
        {bar && <RankingBarEffect bar={bar} />}
        {href ? (
          <Link to={href} className={styles.head}>
            {body}
          </Link>
        ) : (
          <button type="button" className={styles.head} aria-expanded={open} onClick={() => setOpen(!open)}>
            {body}
          </button>
        )}
        {foot}
      </div>
      {open && detail && <div className={styles.detail}>{detail}</div>}
    </li>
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

function PlayerName({ player, yours }: { player: PlayerRanking; yours: boolean }) {
  return (
    <>
      <Nickname name={player.name} title={player.title} />
      {player.title && <TitleBadge title={player.title} className={styles.title} />}
      {yours && <span className={styles.youMark}>你</span>}
    </>
  );
}

function FeaturedPlayer({ player, mineId }: { player: PlayerRanking; mineId?: number }) {
  return (
    <div className={styles.featuredPlayer}>
      {player.rankingBar && <RankingBarEffect bar={player.rankingBar} />}
      <Link to={`/players/${player.userId}`} className={styles.featuredLink}>
        <Avatar src={player.avatarUrl} name={player.name} size={44} title={player.title} customFrameId={player.equippedFrameId} frame={teamRankFrame(player.teamFrameRank)} />
        <span className={styles.who}>
          <span className={styles.name}><PlayerName player={player} yours={player.userId === mineId} /></span>
          <span className={styles.sub}>{playerSub(player)}</span>
        </span>
        <span className={styles.featuredPoints}><span>實際積分</span><strong className="num">{player.points}<small> 分</small></strong></span>
      </Link>
      {player.instagram && <InstagramLink handle={player.instagram} />}
    </div>
  );
}

function PlayerLadder({ rows, mineId, className }: { rows: PlayerRanking[]; mineId?: number; className?: string }) {
  return (
    <ol className={className ?? styles.ladder}>
      {rows.map((p) => (
        <Rung
          key={p.userId}
          rank={p.rank}
          avatar={<Avatar src={p.avatarUrl} name={p.name} size={44} title={p.title} customFrameId={p.equippedFrameId} frame={teamRankFrame(p.teamFrameRank)} />}
          name={<PlayerName player={p} yours={p.userId === mineId} />}
          points={p.points}
          sub={playerSub(p)}
          href={`/players/${p.userId}`}
          bar={p.rankingBar}
          foot={p.instagram ? <InstagramLink handle={p.instagram} /> : undefined}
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
    <section className={styles.mine} aria-label={row?.rank === 0 ? '你的特別展示' : '你的排名'}>
      <h2 className={styles.mineTitle}>{row?.rank === 0 ? '你的特別展示' : '你的排名'}</h2>
      {!member && (
        <p>
          登入後可以查看自己的排名。<Link to="/account">登入</Link>
        </p>
      )}
      {member && !row && <p>這個賽季還沒有你的積分。</p>}
      {member && row && (row.rank === 0 ? <FeaturedPlayer player={row} mineId={member.id} /> : <PlayerLadder rows={[row]} mineId={member.id} />)}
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
          avatar={<Avatar src={t.logoUrl} name={t.name} size={44} frame={teamRankFrame(t.rank)} />}
          name={t.name}
          points={t.points}
          sub={t.members.length > 0 ? `${t.members.length} 位隊員得分` : '賽季手動調整'}
          bar={teamRankingBar(t.rank)}
          className={teamRankingBar(t.rank) ? styles.teamPodium : undefined}
          detail={
            <>
              {t.description && <p className={styles.teamIntro}>{t.description}</p>}
              <ul className={styles.members}>
                {[...t.members]
                  .sort((a, b) => b.points - a.points)
                  .map((m) => (
                    <li key={m.userId}>
                      <Link to={`/players/${m.userId}`}>{m.name}</Link>
                      <span className="num">{m.points} 分</span>
                    </li>
                  ))}
                {t.adjusted !== 0 && (
                  <li>
                    <span>手動調整</span>
                    <span className="num">{t.adjusted > 0 ? `+${t.adjusted}` : t.adjusted} 分</span>
                  </li>
                )}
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
  const [search, setSearch] = useSearchParams();
  const game = parseGame(search.get('game'));
  const setGame = (next: Game) =>
    setSearch(
      (current) => {
        const params = new URLSearchParams(current);
        if (next === 'beyblade') params.delete('game');
        else params.set('game', next);
        return params;
      },
      { replace: true },
    );
  const gameQuery = game === 'beyblade' ? '' : `?game=${game}`;
  const params = new URLSearchParams();
  if (seasonId) params.set('season', String(seasonId));
  params.set('game', game);
  const path = seasonId ? `/dojo/${kind === 'players' ? 'rankings' : 'teams'}?${params}` : null;
  const players = useResource<PlayerRanking[]>(kind === 'players' ? path : null);
  const teams = useResource<TeamRanking[]>(kind === 'teams' ? path : null);
  const res = kind === 'players' ? players : teams;
  const count = kind === 'players' ? new Set(players.data?.map((p) => p.userId)).size : teams.data?.length;
  const needle = query.trim();
  const shownPlayers = players.data?.filter((p) => (needle ? matchesName(p, needle) : true));
  const featured = shownPlayers?.find((p) => p.rank === 0);
  const mine = member
    ? players.data?.find((p) => p.userId === member.id && p.rank > 0) ?? players.data?.find((p) => p.userId === member.id)
    : undefined;
  const shownCount = new Set(shownPlayers?.map((p) => p.userId)).size;
  const season = config.seasons.find((s) => s.id === seasonId);

  return (
    <div className="page">
      <h1 className="page-title">排名</h1>
      {season?.rankingUrl && <img className={styles.banner} src={season.rankingUrl} alt={`${season.name}的排名圖`} />}
      <nav className="tabs" aria-label="排名類型">
        <NavLink to={`/rankings${gameQuery}`} end className="tab">
          個人
        </NavLink>
        <NavLink to={`/teams${gameQuery}`} className="tab">
          戰隊
        </NavLink>
      </nav>
      <GameTabs value={game} onChange={setGame} label="排名遊戲" />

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
          ? '每場依完賽人數套用該賽季的名次積分，同分再比冠軍、亞軍、季軍場次。點選選手開啟簡介。'
          : '戰隊積分是隊員得分，再加上這個賽季另外計給戰隊的分數。點選戰隊查看介紹與隊員得分。'}
      </p>

      {!seasonId && <p className="muted">賽季還沒開始。</p>}
      {res.loading && !res.data && <Loading label="正在載入排名" />}
      {res.error && <ErrorNote message={res.error} onRetry={res.reload} />}
      {kind === 'players' && players.data && players.data.length > 0 && <Yours member={member} loading={memberLoading} row={mine} />}
      {needle && shownPlayers && (
        <p className={styles.resultNote} aria-live="polite">
          {shownPlayers.length > 0 ? `${shownCount} 位選手` : `找不到「${needle}」`}
        </p>
      )}
      {res.data && count === 0 && <p className={styles.empty}>這個範圍內還沒有人取得{GAME_LABELS[game]}積分。</p>}
      {kind === 'players' && featured && (
        <section className={styles.featured} aria-labelledby="featured-player-title">
          <h2 id="featured-player-title" className={styles.featuredTitle}>特別展示</h2>
          <p className={styles.featuredNote}>本賽季指定展示選手，同時列於排行榜最前方的第 0 名；保留實際積分，不參與個人正式排名與個人晉級資格。</p>
          <FeaturedPlayer player={featured} mineId={member?.id} />
        </section>
      )}
      {kind === 'players' && shownPlayers && shownPlayers.length > 0 && (
        <section aria-labelledby="official-ranking-title" className={styles.officialRanking}>
          <h2 id="official-ranking-title" className="section-title">排行榜</h2>
          <PlayerLadder rows={shownPlayers} mineId={member?.id} />
        </section>
      )}
      {kind === 'teams' && teams.data && <TeamLadder rows={teams.data} />}
    </div>
  );
}
