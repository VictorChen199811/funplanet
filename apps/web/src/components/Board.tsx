import { CrossTable } from './CrossTable';
import { MatchIdentity } from './MatchIdentity';
import { bracketLabel, isEliminationFormat, isRoundRobinFormat, isTeamFormat, placementRange, tiebreakSections, WIN_ONLY_GAMES, type EventBoard, type HeatLaneView, type HeatView, type MatchView } from '@funplanet/shared';
import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { Link } from 'react-router';
import { RankingBarEffect } from './RankingBarEffect';
import styles from './Board.module.css';

export function roundLabel(matchCount: number, round: number): string {
  const names: Record<number, string> = {
    1: '決賽',
    2: '準決賽',
    4: '八強',
    8: '十六強',
    16: '三十二強',
    32: '六十四強',
    64: '一二八強',
    128: '二五六強',
  };
  return names[matchCount] ?? `第 ${round} 輪`;
}

function RowBar({ player }: { player: MatchView['player1'] }) {
  const bar = player?.rankingBar;
  return bar ? <RankingBarEffect bar={bar} className={styles.rowBar} /> : null;
}

/** 只記勝負的遊戲（逆轉金幣）不顯示比分，完賽後勝方標「勝」 */
const WinOnly = createContext(false);

/** 在 BoardView 以外單獨放賽程卡時，依遊戲決定是否只顯示勝負 */
export function WinOnlyScope({ game, children }: { game: EventBoard['game']; children: ReactNode }) {
  return <WinOnly.Provider value={WIN_ONLY_GAMES.includes(game)}>{children}</WinOnly.Provider>;
}

/** 卡片本身不是連結時（前台），選手頭像與名字才連到個人頁 */
const LinkProfiles = createContext(false);

function Side({ player, score, won, done }: { player: MatchView['player1']; score: number; won: boolean; done: boolean }) {
  const winOnly = useContext(WinOnly);
  const linkProfiles = useContext(LinkProfiles);
  return (
    <span className={won ? styles.winner : done ? styles.loser : styles.side}>
      <RowBar player={player} />
      <MatchIdentity player={player} hideBar avatar={36} compact linkProfile={linkProfiles} />
      <span className={`${styles.score} num`}>{!player ? '' : winOnly ? (won ? '勝' : '') : score}</span>
    </span>
  );
}

export function MatchCard({ match, href, final = false, crown = '冠軍' }: { match: MatchView; href?: string; final?: boolean; crown?: string }) {
  const done = match.status === 'done';
  const crowned = final && done && match.winnerEntryId !== null;
  const body = (
    <>
      {match.isBye ? (
        <>
          <span className={styles.winner}>
            <RowBar player={match.player1} />
            <MatchIdentity player={match.player1} hideBar avatar={36} compact linkProfile={!href} />
            <span className={styles.byeNote}>晉級</span>
          </span>
          <span className={styles.loser}>
            <span className={styles.byeSlot} aria-hidden="true" />
            <span className={styles.byeName}>輪空</span>
          </span>
        </>
      ) : (
        <>
          <Side player={match.player1} score={match.score1} won={done && match.winnerEntryId === match.player1?.entryId} done={done} />
          <Side player={match.player2} score={match.score2} won={done && match.winnerEntryId === match.player2?.entryId} done={done} />
        </>
      )}
      {crowned && <span className={styles.crown}>{crown}</span>}
      {match.status === 'live' && (
        <span className={styles.live}>
          <span className={styles.liveDot} aria-hidden="true" />
          進行中
        </span>
      )}
    </>
  );
  const cls = match.status === 'live' ? styles.cardLive : crowned ? styles.cardFinal : styles.card;
  return href ? (
    <Link to={href} className={cls}>
      {body}
    </Link>
  ) : (
    <div className={cls}>
      <LinkProfiles.Provider value>{body}</LinkProfiles.Provider>
    </div>
  );
}

type MatchHref = (m: MatchView) => string | undefined;
type HeatHref = (h: HeatView) => string | undefined;

function HeatLane({ lane, heat }: { lane: HeatLaneView; heat: HeatView }) {
  const done = heat.status === 'done';
  const champion = heat.final && lane.place === 1;
  const linkProfiles = useContext(LinkProfiles);
  const cls = !done ? styles.side : lane.advanced || champion ? styles.winner : styles.loser;
  if (!lane.player) {
    return (
      <span className={styles.side}>
        <span className={styles.byeSlot} aria-hidden="true" />
        <span className={styles.byeName}>{lane.source ?? '待定'}</span>
      </span>
    );
  }
  return (
    <span className={cls}>
      <RowBar player={lane.player} />
      <MatchIdentity player={lane.player} hideBar avatar={36} compact linkProfile={linkProfiles} />
      <span className={styles.heatPlace}>
        {lane.advanced && <span className={styles.byeNote}>晉級</span>}
        {lane.place !== null && <span className={`${styles.score} num`}>{lane.place}</span>}
      </span>
    </span>
  );
}

export function HeatCard({ heat, href }: { heat: HeatView; href?: string }) {
  const lanes = heat.status === 'done' ? [...heat.lanes].sort((a, b) => (a.place ?? 99) - (b.place ?? 99)) : heat.lanes;
  const body = (
    <>
      <span className={styles.heatHead}>
        {heat.final ? '決賽組' : `第 ${heat.slot + 1} 組`}
        {!heat.final && `．前 ${heat.advance} 名晉級`}
      </span>
      {lanes.map((lane) => (
        <HeatLane key={lane.lane} lane={lane} heat={heat} />
      ))}
      {heat.status === 'live' && (
        <span className={styles.live}>
          <span className={styles.liveDot} aria-hidden="true" />
          比賽中
        </span>
      )}
    </>
  );
  const cls = heat.status === 'live' ? styles.cardLive : heat.final && heat.status === 'done' ? styles.cardFinal : styles.card;
  return href ? (
    <Link to={href} className={cls}>
      {body}
    </Link>
  ) : (
    <div className={cls}>
      <LinkProfiles.Provider value>{body}</LinkProfiles.Provider>
    </div>
  );
}

/** 樹狀賽程的外框：各輪標題另成一列，往下捲時貼在畫面頂端，橫向位置跟著賽程捲動 */
function BracketFrame({ titles, label, children, overlay, scrollRef }: { titles: string[]; label: string; children: ReactNode; overlay?: ReactNode; scrollRef?: RefObject<HTMLDivElement | null> }) {
  const track = useRef<HTMLDivElement>(null);
  const ownRef = useRef<HTMLDivElement>(null);
  const scroller = scrollRef ?? ownRef;
  // 賽程比畫面寬時左右淡出，提示右邊還有後面的輪次；捲到底的那一側就不淡出
  const [fade, setFade] = useState<{ start: boolean; end: boolean }>({ start: false, end: false });
  const updateFade = () => {
    const box = scroller.current;
    if (!box) return;
    const start = box.scrollLeft > 1;
    const end = box.scrollLeft + box.clientWidth < box.scrollWidth - 1;
    setFade((f) => (f.start === start && f.end === end ? f : { start, end }));
  };
  useLayoutEffect(() => {
    const box = scroller.current;
    updateFade();
    if (!box || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateFade);
    observer.observe(box);
    const ol = box.querySelector('ol');
    if (ol) observer.observe(ol);
    return () => observer.disconnect();
  }, []);
  return (
    <div className={styles.bracketFrame}>
      <div className={styles.stickyHead} aria-hidden="true">
        <div ref={track} className={styles.headTrack}>
          <div className={styles.bracketHead}>
            {titles.map((title, i) => (
              <span key={i} className={styles.headTitle}>
                {title}
              </span>
            ))}
          </div>
        </div>
      </div>
      <div
        ref={scroller}
        className={styles.bracketScroll}
        data-fade-start={fade.start || undefined}
        data-fade-end={fade.end || undefined}
        onScroll={(event) => {
          if (track.current) track.current.style.transform = `translateX(${-event.currentTarget.scrollLeft}px)`;
          updateFade();
        }}
      >
        {overlay}
        <ol className={styles.bracket} aria-label={label}>
          {children}
        </ol>
      </div>
    </div>
  );
}

type Connector = { d: string; won: boolean };

/** 量出每張卡的位置，畫出「這場的勝者 → 下一輪哪一場」的連接線；已分出勝負的線亮起來 */
function useConnectors(main: MatchView[]) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [lines, setLines] = useState<{ width: number; height: number; paths: Connector[] }>({ width: 0, height: 0, paths: [] });
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const measure = () => {
      const box = scroller.getBoundingClientRect();
      const rectOf = (key: string) => {
        const card = scroller.querySelector(`[data-match="${key}"]`)?.firstElementChild;
        if (!card) return null;
        const r = card.getBoundingClientRect();
        const left = r.left - box.left + scroller.scrollLeft;
        const top = r.top - box.top + scroller.scrollTop;
        return { left, right: left + r.width, mid: top + r.height / 2 };
      };
      const paths: Connector[] = [];
      for (const m of main) {
        const from = rectOf(`${m.round}:${m.slot}`);
        const to = rectOf(`${m.round + 1}:${Math.floor(m.slot / 2)}`);
        if (!from || !to) continue;
        // 轉折點落在目標卡左邊的空隙中間；中間隔著季軍賽那欄時，線從那欄卡片後面穿過去
        const turn = to.left - Math.min(24, (to.left - from.right) / 2);
        paths.push({
          d: `M${from.right} ${from.mid}H${turn}V${to.mid}H${to.left}`,
          won: m.status === 'done' && m.winnerEntryId !== null,
        });
      }
      const ol = scroller.querySelector('ol');
      setLines({ width: ol ? ol.getBoundingClientRect().right - box.left + scroller.scrollLeft : 0, height: scroller.scrollHeight, paths });
    };
    measure();
    const observer = new ResizeObserver(measure);
    const ol = scroller.querySelector('ol');
    if (ol) observer.observe(ol);
    return () => observer.disconnect();
  }, [main]);
  const overlay = (
    <svg className={styles.connectors} width={lines.width} height={lines.height} aria-hidden="true">
      {lines.paths.filter((p) => !p.won).map((p, i) => (
        <path key={`p${i}`} d={p.d} />
      ))}
      {lines.paths.filter((p) => p.won).map((p, i) => (
        <path key={`w${i}`} d={p.d} className={styles.connectorWon} />
      ))}
    </svg>
  );
  return { scrollRef, overlay };
}

/** 分組晉級的樹狀圖：每輪一欄，每組一張卡，未確定的位置寫出由哪一組的第幾名晉級 */
export function HeatTree({ heats, heatHref }: { heats: HeatView[]; heatHref?: HeatHref }) {
  const rounds = [...new Set(heats.map((h) => h.round))].sort((a, b) => a - b);
  const columns = rounds.map((round) => {
    const list = heats.filter((h) => h.round === round).sort((a, b) => a.slot - b.slot);
    return { round, list, title: list[0]?.final ? '決賽' : `第 ${round} 輪` };
  });
  return (
    <BracketFrame titles={columns.map((c) => c.title)} label="分組晉級表">
      {columns.map(({ round, list, title }) => (
        <li key={round} className={styles.round}>
          <h3 className="visually-hidden">{title}</h3>
          <ul className={styles.roundList}>
            {list.map((h) => (
              <li key={h.id} className={styles.slot}>
                <HeatCard heat={h} href={heatHref?.(h)} />
              </li>
            ))}
          </ul>
        </li>
      ))}
    </BracketFrame>
  );
}

/** 排位賽依名次區間排列，大區間在前（5–8 名排位賽先於第 5 名決定戰） */
function placementGroups(matches: MatchView[]): { bracket: string; list: MatchView[] }[] {
  const groups: { bracket: string; lo: number; hi: number }[] = [];
  for (const bracket of new Set(matches.map((m) => m.bracket))) {
    const range = placementRange(bracket);
    if (range && bracket !== 'p3-4') groups.push({ bracket, ...range });
  }
  groups.sort((a, b) => a.lo - b.lo || b.hi - a.hi);
  return groups.map((g) => ({ bracket: g.bracket, list: matches.filter((m) => m.bracket === g.bracket).sort((a, b) => a.slot - b.slot) }));
}

function Placements({ matches, matchHref }: { matches: MatchView[]; matchHref?: MatchHref }) {
  const groups = placementGroups(matches);
  if (groups.length === 0) return null;
  return (
    <div className={styles.rounds}>
      {groups.map((g) => (
        <section key={g.bracket}>
          <h3 className={styles.roundTitle}>{bracketLabel(g.bracket)}</h3>
          <ul className={styles.grid}>
            {g.list.map((m) => (
              <li key={m.id}>
                <MatchCard match={m} href={matchHref?.(m)} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** 第一輪達到這麼多場（64 人以上）時，樹狀圖會長到好幾個畫面，改成依輪次分頁 */
const LARGE_FIRST_ROUND = 32;

export function Bracket({ matches, matchHref, myEntryIds, crown }: { matches: MatchView[]; matchHref?: MatchHref; myEntryIds?: number[]; crown?: string }) {
  const [tree, setTree] = useState(false);
  const firstRound = matches.filter((m) => m.bracket === 'main' && m.round === 1).length;
  if (firstRound < LARGE_FIRST_ROUND) return <BracketTree matches={matches} matchHref={matchHref} crown={crown} />;
  return (
    <div className="stack">
      <div className={styles.viewSwitch}>
        <button type="button" className="btn btn-outline btn-small" onClick={() => setTree((t) => !t)}>
          {tree ? '改為依輪次查看' : '顯示完整樹狀圖'}
        </button>
      </div>
      {/* 切去看樹狀圖時只隱藏，回來時選的輪次與搜尋字還在 */}
      <div className="stack" hidden={tree}>
        <RoundTabs matches={matches} matchHref={matchHref} myEntryIds={myEntryIds ?? []} />
        <Placements matches={matches} matchHref={matchHref} />
      </div>
      {tree && <BracketTree matches={matches} matchHref={matchHref} />}
    </div>
  );
}

/** 團體賽的一方是隊伍，隊員的報名也算在這一方 */
const sideHas = (p: MatchView['player1'], ids: ReadonlySet<number>) =>
  p !== null && (ids.has(p.entryId) || (p.members ?? []).some((m) => ids.has(m.entryId)));
const hasPlayer = (m: MatchView, ids: ReadonlySet<number>) => sideHas(m.player1, ids) || sideHas(m.player2, ids);
const unfinished = (m: MatchView) => !m.isBye && m.status !== 'done';
const active = (m: MatchView) => m.status === 'live' || m.status === 'ready';

interface RoundTab {
  key: string;
  label: string;
  list: MatchView[];
}

/** 大型單淘汰：一次看一輪，加上自己的場次、搜尋選手、只看進行中與待開打 */
function RoundTabs({ matches, matchHref, myEntryIds }: { matches: MatchView[]; matchHref?: MatchHref; myEntryIds: number[] }) {
  const main = matches.filter((m) => m.bracket === 'main');
  const rounds = [...new Set(main.map((m) => m.round))].sort((a, b) => a - b);
  const finalRound = rounds[rounds.length - 1];
  const third = matches.find((m) => m.bracket === 'p3-4');
  const tabs: RoundTab[] = rounds.map((round) => {
    const list = main.filter((m) => m.round === round).sort((a, b) => a.slot - b.slot);
    return { key: `r${round}`, label: roundLabel(list.length, round), list };
  });
  if (third) tabs.push({ key: 'p3-4', label: '季軍賽', list: [third] });
  const labelOf = new Map(tabs.flatMap((t) => t.list.map((m) => [m.id, t.label] as const)));

  // 沒手動選輪次時跟著賽事走：停在最早還有場次沒打完的那一輪
  const [picked, setPicked] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [onlyActive, setOnlyActive] = useState(false);
  const current = tabs.find((t) => t.list.some(unfinished)) ?? tabs[tabs.length - 1]!;
  const tab = tabs.find((t) => t.key === picked) ?? current;

  const tabList = useRef<HTMLDivElement>(null);
  // 頁籤列放不下時左右淡出，提示還能滑；滑到底的那一側就不淡出
  const [fade, setFade] = useState<{ start: boolean; end: boolean }>({ start: false, end: false });
  const updateFade = () => {
    const box = tabList.current;
    if (!box) return;
    const start = box.scrollLeft > 1;
    const end = box.scrollLeft + box.clientWidth < box.scrollWidth - 1;
    setFade((f) => (f.start === start && f.end === end ? f : { start, end }));
  };
  useLayoutEffect(() => {
    // 手機上頁籤會橫向捲動；把選中的那一個捲到中間（只捲頁籤列，不動整頁）
    const box = tabList.current;
    const selected = box?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (box && selected) box.scrollLeft = selected.offsetLeft - box.clientWidth / 2 + selected.offsetWidth / 2;
    updateFade();
  }, [tab.key, query]);
  useLayoutEffect(() => {
    const box = tabList.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateFade);
    observer.observe(box);
    return () => observer.disconnect();
  }, [query]);

  const all = tabs.flatMap((t) => t.list);
  const mine = new Set(myEntryIds);
  const myMatches = all.filter((m) => !m.isBye && hasPlayer(m, mine));
  const myShown = myMatches.some(unfinished) ? myMatches.filter(unfinished) : myMatches.slice(-1);

  const q = query.trim().toLowerCase();
  const found = q
    ? all.filter((m) => [m.player1, m.player2].some((p) => p && [p.name, ...(p.members ?? []).map((x) => x.name)].some((n) => n.toLowerCase().includes(q))))
    : [];
  const shown = (q ? found : tab.list).filter((m) => !onlyActive || active(m));
  const card = (m: MatchView, caption?: string) => (
    <li key={m.id}>
      {caption && <span className={styles.cardCaption}>{caption}</span>}
      <MatchCard match={m} href={matchHref?.(m)} final={m.bracket === 'main' && m.round === finalRound} />
    </li>
  );

  return (
    <div className="stack">
      {myShown.length > 0 && (
        <section className={styles.rounds} aria-labelledby="my-matches">
          <div>
            <h3 id="my-matches" className={styles.roundTitle}>
              我的場次
            </h3>
            <ul className={styles.grid}>{myShown.map((m) => card(m, labelOf.get(m.id)))}</ul>
          </div>
        </section>
      )}

      <div className={styles.finder}>
        <input
          className="input"
          type="search"
          value={query}
          placeholder="搜尋選手"
          aria-label="搜尋選手"
          autoComplete="off"
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type="button" className={styles.onlyActive} aria-pressed={onlyActive} onClick={() => setOnlyActive((v) => !v)}>
          <span className={styles.onlyActiveDot} aria-hidden="true" />
          只看進行中／待開打
        </button>
      </div>

      {!q && (
        <div
          className={styles.roundTabs}
          data-fade-start={fade.start || undefined}
          data-fade-end={fade.end || undefined}
          role="tablist"
          aria-label="輪次"
          ref={tabList}
          onScroll={updateFade}
        >
          {tabs.map((t) => (
            <button key={t.key} type="button" role="tab" className={styles.roundTab} aria-selected={t.key === tab.key} onClick={() => setPicked(t.key)}>
              {t.list.some((m) => m.status === 'live') && <span className={styles.tabLive} title="有場次進行中" aria-label="有場次進行中" />}
              {t.label}
              <span className={`${styles.tabCount} num`}>{t.list.length}</span>
            </button>
          ))}
        </div>
      )}

      {/* 空狀態放在縮放範圍外，賽程縮小時提示文字不會跟著變小 */}
      {shown.length === 0 ? (
        <p className="muted">{q ? `找不到「${query.trim()}」的場次。` : onlyActive ? '這一輪目前沒有進行中或待開打的場次。' : '這一輪還沒有場次。'}</p>
      ) : (
        <div className={styles.rounds}>
          <ul className={styles.grid} aria-label={q ? '搜尋結果' : tab.label}>
            {shown.map((m) => card(m, q ? labelOf.get(m.id) : undefined))}
          </ul>
        </div>
      )}
    </div>
  );
}

function BracketTree({ matches, matchHref, crown }: { matches: MatchView[]; matchHref?: MatchHref; crown?: string }) {
  const main = useMemo(() => matches.filter((m) => m.bracket === 'main'), [matches]);
  const rounds = [...new Set(main.map((m) => m.round))].sort((a, b) => a - b);
  const third = matches.find((m) => m.bracket === 'p3-4');
  const finalRound = rounds[rounds.length - 1];
  const columns = rounds.map((round) => {
    const list = main.filter((m) => m.round === round).sort((a, b) => a.slot - b.slot);
    return { round, list, title: roundLabel(list.length, round) };
  });
  const { scrollRef, overlay } = useConnectors(main);
  // 季軍賽排在決賽前面，決賽留在最右邊收尾
  const before = columns.slice(0, -1);
  const last = columns.slice(-1);
  const roundColumn = ({ round, list, title }: (typeof columns)[number]) => (
    <li key={round} className={styles.round}>
      <h3 className="visually-hidden">{title}</h3>
      <ul className={styles.roundList}>
        {list.map((m) => (
          <li key={m.id} className={styles.slot} data-match={`${m.round}:${m.slot}`}>
            <MatchCard match={m} href={matchHref?.(m)} final={round === finalRound} crown={crown} />
          </li>
        ))}
      </ul>
    </li>
  );
  return (
    <div className="stack">
      <BracketFrame titles={[...before.map((c) => c.title), ...(third ? ['季軍賽'] : []), ...last.map((c) => c.title)]} label="賽程表" overlay={overlay} scrollRef={scrollRef}>
        {before.map(roundColumn)}
        {third && (
          <li className={styles.round}>
            <h3 className="visually-hidden">季軍賽</h3>
            <ul className={styles.roundList}>
              <li className={styles.slot}>
                <MatchCard match={third} href={matchHref?.(third)} />
              </li>
            </ul>
          </li>
        )}
        {last.map(roundColumn)}
      </BracketFrame>
      <Placements matches={matches} matchHref={matchHref} />
    </div>
  );
}

export function RoundsList({ matches, matchHref }: { matches: MatchView[]; matchHref?: MatchHref }) {
  const rounds = [...new Set(matches.map((m) => m.round))].sort((a, b) => b - a);
  return (
    <div className={styles.rounds}>
      {rounds.map((round) => (
        <section key={round}>
          <h3 className={styles.roundTitle}>第 {round} 輪</h3>
          <ul className={styles.grid}>
            {matches
              .filter((m) => m.round === round)
              .sort((a, b) => a.slot - b.slot)
              .map((m) => (
                <li key={m.id}>
                  <MatchCard match={m} href={matchHref?.(m)} />
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function Standings({ board }: { board: EventBoard }) {
  if (board.standings.length === 0) return null;
  return (
    <div className="table-scroll">
      <table className="table">
        <caption className="visually-hidden">目前戰績</caption>
        <thead>
          <tr>
            <th scope="col">名次</th>
            <th scope="col">{isTeamFormat(board.format) ? '隊伍' : '選手'}</th>
            <th scope="col">勝</th>
            <th scope="col">敗</th>
            <th scope="col">得失分</th>
          </tr>
        </thead>
        <tbody>
          {board.standings.map((s) => (
            <tr key={s.entryId}>
              <td className="num">{s.rank}</td>
              <td>
                <strong>{s.name}</strong>
                {s.teamName && <span className="muted">　{s.teamName}</span>}
              </td>
              <td className="num">{s.wins}</td>
              <td className="num">{s.losses}</td>
              <td className="num">{s.pointDiff > 0 ? `+${s.pointDiff}` : s.pointDiff}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const ZOOM_KEY = 'board-zoom';
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 1.5;
const ZOOM_STEP = 0.1;

/** 桌面自動縮小賽程時最多縮到這裡，再小字就看不清楚，剩下的交給橫向捲動 */
const ZOOM_FIT_MIN = 0.8;

function readStoredZoom(): number | null {
  try {
    const raw = localStorage.getItem(ZOOM_KEY);
    const v = Number(raw);
    if (raw !== null && v >= ZOOM_MIN && v <= ZOOM_MAX) return v;
  } catch {
    /* 無痕模式等情況讀不到就用預設值 */
  }
  return null;
}

/** 賽程縮放比例；記在瀏覽器裡，下次打開沿用 */
function useBoardZoom(kiosk = false) {
  const [zoom, setZoomState] = useState(() => (kiosk ? null : readStoredZoom()) ?? 1);
  const setZoom = (update: (prev: number) => number) => {
    setZoomState((prev) => {
      const v = Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, update(prev))) * 10) / 10;
      try {
        localStorage.setItem(ZOOM_KEY, String(v));
      } catch {
        /* 存不了就只在這次瀏覽有效 */
      }
      return v;
    });
  };
  /** 只調這次畫面的比例，不寫進瀏覽器；使用者自己按過縮放才記住 */
  const fitZoom = (v: number) => setZoomState(v);
  return [zoom, setZoom, fitZoom] as const;
}

/**
 * 桌面寬螢幕、使用者沒自己調過縮放時，把太寬的樹狀賽程縮到放得下（最多縮到 ZOOM_FIT_MIN），
 * 後面的輪次至少露出一部分，不會整欄藏在捲動範圍外。
 */
function useFitBracket(container: RefObject<HTMLDivElement | null>, fitZoom: (v: number) => void, key: unknown, kiosk: boolean) {
  useLayoutEffect(() => {
    // 投屏由外層整張等比縮放，這裡不調
    if (kiosk || readStoredZoom() !== null || !window.matchMedia('(min-width: 900px)').matches) return;
    const box = container.current?.querySelector<HTMLElement>(`.${styles.bracketScroll}`);
    const ol = box?.querySelector('ol');
    if (!box || !ol) return;
    const pad = box.scrollWidth - ol.scrollWidth;
    const ratio = (box.clientWidth - pad) / ol.scrollWidth;
    if (ratio >= 1) return;
    fitZoom(Math.max(ZOOM_FIT_MIN, Math.floor(ratio * 10) / 10));
  }, [key, kiosk]);
}

function ZoomControls({ zoom, onChange }: { zoom: number; onChange: (update: (prev: number) => number) => void }) {
  return (
    <div className={styles.zoom} role="group" aria-label="賽程縮放">
      <button type="button" className="btn btn-outline btn-small" onClick={() => onChange((z) => z - ZOOM_STEP)} disabled={zoom <= ZOOM_MIN} aria-label="縮小">
        −
      </button>
      <button type="button" className={`btn btn-outline btn-small num ${styles.zoomValue}`} onClick={() => onChange(() => 1)} disabled={zoom === 1} aria-label="恢復 100%" title="恢復 100%">
        {Math.round(zoom * 100)}%
      </button>
      <button type="button" className="btn btn-outline btn-small" onClick={() => onChange((z) => z + ZOOM_STEP)} disabled={zoom >= ZOOM_MAX} aria-label="放大">
        ＋
      </button>
    </div>
  );
}

interface BoardProps {
  board: EventBoard;
  matchHref?: MatchHref;
  heatHref?: HeatHref;
  /** 看賽程的選手自己的報名，用來在大型賽程裡列出「我的場次」 */
  myEntryIds?: number[];
  /** 店內投屏：沒有縮放按鈕與捲動，整張賽程照原尺寸排開（由投屏頁等比縮放），大型單淘汰直接顯示完整樹狀圖 */
  kiosk?: boolean;
}

function BoardContent({ board, matchHref, heatHref, myEntryIds, kiosk = false }: BoardProps) {
  if (board.format === 'heats') return <HeatTree heats={board.heats} heatHref={heatHref} />;
  const main = board.matches.filter((m) => m.stage === 'main');
  if (isEliminationFormat(board.format)) {
    return kiosk ? <BracketTree matches={main} /> : <Bracket matches={main} matchHref={matchHref} myEntryIds={myEntryIds} />;
  }
  const playoff = board.matches.filter((m) => m.stage === 'playoff');
  const tiebreaks = tiebreakSections(board.matches);
  return (
    <div className="stack">
      {playoff.length > 0 && (
        <section className="stack">
          <h3 className={styles.roundTitle}>決賽圈</h3>
          <Bracket matches={playoff} matchHref={matchHref} myEntryIds={myEntryIds} />
        </section>
      )}
      {tiebreaks.map((t) => (
        <section key={t.key} className="stack">
          <h3 className={styles.roundTitle}>同分加賽：{t.title}</h3>
          {t.roundRobin.length > 1 ? (
            <CrossTable matches={t.roundRobin} game={board.game} matchHref={matchHref} caption="小循環對戰表" teams={isTeamFormat(board.format)} />
          ) : (
            <ul className={styles.grid}>
              {t.roundRobin.map((m) => (
                <li key={m.id}>
                  <MatchCard match={m} href={matchHref?.(m)} />
                </li>
              ))}
            </ul>
          )}
          {t.eliminations.map((e) => (
            <section key={e.key} className="stack">
              <h4 className={styles.roundTitle}>{e.title}</h4>
              <Bracket matches={e.matches} matchHref={matchHref} myEntryIds={myEntryIds} crown={e.crown} />
            </section>
          ))}
        </section>
      ))}
      {isRoundRobinFormat(board.format) && <CrossTable matches={main} game={board.game} matchHref={matchHref} teams={isTeamFormat(board.format)} />}
      <Standings board={board} />
      <RoundsList matches={main} matchHref={matchHref} />
    </div>
  );
}

export function BoardView({ board, matchHref, heatHref, myEntryIds, kiosk = false }: BoardProps) {
  const [zoom, setZoom, fitZoom] = useBoardZoom(kiosk);
  const container = useRef<HTMLDivElement>(null);
  useFitBracket(container, fitZoom, `${board.format}:${board.matches.length}:${board.heats.length}`, kiosk);
  if (board.matches.length === 0 && board.heats.length === 0) return <p className="muted">尚未產生賽程。</p>;
  return (
    <WinOnly.Provider value={WIN_ONLY_GAMES.includes(board.game)}>
      <div ref={container} className={styles.zoomable} data-kiosk={kiosk ? '' : undefined} style={{ '--board-zoom': zoom } as CSSProperties}>
        {!kiosk && <ZoomControls zoom={zoom} onChange={setZoom} />}
        <BoardContent board={board} matchHref={matchHref} heatHref={heatHref} myEntryIds={myEntryIds} kiosk={kiosk} />
      </div>
    </WinOnly.Provider>
  );
}
