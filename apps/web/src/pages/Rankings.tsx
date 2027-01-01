import { GAME_LABELS, ICHIBAN_LIST_LABELS, visibleGames, parseGame, parseIchibanList, parseStaffBoard, STAFF_BOARD_LABELS, STAFF_BOARDS, type BoardRanking, type Game, type HallOfFameBoard, type HallOfFameCategory, type IchibanBoard, type IchibanList, type Member, type RankingSlot, type PlayerRanking, type TeamRanking, type WornRankingBar } from '@funplanet/shared';
import { useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Avatar } from '../components/Avatar';
import { FormDialog } from '../components/FormDialog';
import { teamRankFrame } from '../components/teamFrames';
import { useTeamRankingBar } from '../components/teamRankingBars';
import { HallOfFamePhoto } from '../components/HallOfFamePhoto';
import { RankingBarEffect } from '../components/RankingBarEffect';
import { Nickname } from '../components/Nickname';
import { ErrorNote, Loading } from '../components/marks';
import { SeasonSelect } from '../components/SeasonSelect';
import { TitleBadge } from '../components/TitleBadge';
import { useApp } from '../lib/app';
import { formatMonthDay } from '../lib/format';
import { useResource } from '../lib/hooks';
import { imageFallback, thumbnailUrl } from '../lib/thumbnail';
import styles from './Rankings.module.css';
import { PassHero, PassSectionHead, passTheme, passWide } from '../components/PlayerPass';

export function Rung({
  rank,
  avatar,
  name,
  achievement,
  decoration,
  sub,
  medals,
  points,
  href,
  detail,
  bar,
  foot,
  uniform = false,
  unit = '分',
  className = '',
}: {
  rank: number;
  avatar: ReactNode;
  name: ReactNode;
  /** 成就稱號；名字獨佔第一列，稱號自成第二列 */
  achievement?: ReactNode;
  /** 裝飾稱號圖片牌；一般在名字下方自成一行，等高的榜則放在頭像正下方 */
  decoration?: ReactNode;
  sub: ReactNode;
  /** 冠亞季軍次數，排在戰隊下方自成一行 */
  medals?: ReactNode;
  points: number;
  href?: string;
  detail?: ReactNode;
  bar?: WornRankingBar | null;
  foot?: ReactNode;
  /** 選手榜：每列同高，名字、副標都只佔一行 */
  uniform?: boolean;
  /** 數值單位；一番賞的榜可能是抽或元 */
  unit?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const body = (
    <>
      {/* 第 0 名是特別展示，不顯示名次數字；欄位保留，頭像才會和其他列對齊 */}
      <span className={`${styles.rank} num`}>{rank === 0 ? null : rank}</span>
      {/* 等高的榜不多加一行：裝飾稱號疊在頭像正下方，和頭像一起上下置中 */}
      {uniform && decoration ? (
        <span className={styles.avatarStack}>
          {avatar}
          <span className={styles.underAvatar}>{decoration}</span>
        </span>
      ) : (
        avatar
      )}
      <span className={styles.who}>
        <span className={styles.name}>{name}</span>
        {achievement && <span className={styles.achievement}>{achievement}</span>}
        {decoration && !uniform && <span className={styles.decoration}>{decoration}</span>}
        {sub && <span className={styles.sub}>{sub}</span>}
        {medals && <span className={`${styles.sub} ${styles.medals}`}>{medals}</span>}
      </span>
      <span className={`${styles.points} num`}>
        {points}
        <span className={styles.unit}>{unit}</span>
      </span>
    </>
  );
  return (
    <li className={`${rank === 1 ? styles.first : rank === 2 ? styles.second : rank === 3 ? styles.third : styles.rung} ${className}`}>
      <div className={[styles.plate, bar && styles.onBar, uniform && styles.uniform].filter(Boolean).join(' ')}>
        {bar && <RankingBarEffect bar={bar} className={styles.effect} />}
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

function playerMedals(p: PlayerRanking) {
  const medals = [
    p.champions > 0 ? { label: '冠軍', emoji: '🥇', count: p.champions, tone: styles.gold } : null,
    p.runnersUp > 0 ? { label: '亞軍', emoji: '🥈', count: p.runnersUp, tone: styles.silver } : null,
    p.thirds > 0 ? { label: '季軍', emoji: '🥉', count: p.thirds, tone: styles.bronze } : null,
  ].filter((medal) => medal !== null);
  if (medals.length === 0) return null;
  return (
    <>
      {medals.map((medal) => (
        <span key={medal.label} className={medal.tone} aria-label={`${medal.label} ${medal.count} 次`}>
          <span aria-hidden="true">{medal.emoji}</span> <span className="num" aria-hidden="true">{medal.count}</span>
        </span>
      ))}
    </>
  );
}

function PlayerName({ player, yours }: { player: PlayerRanking; yours: boolean }) {
  return (
    <>
      <Nickname name={player.name} title={player.title} />
      {yours && <span className={styles.youMark}>你</span>}
    </>
  );
}

/** 個人排名的一列；裝飾頁的預覽也用這一列，兩邊看到的才會一樣 */
export function PlayerRung({ player: p, yours }: { player: PlayerRanking; yours: boolean }) {
  return (
    <Rung
      rank={p.rank}
      avatar={<Avatar src={p.avatarUrl} name={p.name} size={44} titleFrameId={p.titleFrameId} customFrameId={p.equippedFrameId} frame={teamRankFrame(p.teamFrameRank)} />}
      name={<PlayerName player={p} yours={yours} />}
      achievement={p.title && <TitleBadge title={p.title} />}
      decoration={p.decorationTitle && <TitleBadge title={p.decorationTitle} />}
      points={p.points}
      sub={p.teamName ? <span className={styles.team}>{p.teamName}</span> : null}
      medals={playerMedals(p)}
      href={`/players/${p.userId}`}
      bar={p.rankingBar}
      uniform
    />
  );
}

function PlayerLadder({ rows, mineId, className }: { rows: PlayerRanking[]; mineId?: number; className?: string }) {
  return (
    <ol className={className ?? styles.ladder}>
      {rows.map((p) => <PlayerRung key={p.userId} player={p} yours={p.userId === mineId} />)}
    </ol>
  );
}

/** 只比對選手名稱；Instagram 只在選手簡介頁顯示，排名頁不拿來搜尋 */
function matchesName(player: PlayerRanking, query: string): boolean {
  return player.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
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
      {member && row && <PlayerLadder rows={[row]} mineId={member.id} />}
    </section>
  );
}

function TeamLadder({ rows, limit }: { rows: TeamRanking[]; limit: number | null }) {
  const teamRankingBar = useTeamRankingBar();
  return (
    <ol className={styles.ladder}>
      {rows.map((t) => (
        <Rung
          key={t.teamId}
          rank={t.rank}
          avatar={<Avatar src={t.logoUrl} name={t.name} size={44} frame={teamRankFrame(t.rank)} />}
          name={t.name}
          points={t.points}
          sub={limit !== null && t.members.length > limit
            ? `${t.members.length} 位隊員得分，計入前 ${limit} 人`
            : t.members.length > 0 ? `${t.members.length} 位隊員得分` : '賽季手動調整'}
          bar={teamRankingBar(t.rank)}
          className={teamRankingBar(t.rank) ? styles.teamPodium : undefined}
          detail={
            <>
              {t.description && <p className={styles.teamIntro}>{t.description}</p>}
              <Link to={`/teams/${t.teamId}`} className={`btn btn-outline btn-small ${styles.teamPageLink}`}>
                查看戰隊頁
              </Link>
              <ul className={styles.members}>
                {t.members.map((m, index) => (
                  <li key={m.userId}>
                    <Link to={`/players/${m.userId}`}>{m.name}</Link>
                    <span className="num">
                      {limit !== null && index >= limit && <span className="muted">未計入　</span>}
                      {m.points} 分
                    </span>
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

type IchibanRow = IchibanBoard['rows'][number];

function BoardLadder({ rows, mineId, unit }: { rows: (BoardRanking | IchibanRow)[]; mineId?: number; unit?: string }) {
  return (
    <ol className={styles.ladder}>
      {rows.map((p) => (
        <Rung
          key={p.userId}
          rank={p.rank}
          avatar={<Avatar src={p.avatarUrl} name={p.name} size={44} titleFrameId={p.titleFrameId} customFrameId={p.equippedFrameId} />}
          name={
            <>
              <Nickname name={p.name} title={p.title} />
              {p.userId === mineId && <span className={styles.youMark}>你</span>}
            </>
          }
          achievement={p.title && <TitleBadge title={p.title} />}
          decoration={p.decorationTitle && <TitleBadge title={p.decorationTitle} />}
          points={p.points}
          unit={unit}
          sub={
            'draws' in p ? (
              <>
                {p.teamName && <span className={styles.team}>{p.teamName}</span>}
                {(unit !== '抽' || p.draws !== p.points) && (
                  <span>
                    共 <span className="num">{p.draws}</span> 抽
                  </span>
                )}
                {p.hits > 0 && (
                  <span className={styles.gold}>
                    大賞 <span className="num">{p.hits}</span>
                  </span>
                )}
              </>
            ) : (
              p.teamName && <span className={styles.team}>{p.teamName}</span>
            )
          }
          href={`/players/${p.userId}`}
          bar={p.rankingBar}
          uniform
        />
      ))}
    </ol>
  );
}

type PodiumEntry = { key: number; rank: number; name: string; avatar: ReactNode; points: number; href?: string };

const PODIUM_MEDALS = ['🥇', '🥈', '🥉'];

/** 桌面版右欄的前三名；手機上排行榜就在下面，不重複顯示 */
function Podium({ entries, unit = '分' }: { entries: PodiumEntry[]; unit?: string }) {
  if (entries.length === 0) return null;
  return (
    <section className={styles.podium} aria-labelledby="podium-title">
      <h2 id="podium-title" className={styles.podiumTitle}>本季前三名</h2>
      <ol className={styles.podiumList}>
        {entries.map((e) => {
          const body = (
            <>
              <span className={styles.podiumMedal} aria-label={`第 ${e.rank} 名`}>{PODIUM_MEDALS[e.rank - 1]}</span>
              {e.avatar}
              <span className={styles.podiumName}>{e.name}</span>
              <span className={`${styles.podiumPoints} num`}>
                {e.points}
                <span className={styles.unit}>{unit}</span>
              </span>
            </>
          );
          return (
            <li key={e.key} className={styles.podiumStep} data-rank={e.rank}>
              {e.href ? <Link to={e.href} className={styles.podiumCard}>{body}</Link> : <div className={styles.podiumCard}>{body}</div>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** 前三名：同名次可能有好幾個人，依名次取前三位，同一人只算一次 */
function topThree<T extends { rank: number }>(rows: T[] | undefined, id: (row: T) => number): T[] {
  const seen = new Set<number>();
  return [...(rows ?? [])]
    .filter((r) => r.rank >= 1 && r.rank <= 3)
    .sort((a, b) => a.rank - b.rank)
    .filter((r) => (seen.has(id(r)) ? false : (seen.add(id(r)), true)))
    .slice(0, 3);
}

const CLAW_NOTE = '夾娃娃高手的積分由店內工作人員登記，每個賽季重新計算。點選選手開啟簡介。';

/** 名人堂入口：放最新入選的冠軍；還沒有人入選或載入失敗時仍是可點的入口，高度不變 */
function HallOfFameBanner({ category }: { category: HallOfFameCategory }) {
  const board = useResource<HallOfFameBoard>(`/dojo/hall-of-fame?category=${category}`);
  // 切換個人／戰隊時，新資料到之前不顯示另一類的冠軍
  const latest = board.data?.entries.find((entry) => entry.category === category);
  return (
    <Link to={category === 'team' ? '/hall-of-fame?tab=team' : '/hall-of-fame'} className={styles.hofLink}>
      <span className={styles.hofFace}>
        <span className={styles.hofPhoto}>
          {latest?.photoUrl ? (
            <HallOfFamePhoto thumb photoUrl={latest.photoUrl} frame={board.data?.frames.find((frame) => frame.id === latest.frameId)} alt="" />
          ) : (
            <span className={styles.hofStar} aria-hidden="true" />
          )}
        </span>
        <span className={styles.hofBody}>
          <span className={`${passWide} ${styles.hofEn}`} aria-hidden="true">Hall of Fame</span>
          <span className={styles.hofText}>名人堂</span>
          <span className={styles.hofLatest}>{latest ? `${latest.title}冠軍　${latest.champion}` : '歷屆冠軍與賽季第一'}</span>
        </span>
        <span className={styles.hofArrow} aria-hidden="true" />
      </span>
    </Link>
  );
}

export function RankingsPage({ kind }: { kind: 'players' | 'teams' }) {
  const { config, member, memberLoading } = useApp();
  const [query, setQuery] = useState('');
  const [bannerOpen, setBannerOpen] = useState(false);
  const [search, setSearch] = useSearchParams();
  // 賽季放在網址上：從選手頁按上一頁回來，還是同一個賽季
  const askedSeason = Number(search.get('season'));
  const seasonId = config.seasons.some((s) => s.id === askedSeason) ? askedSeason : config.currentSeasonId;
  const setSeasonId = (next: number) =>
    setSearch(
      (current) => {
        const params = new URLSearchParams(current);
        if (next === config.currentSeasonId) params.delete('season');
        else params.set('season', String(next));
        return params;
      },
      { replace: true },
    );
  // 夾娃娃高手、一番賞達人和個人、戰隊並列，網址仍掛在 /rankings?board=
  const board = kind === 'players' ? parseStaffBoard(search.get('board')) : null;
  // 只列後台開著的遊戲；網址指到關掉的遊戲時改看第一個開著的
  const games = visibleGames(config.hiddenGames ?? []);
  const defaultGame = games[0]!;
  const askedGame = search.has('game') ? parseGame(search.get('game')) : defaultGame;
  const game: Game = board ? 'beyblade' : games.includes(askedGame) ? askedGame : defaultGame;
  const season = config.seasons.find((s) => s.id === seasonId);
  const ichibanLists = season?.ichibanLists ?? [];
  const asked = parseIchibanList(search.get('list'));
  const list: IchibanList | null = board === 'ichiban' ? (asked && ichibanLists.includes(asked) ? asked : (ichibanLists[0] ?? null)) : null;
  const pickGame = (next: Game) =>
    setSearch(
      (current) => {
        const params = new URLSearchParams(current);
        if (next === defaultGame) params.delete('game');
        else params.set('game', next);
        return params;
      },
      { replace: true },
    );
  const pickList = (next: IchibanList) =>
    setSearch(
      (current) => {
        const params = new URLSearchParams(current);
        params.set('list', next);
        return params;
      },
      { replace: true },
    );
  const gameQuery = game === defaultGame ? '' : `?game=${game}`;
  const slot: RankingSlot = board ? `players:${board}` : `${kind}:${game}`;
  const params = new URLSearchParams();
  if (seasonId) params.set('season', String(seasonId));
  if (!board) params.set('game', game);
  const path = !seasonId
    ? null
    : board === 'ichiban'
    ? list && `/dojo/ichiban/${list}?${params}`
    : `/dojo/${board ? `boards/${board}` : kind === 'players' ? 'rankings' : 'teams'}?${params}`;
  const players = useResource<PlayerRanking[]>(kind === 'players' && !board ? path : null);
  const teams = useResource<TeamRanking[]>(kind === 'teams' ? path : null);
  const boardRows = useResource<BoardRanking[]>(board === 'claw' ? path : null);
  const ichiban = useResource<IchibanBoard>(board === 'ichiban' ? path : null);
  const ichibanData = ichiban.data && ichiban.data.list === list ? ichiban.data : undefined;
  const res = board === 'ichiban' ? ichiban : board ? boardRows : kind === 'players' ? players : teams;
  const count =
    board === 'ichiban'
      ? ichibanData?.rows.length
      : board
      ? boardRows.data?.length
      : kind === 'players'
      ? new Set(players.data?.map((p) => p.userId)).size
      : teams.data?.length;
  const needle = query.trim();
  const shownPlayers = players.data?.filter((p) => (needle ? matchesName(p, needle) : true));
  const featured = shownPlayers?.find((p) => p.rank === 0);
  const mine = member
    ? players.data?.find((p) => p.userId === member.id && p.rank > 0) ?? players.data?.find((p) => p.userId === member.id)
    : undefined;
  const shownCount = new Set(shownPlayers?.map((p) => p.userId)).size;
  const tabs: { key: string; label: string; to: string; current: boolean }[] = [
    { key: 'players', label: '個人', to: `/rankings${gameQuery}`, current: kind === 'players' && !board },
    { key: 'teams', label: '戰隊', to: `/teams${gameQuery}`, current: kind === 'teams' },
    ...STAFF_BOARDS.map((b) => ({ key: b, label: STAFF_BOARD_LABELS[b], to: `/rankings?board=${b}`, current: board === b })),
  ];
  const emptyLabel = board === 'ichiban' ? (list ? ICHIBAN_LIST_LABELS[list] : STAFF_BOARD_LABELS.ichiban) : board ? `${STAFF_BOARD_LABELS[board]}積分` : `${GAME_LABELS[game]}積分`;

  const banner = season?.rankingBanners[slot];
  const podiumPeople = (rows: (PlayerRanking | BoardRanking | IchibanRow)[] | undefined): PodiumEntry[] =>
    topThree(rows, (r) => r.userId).map((r) => ({
      key: r.userId,
      rank: r.rank,
      name: r.name,
      avatar: <Avatar src={r.avatarUrl} name={r.name} size={56} titleFrameId={r.titleFrameId} customFrameId={r.equippedFrameId} />,
      points: r.points,
      href: `/players/${r.userId}`,
    }));
  const podium: PodiumEntry[] =
    board === 'ichiban'
      ? podiumPeople(ichibanData?.rows)
      : board
      ? podiumPeople(boardRows.data)
      : kind === 'players'
      ? podiumPeople(players.data)
      : topThree(teams.data, (t) => t.teamId).map((t) => ({
          key: t.teamId,
          rank: t.rank,
          name: t.name,
          avatar: <Avatar src={t.logoUrl} name={t.name} size={56} frame={teamRankFrame(t.rank)} />,
          points: t.points,
        }));

  const header = (
    <>
      <div className={styles.pageTop}>
        <PassHero eyebrow="FUNPLANET · 排名" word={kind === 'teams' ? 'Team' : 'Season'} punch="Rank." label="排名" />
        <HallOfFameBanner category={kind === 'teams' ? 'team' : 'individual'} />
      </div>
      <nav className="tabs" aria-label="排名類型">
        {tabs.map((tab) => (
          <Link key={tab.key} to={tab.to} className="tab" aria-current={tab.current ? 'page' : undefined}>
            {tab.label}
          </Link>
        ))}
      </nav>
      {!board && (
        <div className="tabs" role="tablist" aria-label="排名遊戲">
          {games.map((g) => (
            <button key={g} type="button" role="tab" className="tab" aria-selected={game === g} onClick={() => pickGame(g)}>
              {GAME_LABELS[g]}
            </button>
          ))}
        </div>
      )}
    </>
  );

  return (
    <div className={`page ${passTheme}`} data-m1="">
      {header}
      {board === 'ichiban' && ichibanLists.length > 0 && (
        <div className="tabs" role="tablist" aria-label="一番賞達人榜單">
          {ichibanLists.map((l) => (
            <button key={l} type="button" role="tab" className="tab" aria-selected={list === l} onClick={() => pickList(l)}>
              {ICHIBAN_LIST_LABELS[l]}
            </button>
          ))}
        </div>
      )}
      {/* 桌面版海報在左、本季重點在右，右側不留白；手機依序排成一欄 */}
      <div className={styles.hero} data-banner={banner ? '' : undefined}>
        {banner && season && (
          <aside className={styles.bannerAside}>
            {/* 點圖在站內對話框看大圖；不直接開原圖網址，否則手機上沒有返回的地方 */}
            <button type="button" className={styles.bannerLink} onClick={() => setBannerOpen(true)} aria-label={`放大${season.name}的${kind === 'players' ? '個人' : '戰隊'}排名圖`}>
              <img key={slot} className={styles.banner} src={thumbnailUrl(banner)} onError={imageFallback(thumbnailUrl(banner), banner)} alt={`${season.name}的${kind === 'players' ? '個人' : '戰隊'}排名圖`} />
              <span className={styles.bannerCaption}>
                <span className={styles.bannerCaptionTitle}>{season.name}排名圖</span>
                <span className="muted">積分與獎勵說明，點開看大圖</span>
              </span>
            </button>
            <FormDialog wide bare open={bannerOpen} title={`${season.name}${kind === 'players' ? '個人' : '戰隊'}排名圖`} onClose={() => setBannerOpen(false)}>
              <img className={styles.bannerFull} src={banner} alt={`${season.name}的${kind === 'players' ? '個人' : '戰隊'}排名圖`} />
            </FormDialog>
          </aside>
        )}
        <div className={styles.heroSide}>
          {season && (
            <p className={styles.seasonHead}>
              <span className={styles.seasonName}>{season.name}</span>
              <span className={`${styles.seasonRange} num`}>
                {formatMonthDay(season.startsAt)} – {formatMonthDay(season.endsAt)}
              </span>
            </p>
          )}
          <Podium entries={podium} unit={board === 'ichiban' ? ichibanData?.unit : undefined} />
          {kind === 'players' && !board && players.data && players.data.length > 0 && <Yours member={member} loading={memberLoading} row={mine} />}
          <div className={styles.filters}>
            <SeasonSelect seasons={config.seasons} value={seasonId} onChange={setSeasonId} />
            {kind === 'players' && !board && (
              <label className={`field ${styles.find}`}>
                <span className="field-label">查選手</span>
                <input className="input" value={query} placeholder="選手名稱" autoComplete="off" onChange={(e) => setQuery(e.target.value)} />
              </label>
            )}
          </div>

        </div>
      </div>

      {!seasonId && <p className="muted">賽季還沒開始。</p>}
      {res.loading && !res.data && <Loading label="正在載入排名" />}
      {res.error && <ErrorNote message={res.error} onRetry={res.reload} />}
      {!board && needle && shownPlayers && (
        <p className={styles.resultNote} aria-live="polite">
          {shownPlayers.length > 0 ? `${shownCount} 位選手` : `找不到「${needle}」`}
        </p>
      )}
      {res.data && count === 0 && <p className={styles.empty}>這個範圍內還沒有人{board === 'ichiban' ? '上' : '取得'}{emptyLabel}。</p>}
      {kind === 'players' && !board && shownPlayers && shownPlayers.length > 0 && (
        <section aria-labelledby="official-ranking-title" className={styles.officialRanking}>
          <PassSectionHead id="official-ranking-title" en="Ranking" zh="排行榜" />
          {featured && <p className={styles.featuredNote}>最上方沒有名次的是本季特別展示選手：保留實際積分，不參與個人正式排名與晉級資格。</p>}
          <PlayerLadder rows={shownPlayers} mineId={member?.id} />
        </section>
      )}
      {kind === 'teams' && teams.data && teams.data.length > 0 && (
        <section aria-label="戰隊排行榜" className={styles.officialRanking}>
          <TeamLadder rows={teams.data} limit={season?.teamScoringLimit ?? null} />
        </section>
      )}
      {board === 'claw' && boardRows.data && boardRows.data.length > 0 && (
        <section aria-labelledby="board-ranking-title" className={styles.officialRanking}>
          <PassSectionHead id="board-ranking-title" en="Ranking" zh={STAFF_BOARD_LABELS.claw} />
          <BoardLadder rows={boardRows.data} mineId={member?.id} />
        </section>
      )}
      {list && ichibanData && ichibanData.rows.length > 0 && (
        <section aria-labelledby="board-ranking-title" className={styles.officialRanking}>
          <PassSectionHead id="board-ranking-title" en="Ranking" zh={ICHIBAN_LIST_LABELS[list]} />
          <BoardLadder rows={ichibanData.rows} mineId={member?.id} unit={ichibanData.unit} />
        </section>
      )}
      {/* 計分方式放在排行榜下方當註腳，不擋在排行榜前面 */}
      <p className={styles.note}>
        {board === 'ichiban'
          ? list
            ? `${ichibanData?.note ?? ''}資料由店內工作人員登記，每個賽季重新計算。`
            : '這個賽季沒有開放一番賞榜單。'
          : board
          ? CLAW_NOTE
          : kind === 'players'
          ? '每場依完賽人數套用該賽季的名次積分，同分再比冠軍、亞軍、季軍場次。點選選手開啟簡介。'
          : season?.teamScoringLimit
          ? `每隊只計入本季累計得分最高的前 ${season.teamScoringLimit} 位隊員，再加上戰隊手動調整的分數。點選戰隊可查看全員得分。`
          : '戰隊積分是隊員得分，再加上這個賽季另外計給戰隊的分數。點選戰隊查看介紹與隊員得分，也可以進戰隊頁申請加入。'}
      </p>
    </div>
  );
}
