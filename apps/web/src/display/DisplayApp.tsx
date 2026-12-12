// 寬體英文大字和前台選手證共用同一套字
import '@fontsource-variable/archivo/wdth.css';
import {
  GAME_LABELS,
  WIN_ONLY_GAMES,
  eventFormatLabel,
  isEliminationFormat,
  matchLabel,
  type DisplayEvent,
  type DisplayHallOfFame,
  type DisplayScore,
  type DisplaySnapshot,
  type EventBoard,
  type MatchView,
} from '@funplanet/shared';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useParams } from 'react-router';
import { BoardView, RoundsList, Standings, WinOnlyScope } from '../components/Board';
import { LiveCourts } from '../components/LiveCourt';
import { MatchIdentity } from '../components/MatchIdentity';
import { PlanetScene } from '../components/PlanetScene';
import { PassSectionHead, passTheme, passWide } from '../components/PlayerPass';
import { formatDay, formatTime } from '../lib/format';
import { FitBox } from './FitBox';
import { gsap, prefersReducedMotion, TV_EASE, useGSAP } from './motion';
import { RankList } from './RankChanges';
import { AdvanceMotion, FinishMotion, RankMotion } from './MotionClip';
import { findAdvances, type DisplayAdvance } from './advance';
import { DecoAvatar, decoBar, DecoTitles } from './Decorated';
import { HallOfFameSlide } from './HallOfFameSlide';
import { useDisplayFeed } from './useDisplayFeed';
import styles from './Display.module.css';

/** 畫面以 1280×720 排版，再整張等比放大到電視尺寸 */
const STAGE_W = 1280;
const STAGE_H = 720;
/** 同時有好幾場賽事時，每場停留多久 */
const ROTATE_MS = 20_000;
/** 滑鼠多久沒動就藏起游標與全螢幕按鈕 */
const IDLE_MS = 3000;
/** 剛報到的人亮起多久 */
const FRESH_MS = 15_000;
/** 現在對戰最多顯示幾場，更多的只列場數 */
const MAX_BOUTS = 8;
/** 超過這麼多場就排成兩欄，LIVE 欄加寬 */
const COLUMNS_AFTER = 2;
/** 超過這麼多場就換成緊湊卡片 */
const COMPACT_AFTER = 4;

function useStageScale() {
  const read = () => Math.min(window.innerWidth / STAGE_W, window.innerHeight / STAGE_H);
  const [scale, setScale] = useState(read);
  useEffect(() => {
    const onResize = () => setScale(read());
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return scale;
}

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 10_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

/** 滑鼠一陣子沒動就藏起游標；全螢幕按鈕跟著顯示或隱藏 */
function useIdle() {
  const [idle, setIdle] = useState(true);
  useEffect(() => {
    let timer = 0;
    const wake = () => {
      setIdle(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setIdle(true), IDLE_MS);
    };
    window.addEventListener('pointermove', wake);
    window.addEventListener('keydown', wake);
    return () => {
      window.removeEventListener('pointermove', wake);
      window.removeEventListener('keydown', wake);
      window.clearTimeout(timer);
    };
  }, []);
  return idle;
}

function useFullscreen() {
  const [on, setOn] = useState(() => document.fullscreenElement !== null);
  useEffect(() => {
    const sync = () => setOn(document.fullscreenElement !== null);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  const enter = () => void document.documentElement.requestFullscreen?.().catch(() => undefined);
  return [on, enter] as const;
}

/** 投屏網址不該被搜尋引擎收錄 */
function useNoIndex() {
  useEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'robots';
    meta.content = 'noindex, nofollow';
    document.head.append(meta);
    const title = document.title;
    document.title = '店內投屏';
    return () => {
      meta.remove();
      document.title = title;
    };
  }, []);
}

/* ---------- 動畫 ---------- */

/**
 * 數字變動時從舊值滾到新值，並輕輕彈一下。
 * React 只渲染第一次的值，之後的數字由 GSAP 直接寫進文字，兩者不會互相覆蓋。
 */
function CountUp({ value, className }: { value: number; className?: string }) {
  const el = useRef<HTMLSpanElement>(null);
  const [initial] = useState(value);
  const shown = useRef(value);
  useGSAP(
    () => {
      const node = el.current;
      if (!node || shown.current === value) return;
      if (prefersReducedMotion()) {
        shown.current = value;
        node.textContent = String(value);
        return;
      }
      const counter = { n: shown.current };
      gsap.to(counter, {
        n: value,
        duration: 0.8,
        ease: 'power2.out',
        snap: { n: 1 },
        onUpdate: () => {
          shown.current = counter.n;
          node.textContent = String(counter.n);
        },
      });
      gsap.fromTo(node, { scale: 1.25 }, { scale: 1, duration: 0.7, ease: 'back.out(3)' });
    },
    { dependencies: [value], scope: el },
  );
  return (
    <span ref={el} className={`${styles.countUp} ${className ?? ''}`}>
      {initial}
    </span>
  );
}

/**
 * 切換賽事或階段時，畫面裡標了 data-enter 的區塊依序淡入、往上浮。
 * 以 key 重新掛載觸發，離場不另做動畫，避免兩個畫面疊在一起。
 */
function Scene({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  useGSAP(
    () => {
      if (prefersReducedMotion()) return;
      gsap.from('[data-enter]', { autoAlpha: 0, y: 24, duration: 0.7, ease: TV_EASE, stagger: 0.12 });
    },
    { scope: root },
  );
  return (
    <div ref={root} className={styles.scene}>
      {children}
    </div>
  );
}

/* ---------- 報到 ---------- */

/** 記住每個人第一次在畫面上變成已報到的時間，剛報到的亮起來 */
function useFreshCheckIns(event: DisplayEvent) {
  const seen = useRef<Map<number, number> | null>(null);
  const [, rerender] = useState(0);
  const now = Date.now();
  if (seen.current === null) {
    // 第一次載入時已經報到的人不算剛報到
    seen.current = new Map(event.checkIn.entries.filter((e) => e.checkedIn).map((e) => [e.entryId, 0] as const));
  }
  for (const e of event.checkIn.entries) {
    if (e.checkedIn && !seen.current.has(e.entryId)) seen.current.set(e.entryId, now);
    if (!e.checkedIn) seen.current.delete(e.entryId);
  }
  const fresh = new Set([...seen.current].filter(([, at]) => at > 0 && now - at < FRESH_MS).map(([id]) => id));
  useEffect(() => {
    if (fresh.size === 0) return;
    const id = window.setTimeout(() => rerender((n) => n + 1), FRESH_MS);
    return () => window.clearTimeout(id);
  });
  return fresh;
}

/** 報到名單一頁固定 4 欄 × 8 列；超過就分頁輪播。卡片大小固定，人少時也不放大 */
const ROSTER_COLUMNS = 4;
const ROSTER_ROWS = 8;
const ROSTER_PAGE = ROSTER_COLUMNS * ROSTER_ROWS;
const ROSTER_PAGE_MS = 8000;

function CheckInView({ event }: { event: DisplayEvent }) {
  const { checkedIn, total, entries } = event.checkIn;
  const fresh = useFreshCheckIns(event);
  const ratio = total === 0 ? 0 : checkedIn / total;
  const root = useRef<HTMLDivElement>(null);
  const popped = useRef(new Set<number>());
  const freshKey = [...fresh].sort((a, b) => a - b).join(',');

  // 人多時分頁輪播；有人剛報到就跳到他那一頁，讓他看到自己報到成功
  const pages = Math.max(1, Math.ceil(entries.length / ROSTER_PAGE));
  const [page, setPage] = useState(0);
  const shownPage = page % pages;
  useEffect(() => {
    if (pages <= 1) return;
    const id = window.setTimeout(() => setPage((p) => (p + 1) % pages), ROSTER_PAGE_MS);
    return () => window.clearTimeout(id);
  }, [page, pages]);
  const jumped = useRef(new Set<number>());
  useEffect(() => {
    const newcomers = [...fresh].filter((id) => !jumped.current.has(id));
    newcomers.forEach((id) => jumped.current.add(id));
    const last = newcomers[newcomers.length - 1];
    if (last === undefined || pages <= 1) return;
    const index = entries.findIndex((e) => e.entryId === last);
    if (index >= 0) setPage(Math.floor(index / ROSTER_PAGE));
    // 只在有新報到時跳頁，平常的輪播不受影響
  }, [freshKey]);
  const shown = entries.slice(shownPage * ROSTER_PAGE, (shownPage + 1) * ROSTER_PAGE);

  // 進度條：第一次從 0 長到目前比例，之後跟著報到人數延伸
  useGSAP(
    () => {
      gsap.to('[data-meter]', { scaleX: ratio, duration: prefersReducedMotion() ? 0 : 0.9, ease: TV_EASE });
    },
    { dependencies: [ratio], scope: root },
  );

  // 剛報到的人：卡片彈出來，一眼看到自己報到成功
  useGSAP(
    () => {
      const newcomers = [...fresh].filter((id) => !popped.current.has(id));
      newcomers.forEach((id) => popped.current.add(id));
      if (newcomers.length === 0 || prefersReducedMotion()) return;
      const targets = newcomers.flatMap((id) => root.current?.querySelector(`[data-entry="${id}"]`) ?? []);
      gsap.fromTo(targets, { scale: 0.8, autoAlpha: 0.3 }, { scale: 1, autoAlpha: 1, duration: 0.7, ease: 'back.out(2.5)', stagger: 0.1 });
    },
    { dependencies: [freshKey], scope: root },
  );

  // 換頁時新的一頁淡入
  const firstPage = useRef(true);
  useGSAP(
    () => {
      if (firstPage.current) {
        firstPage.current = false;
        return;
      }
      if (prefersReducedMotion()) return;
      gsap.from('[data-roster]', { autoAlpha: 0, y: 16, duration: 0.5, ease: TV_EASE });
    },
    { dependencies: [shownPage], scope: root },
  );

  return (
    <div ref={root} className={styles.checkIn}>
      <div className={styles.checkInHead} data-enter="">
        <PassSectionHead en="Check-in" zh={event.event.state === 'check_in' ? '報到進行中' : '報到尚未開始'} />
        <p className={styles.checkInCount} data-wide={total >= 100 ? '' : undefined}>
          <CountUp value={checkedIn} className={`${passWide} ${styles.big} num`} />
          <span className={`${passWide} ${styles.of} num`}>/{total}</span>
        </p>
        <p className={styles.unit}>已報到</p>
        <div className={styles.meter} role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={checkedIn} aria-label="報到進度">
          <span className={styles.meterFill} data-meter="" />
        </div>
        <p className={styles.note}>
          開賽時間 <span className="num">{formatTime(event.event.startsAt)}</span>
          {total > checkedIn && <>　還有 <span className="num">{total - checkedIn}</span> 位未報到，請到櫃台出示選手證。</>}
        </p>
      </div>
      <div className={styles.rosterBox} data-enter="">
        {/* 頁碼列一律佔位，一頁或多頁時卡片都一樣大 */}
        <p className={styles.rosterPage}>
          {pages > 1 && (
            <>
              <span className="num">{shownPage + 1}</span> / <span className="num">{pages}</span>
            </>
          )}
        </p>
        {entries.length === 0 ? (
          <p className={styles.empty}>還沒有人報名這場賽事。</p>
        ) : (
          <ul key={shownPage} className={styles.roster} style={{ '--columns': ROSTER_COLUMNS, '--rows': ROSTER_ROWS } as CSSProperties} data-roster="">
              {shown.map((e) => {
                const [bar, barHost] = decoBar(e);
                return (
                  <li key={e.entryId} className={`${styles.rosterItem} ${barHost}`} data-entry={e.entryId} data-checked={e.checkedIn ? '' : undefined} data-fresh={fresh.has(e.entryId) ? '' : undefined}>
                    {bar}
                    <DecoAvatar player={e} size={28} />
                    <span className={styles.rosterName}>
                      <span className={styles.rosterTop}>
                        <span className={styles.nameLine}>{e.name}</span>
                        <span className={styles.rosterMark}>{e.checkedIn ? '已報到' : '未報到'}</span>
                      </span>
                      <DecoTitles player={e} className={styles.lineTitles} />
                    </span>
                  </li>
                );
              })}
          </ul>
        )}
      </div>
    </div>
  );
}

/* ---------- 進行中 ---------- */

function Bout({ match, winOnly, avatar }: { match: MatchView; winOnly: boolean; avatar: number }) {
  return (
    <li className={styles.bout} data-bout={match.id}>
      <p className={styles.boutHead}>
        <span>{matchLabel(match)}</span>
        {match.refereeName && <span>裁判 {match.refereeName}</span>}
      </p>
      {[
        { player: match.player1, score: match.score1 },
        { player: match.player2, score: match.score2 },
      ].map((side, i) => (
        <div key={i} className={styles.boutSide}>
          <MatchIdentity player={side.player} avatar={avatar} fit />
          {!winOnly && (side.player ? <CountUp value={side.score} className={`${styles.boutScore} num`} /> : <span className={`${styles.boutScore} num`}>–</span>)}
        </div>
      ))}
    </li>
  );
}

/**
 * 場次卡片排不進 LIVE 欄的高度時，整份清單等比縮小（電視上沒有人能捲動）。
 * 縮小時同步把寬度放大成 1/縮放比例，縮完仍然剛好填滿欄寬。
 */
function useFitHeight() {
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const outer = box.current;
    const inner = list.current;
    if (!outer || !inner) return;
    const apply = (scale: number) => {
      inner.style.width = scale < 1 ? `${100 / scale}%` : '';
      inner.style.transform = scale < 1 ? `scale(${scale})` : '';
    };
    const fit = () => {
      const room = outer.clientHeight;
      if (room === 0) return;
      apply(1);
      let scale = Math.min(1, room / inner.offsetHeight);
      // 加寬後卡片可能變矮，再量一次取剛好放得下的比例
      if (scale < 1) {
        apply(scale);
        scale = Math.min(1, room / inner.offsetHeight);
      }
      apply(scale);
    };
    fit();
    const observer = new ResizeObserver(() => fit());
    observer.observe(outer);
    // 稱號、背景版圖片載入後卡片會長高
    inner.addEventListener('load', fit, true);
    return () => {
      observer.disconnect();
      inner.removeEventListener('load', fit, true);
    };
  });
  return [box, list] as const;
}

function NowPlaying({ board }: { board: EventBoard }) {
  const winOnly = WIN_ONLY_GAMES.includes(board.game);
  const root = useRef<HTMLDivElement>(null);
  const [fitBox, fitList] = useFitHeight();
  const seen = useRef<Set<number> | null>(null);
  const liveKey = board.matches
    .filter((m) => m.status === 'live' && !m.isBye)
    .map((m) => m.id)
    .join(',');
  // 新開打的場次從左邊滑進來；第一次載入交給整個畫面的進場動畫
  useGSAP(
    () => {
      const ids = liveKey ? liveKey.split(',').map(Number) : [];
      const first = seen.current === null;
      const fresh = first ? [] : ids.filter((id) => !seen.current!.has(id));
      seen.current = new Set(ids);
      if (fresh.length === 0 || prefersReducedMotion()) return;
      const targets = fresh.flatMap((id) => root.current?.querySelector(`[data-bout="${id}"]`) ?? []);
      gsap.from(targets, { autoAlpha: 0, x: -32, duration: 0.6, ease: TV_EASE, stagger: 0.1 });
    },
    { dependencies: [liveKey], scope: root },
  );
  if (board.format === 'heats') {
    return (
      <div className={styles.nowHeats}>
        <LiveCourts matches={[]} heats={board.heats} layout="row" />
      </div>
    );
  }
  const live = board.matches.filter((m) => m.status === 'live' && !m.isBye);
  const ready = board.matches.filter((m) => m.status === 'ready' && !m.isBye);
  if (live.length === 0) {
    return <p className={styles.nowEmpty}>{ready.length > 0 ? `下一場等待裁判，共 ${ready.length} 場。` : '等待下一輪對手確定。'}</p>;
  }
  const shown = live.slice(0, MAX_BOUTS);
  // 三場以上排成兩欄（外層 LIVE 欄同時加寬）；五場以上換成緊湊卡片，還放不下就整份等比縮小
  const compact = shown.length > COMPACT_AFTER;
  return (
    <div ref={root} className={styles.nowWrap}>
      <div ref={fitBox} className={styles.boutsBox}>
        <ul ref={fitList} className={styles.bouts} data-compact={compact ? '' : undefined} data-columns={shown.length > COLUMNS_AFTER ? 2 : 1}>
          {shown.map((m) => (
            <Bout key={m.id} match={m} winOnly={winOnly} avatar={compact ? 28 : 36} />
          ))}
        </ul>
      </div>
      {(live.length > shown.length || ready.length > 0) && (
        <p className={styles.nowMore}>
          {live.length > shown.length && <>另有 <span className="num">{live.length - shown.length}</span> 場比賽中　</>}
          {ready.length > 0 && <>等待開打 <span className="num">{ready.length}</span> 場</>}
        </p>
      )}
    </div>
  );
}

/* ---------- 大型淘汰賽：整棵樹放不下時，只看目前這一輪 ---------- */

/** 第一輪超過這麼多場（64 人以上），整棵賽程樹在電視上會小到看不清 */
const LARGE_BRACKET_FIRST_ROUND = 16;
/** 每一區顯示目前這一輪的幾場（下一輪自然是一半） */
const SECTION_MATCHES = 8;
const SECTION_MS = 10_000;

function mainBracket(board: EventBoard) {
  return board.matches.filter((m) => m.stage === 'main' && m.bracket === 'main');
}

function isLargeBracket(board: EventBoard): boolean {
  return mainBracket(board).filter((m) => m.round === 1).length > LARGE_BRACKET_FIRST_ROUND;
}

/**
 * 大型淘汰賽的賽程：目前這一輪＋下一輪，依籤表切成每區 8 場，自動輪播。
 * 同一區的下一輪場次，正好是這 8 場勝方要去的 4 場。
 */
function RoundSections({ board }: { board: EventBoard }) {
  const main = mainBracket(board);
  const open = main.filter((m) => !m.isBye && m.status !== 'done').map((m) => m.round);
  const round = open.length > 0 ? Math.min(...open) : Math.max(...main.map((m) => m.round));
  const current = main.filter((m) => m.round === round).sort((a, b) => a.slot - b.slot);
  const next = main.filter((m) => m.round === round + 1);
  const sections = Math.max(1, Math.ceil(current.length / SECTION_MATCHES));
  const [section, setSection] = useState(0);
  const shown = section % sections;
  useEffect(() => {
    if (sections <= 1) return;
    const id = window.setTimeout(() => setSection((s) => (s + 1) % sections), SECTION_MS);
    return () => window.clearTimeout(id);
  }, [section, sections]);
  const root = useRef<HTMLDivElement>(null);
  // 換區時新的一區淡入（第一次進場交給整個畫面的進場動畫）
  const firstSection = useRef(true);
  useGSAP(
    () => {
      if (firstSection.current) {
        firstSection.current = false;
        return;
      }
      if (prefersReducedMotion()) return;
      gsap.from('[data-section]', { autoAlpha: 0, x: 32, duration: 0.6, ease: TV_EASE });
    },
    { dependencies: [round, shown], scope: root },
  );
  const here = current.slice(shown * SECTION_MATCHES, (shown + 1) * SECTION_MATCHES);
  const slots = new Set(here.map((m) => Math.floor(m.slot / 2)));
  const ahead = next.filter((m) => slots.has(m.slot));
  return (
    <WinOnlyScope game={board.game}>
      <div ref={root} className={styles.sections}>
        <p className={styles.sectionLabel}>
          第 <span className="num">{round}</span> 輪
          {sections > 1 && (
            <>
              ・第 <span className="num">{shown + 1}</span> / <span className="num">{sections}</span> 區
            </>
          )}
        </p>
        {/* 外層賽程區已經會等比縮放 */}
        <div key={`${round}:${shown}`} className={styles.sectionRounds} data-section="">
          <RoundsList matches={here} />
          {ahead.length > 0 && <RoundsList matches={ahead} />}
        </div>
      </div>
    </WinOnlyScope>
  );
}

/** 瑞士輪、循環賽：目前這一輪的對戰＋戰績；有決賽圈時改顯示決賽圈 */
function Schedule({ board }: { board: EventBoard }) {
  if (isEliminationFormat(board.format) && isLargeBracket(board)) return <RoundSections board={board} />;
  if (board.format === 'heats' || isEliminationFormat(board.format)) return <BoardView board={board} kiosk />;
  const playoff = board.matches.filter((m) => m.stage === 'playoff');
  if (playoff.length > 0) {
    const bracket: EventBoard = { ...board, format: 'single_elimination', matches: playoff.map((m) => ({ ...m, stage: 'main' })) };
    return <BoardView board={bracket} kiosk />;
  }
  const main = board.matches.filter((m) => m.stage === 'main');
  const current = main.filter((m) => !m.isBye && m.status !== 'done').reduce((r, m) => Math.min(r, m.round), Infinity);
  const round = Number.isFinite(current) ? current : Math.max(0, ...main.map((m) => m.round));
  return (
    <WinOnlyScope game={board.game}>
      <div className={styles.scheduleSplit}>
        <section className={styles.scheduleRound}>
          <RoundsList matches={main.filter((m) => m.round === round)} />
        </section>
        {board.standings.length > 0 && (
          <section className={styles.scheduleStandings}>
            <h3 className={styles.standingsTitle}>目前戰績</h3>
            <Standings board={board} />
          </section>
        )}
      </div>
    </WinOnlyScope>
  );
}

/* ---------- 冠亞戰、季殿戰 ---------- */

interface Finals {
  final: MatchView | null;
  third: MatchView | null;
}

/**
 * 淘汰賽打到冠亞戰（主籤表最後一輪）或季殿戰（p3-4）時，賽程樹已經不重要，改成兩場比賽的大畫面。
 * 瑞士輪、循環賽看決賽圈；分組晉級沒有冠亞戰。只要其中一場在等開打或進行中就切換。
 */
function finalsOf(board: EventBoard): Finals | null {
  if (board.format === 'heats') return null;
  const pool = isEliminationFormat(board.format) ? board.matches.filter((m) => m.stage === 'main') : board.matches.filter((m) => m.stage === 'playoff');
  const main = pool.filter((m) => m.bracket === 'main');
  if (main.length === 0) return null;
  const lastRound = Math.max(...main.map((m) => m.round));
  const finals = main.filter((m) => m.round === lastRound);
  const final = finals.length === 1 && lastRound > 1 ? finals[0]! : null;
  const third = pool.find((m) => m.bracket === 'p3-4') ?? null;
  const active = (m: MatchView | null) => m !== null && (m.status === 'live' || m.status === 'ready');
  if (!active(final) && !active(third)) return null;
  // 季殿戰打完、冠亞戰還沒結束時，畫面只留冠亞戰
  return { final, third: third?.status === 'done' && active(final) ? null : third };
}

function FinalSide({ match, side, winOnly }: { match: MatchView; side: 1 | 2; winOnly: boolean }) {
  const player = side === 1 ? match.player1 : match.player2;
  const score = side === 1 ? match.score1 : match.score2;
  const won = match.status === 'done' && player !== null && match.winnerEntryId === player.entryId;
  const [bar, barHost] = decoBar(player);
  return (
    <div className={`${styles.finalSide} ${barHost}`} data-side={side} data-won={won ? '' : undefined}>
      {bar}
      <DecoAvatar player={player} size={88} />
      <strong className={styles.finalName}>{player?.name ?? '待定'}</strong>
      {/* 稱號列一律佔位，兩邊有沒有稱號，頭像、名字、比分都對齊在同一高度 */}
      <span className={styles.finalTitleRow}>
        <DecoTitles player={player} className={`${styles.centerTitles} ${styles.finalTitles}`} />
      </span>
      {/* 戰隊列一律佔位，只有一邊有戰隊時兩邊比分仍在同一高度 */}
      <span className={`${styles.rankTeam} ${styles.finalTeam}`}>{player?.teamName ?? ''}</span>
      {!winOnly && player && <CountUp value={score} className={`${passWide} ${styles.finalScore} num`} />}
      {winOnly && won && <span className={`${passWide} ${styles.finalScore}`}>Win</span>}
    </div>
  );
}

const FINAL_STATUS: Record<MatchView['status'], string> = { pending: '等待對手', ready: '等待開打', live: '進行中', done: '已結束' };

function FinalCard({ match, kind, winOnly }: { match: MatchView; kind: 'final' | 'third'; winOnly: boolean }) {
  return (
    <section className={styles.finalCard} data-kind={kind} data-status={match.status} data-final-card="" aria-label={kind === 'final' ? '冠亞戰' : '季殿戰'}>
      <div className={styles.finalHead}>
        <PassSectionHead en={kind === 'final' ? 'Final' : 'Bronze'} zh={kind === 'final' ? '冠亞戰' : '季殿戰'} />
        <span className={styles.finalStatus} data-status={match.status}>
          {match.status === 'live' && <span className={styles.liveDot} aria-hidden="true" />}
          {FINAL_STATUS[match.status]}
          {match.refereeName && match.status === 'live' && <>　裁判 {match.refereeName}</>}
        </span>
      </div>
      <div className={styles.finalVs}>
        <FinalSide match={match} side={1} winOnly={winOnly} />
        <span className={`${passWide} ${styles.vs}`} aria-hidden="true">VS</span>
        <FinalSide match={match} side={2} winOnly={winOnly} />
      </div>
    </section>
  );
}

function FinalsView({ finals, board }: { finals: Finals; board: EventBoard }) {
  const root = useRef<HTMLDivElement>(null);
  const winOnly = WIN_ONLY_GAMES.includes(board.game);
  useGSAP(
    () => {
      if (prefersReducedMotion()) return;
      const tl = gsap.timeline({ defaults: { ease: TV_EASE } });
      tl.from('[data-final-card]', { autoAlpha: 0, y: 40, duration: 0.8, stagger: 0.2 })
        .from('[data-side="1"]', { autoAlpha: 0, x: -80, duration: 0.7 }, '-=0.4')
        .from('[data-side="2"]', { autoAlpha: 0, x: 80, duration: 0.7 }, '<')
        .from(`.${styles.vs}`, { autoAlpha: 0, scale: 2.4, duration: 0.5, ease: 'power4.in' }, '-=0.3');
    },
    { scope: root },
  );
  return (
    <div ref={root} className={styles.finals} data-count={finals.final && finals.third ? 2 : 1}>
      {finals.final && <FinalCard match={finals.final} kind="final" winOnly={winOnly} />}
      {finals.third && <FinalCard match={finals.third} kind="third" winOnly={winOnly} />}
    </div>
  );
}

function RunningView({ event }: { event: DisplayEvent }) {
  const board = event.board;
  if (!board) return null;
  const finals = finalsOf(board);
  if (finals) return <FinalsView finals={finals} board={board} />;
  const live = board.matches.filter((m) => m.status === 'live' && !m.isBye).length;
  return (
    <div className={styles.running} data-wide={live > COLUMNS_AFTER ? '' : undefined}>
      <section className={styles.now} aria-label="目前對戰" data-enter="">
        <PassSectionHead
          en="Live"
          zh={
            <span className={styles.liveMark}>
              <span className={styles.liveDot} aria-hidden="true" />
              目前對戰
            </span>
          }
        />
        <NowPlaying board={board} />
      </section>
      <section className={styles.schedule} aria-label="賽程" data-enter="">
        <PassSectionHead en="Bracket" zh="賽程" />
        {board.matches.length === 0 && board.heats.length === 0 ? (
          <p className={styles.empty}>賽程產生中。</p>
        ) : (
          <FitBox max={1.4}>
            <Schedule board={board} />
          </FitBox>
        )}
      </section>
    </div>
  );
}

/* ---------- 結束 ---------- */

const playedKey = (eventId: number) => `display-rank-played:${eventId}`;

function hasPlayed(eventId: number) {
  try {
    return sessionStorage.getItem(playedKey(eventId)) !== null;
  } catch {
    return false;
  }
}

function markPlayed(eventId: number) {
  try {
    sessionStorage.setItem(playedKey(eventId), '1');
  } catch {
    /* 存不了就每次重新整理都再播一次 */
  }
}

function FinishedView({ event, onShowing }: { event: DisplayEvent; onShowing: (busy: boolean) => void }) {
  const id = event.event.id;
  const changes = event.rankChanges;
  const [show, setShow] = useState(() => changes !== null && !hasPlayed(id));
  const seasonTitle = `本季${GAME_LABELS[event.event.game]}排行榜 前 10 名`;
  useEffect(() => {
    onShowing(show);
    return () => onShowing(false);
  }, [show, onShowing]);
  const done = useCallback(() => {
    markPlayed(id);
    setShow(false);
  }, [id]);

  if (show && changes) {
    return (
      <div className={styles.clipBox}>
        <RankMotion changes={changes} title={seasonTitle} eventName={event.event.name} onDone={done} />
      </div>
    );
  }
  return <Results event={event} seasonTitle={seasonTitle} />;
}

/** 本場名次像頒獎一樣從後面的名次揭曉，最後才是冠軍 */
function Results({ event, seasonTitle }: { event: DisplayEvent; seasonTitle: string }) {
  const changes = event.rankChanges;
  const podium = event.placings.filter((p) => p.rank <= 3).slice(0, 3);
  const rest = event.placings.filter((p) => p.rank > 3).slice(0, changes ? 6 : 10);
  const root = useRef<HTMLDivElement>(null);
  useGSAP(
    () => {
      if (prefersReducedMotion()) return;
      const steps = gsap.utils.toArray<HTMLElement>('[data-podium]', root.current).sort((a, b) => Number(b.dataset.podium) - Number(a.dataset.podium));
      const tl = gsap.timeline({ defaults: { ease: TV_EASE } });
      tl.addLabel('rest')
        .from('[data-placing]', { autoAlpha: 0, x: -32, duration: 0.5, stagger: { each: 0.08, from: 'end' } }, 'rest')
        // 頒獎台從季軍、亞軍到冠軍依序升起
        .addLabel('podium', '-=0.1')
        .from(steps, { autoAlpha: 0, y: 48, duration: 0.8, ease: 'back.out(1.6)', stagger: 0.4 }, 'podium');
    },
    { scope: root },
  );
  return (
    <div ref={root} className={styles.finished} data-split={changes ? '' : undefined}>
      <section className={styles.placings} aria-label="本場名次">
        <PassSectionHead en="Result" zh="本場名次" />
        {event.placings.length === 0 ? (
          <p className={styles.empty}>名次結算中。</p>
        ) : (
          <>
            {podium.length > 0 && (
              <ol className={styles.podium}>
                {podium.map((p, i) => {
                  const [bar, barHost] = decoBar(p);
                  return (
                    <li key={`${p.rank}:${i}`} className={`${styles.podiumStep} ${barHost}`} data-podium={p.rank} data-medal={p.rank}>
                      {bar}
                      <span className={`${passWide} ${styles.podiumRank} num`}>{p.rank}</span>
                      <DecoAvatar player={p} size={p.rank === 1 ? 64 : 48} />
                      <strong className={styles.podiumName}>{p.name}</strong>
                      <DecoTitles player={p} className={styles.centerTitles} />
                      {p.teamName && <span className={styles.rankTeam}>{p.teamName}</span>}
                    </li>
                  );
                })}
              </ol>
            )}
            {rest.length > 0 && (
              <ol className={styles.placingList}>
                {rest.map((p, i) => {
                  const [bar, barHost] = decoBar(p);
                  return (
                    <li key={`${p.rank}:${i}`} className={`${styles.placing} ${barHost}`} data-placing="">
                      {bar}
                      <span className={`${styles.placingRank} num`}>{p.rank}</span>
                      <DecoAvatar player={p} size={28} />
                      <span className={styles.placingName}>
                        <span className={styles.nameLine}>
                          <strong>{p.name}</strong>
                          {p.teamName && <span className={styles.rankTeam}>{p.teamName}</span>}
                        </span>
                        <DecoTitles player={p} className={styles.lineTitles} />
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </>
        )}
      </section>
      {changes && (
        <section className={styles.season} aria-label={seasonTitle}>
          <PassSectionHead en="Rank" zh={seasonTitle} />
          <RankList changes={changes} />
        </section>
      )}
    </div>
  );
}

/* ---------- 外框 ---------- */

const PHASE_LABELS: Record<DisplayEvent['phase'], string> = { check_in: '報到', running: '進行中', finished: '已結束' };

function Header({ snapshot, event, title, index, count, now }: { snapshot: DisplaySnapshot; event: DisplayEvent | null; title?: string; index: number; count: number; now: Date }) {
  const root = useRef<HTMLElement>(null);
  // 輪到下一場或階段改變時，標題與標籤換場
  useGSAP(
    () => {
      if (prefersReducedMotion()) return;
      gsap.from('[data-head-swap]', { autoAlpha: 0, y: 12, duration: 0.6, ease: TV_EASE, stagger: 0.08 });
    },
    { dependencies: [event?.event.id, event?.phase, title], scope: root, revertOnUpdate: true },
  );
  // 場館名稱就是 FUNPLANET 時不重複顯示
  const eyebrow = [...new Set(['FUNPLANET', snapshot.venueName, event && GAME_LABELS[event.event.game], event && eventFormatLabel(event.event)].filter(Boolean))].join(' · ');
  return (
    <header ref={root} className={styles.header}>
      <div className={styles.headerMain}>
        <p className={styles.eyebrow} data-head-swap="">{eyebrow}</p>
        <h1 className={styles.eventName} data-head-swap="">{event ? event.event.name : (title ?? '今日賽事')}</h1>
      </div>
      <div className={styles.headerSide}>
        {event && (
          <span className={styles.phase} data-phase={event.phase} data-head-swap="">
            {event.phase === 'running' && <span className={styles.liveDot} aria-hidden="true" />}
            {PHASE_LABELS[event.phase]}
          </span>
        )}
        {count > 1 && <span className={`${styles.pager} num`}>{index + 1} / {count}</span>}
        <time className={`${passWide} ${styles.clock} num`} dateTime={now.toISOString()}>{formatTime(now.toISOString())}</time>
      </div>
    </header>
  );
}

/** 沒有賽事、網址失效或載入中時的畫面：和前台首頁同一套星球與大字標題 */
function Notice({ eyebrow, word, punch, children }: { eyebrow: string; word: string; punch: string; children?: ReactNode }) {
  return (
    <div className={styles.idle} data-enter="">
      <div className={styles.idlePlanet}>
        <PlanetScene />
      </div>
      <div className={styles.idleText}>
        <p className={styles.eyebrow}>{eyebrow}</p>
        <p className={`${passWide} ${styles.idleWord}`} aria-hidden="true">{word}</p>
        <p className={`${passWide} ${styles.idlePunch}`} aria-hidden="true">{punch}</p>
        {children}
      </div>
    </div>
  );
}

function IdleView({ snapshot }: { snapshot: DisplaySnapshot }) {
  return (
    <Notice eyebrow={[...new Set(['FUNPLANET', snapshot.venueName, '今天沒有進行中的賽事'])].join(' · ')} word="Next" punch="Event.">
      {snapshot.next ? (
        <>
          <p className={styles.idleName}>{snapshot.next.name}</p>
          <p className={`${styles.idleTime} num`}>
            {formatDay(snapshot.next.startsAt)} {formatTime(snapshot.next.startsAt)}
          </p>
        </>
      ) : (
        <p className={styles.idleName}>歡迎光臨 {snapshot.venueName}</p>
      )}
    </Notice>
  );
}

function EventView({ event, onBusy }: { event: DisplayEvent; onBusy: (busy: boolean) => void }) {
  if (event.phase === 'check_in') return <CheckInView event={event} />;
  if (event.phase === 'running') return <RunningView event={event} />;
  return <FinishedView event={event} onShowing={onBusy} />;
}

/** 得分超過這麼久才收到（例如電視剛重新連上）就不補播特效 */
const FX_FRESH_MS = 60_000;
/** 一次湧進很多分時只播最新幾個，不讓特效排隊排太久 */
const FX_MAX_QUEUE = 3;

/** 特效佇列的一筆：得分的終結字卡，或一場淘汰賽打完的晉級字卡 */
type Fx = { kind: 'score'; id: string; score: DisplayScore } | { kind: 'advance'; id: string; advance: DisplayAdvance };

/**
 * 找出畫面上這場賽事新進來的得分與剛打完的淘汰賽，排進特效佇列。
 * 同一次更新裡先播最後一分的終結字卡，再播晉級字卡。
 * 第一次看到某場賽事時只記下目前的狀態，不重播已經發生的得分與晉級。
 */
function useFxQueue(events: DisplayEvent[], shownId: number | null) {
  const seen = useRef(new Map<number, number>());
  const boards = useRef(new Map<number, EventBoard>());
  const [queue, setQueue] = useState<Fx[]>([]);
  useEffect(() => {
    const scores: Fx[] = [];
    const advances: Fx[] = [];
    for (const e of events) {
      const latest = e.scores[0]?.id ?? 0;
      const last = seen.current.get(e.event.id);
      seen.current.set(e.event.id, Math.max(last ?? 0, latest));
      const prevBoard = boards.current.get(e.event.id);
      if (e.board) boards.current.set(e.event.id, e.board);
      if (e.event.id !== shownId) continue;
      if (last !== undefined) {
        const fresh = e.scores.filter((s) => s.id > last && Date.now() - Date.parse(s.createdAt) < FX_FRESH_MS).sort((a, b) => a.id - b.id);
        scores.push(...fresh.slice(-FX_MAX_QUEUE).map((score) => ({ kind: 'score' as const, id: `s${score.id}`, score })));
      }
      if (prevBoard && e.board) {
        advances.push(...findAdvances(prevBoard, e.board).slice(-FX_MAX_QUEUE).map((advance) => ({ kind: 'advance' as const, id: `a${advance.id}`, advance })));
      }
    }
    const fresh = [...scores, ...advances];
    if (fresh.length === 0) return;
    setQueue((q) => [...q.filter((f) => !fresh.some((n) => n.id === f.id)), ...fresh].slice(-(FX_MAX_QUEUE * 2)));
  }, [events, shownId]);
  const next = useCallback(() => setQueue((q) => q.slice(1)), []);
  return [queue[0] ?? null, next] as const;
}

/** 名人堂每一筆停留的時間 */
const HALL_OF_FAME_MS = 12_000;
/** 只有一場賽事時，每隔這麼久插一筆名人堂 */
const SINGLE_EVENT_MS = 120_000;

type Slide = { kind: 'event'; event: DisplayEvent } | { kind: 'hof'; entry: DisplayHallOfFame } | { kind: 'idle' };

/**
 * 輪播內容：
 * - 好幾場賽事時，每輪完一次所有賽事後插一筆近期名人堂（依序換下一筆）
 * - 只有一場賽事時，賽事停 2 分鐘後插一筆名人堂（依序換下一筆）
 * - 沒有賽事時，待機畫面與每一筆近期名人堂輪流
 * 有任何賽事正在比賽中時不插名人堂，比賽畫面不被打斷；報到中與結束後照常輪播。
 * 排名動畫或得分特效播放中也不切換，所以不會在動畫途中插入。
 */
function slidesOf(events: DisplayEvent[], hof: DisplayHallOfFame[], cycle: number): Slide[] {
  if (events.length === 0) return [{ kind: 'idle' }, ...hof.map((entry) => ({ kind: 'hof' as const, entry }))];
  const list: Slide[] = events.map((event) => ({ kind: 'event', event }));
  const racing = events.some((e) => e.phase === 'running');
  if (hof.length > 0 && !racing) list.push({ kind: 'hof', entry: hof[cycle % hof.length]! });
  return list;
}

/** 每一頁停留多久：名人堂 12 秒；只有一場賽事時賽事停 2 分鐘，否則 20 秒 */
function slideMs(slide: Slide | undefined, events: DisplayEvent[]): number {
  if (slide?.kind === 'hof') return HALL_OF_FAME_MS;
  return events.length === 1 ? SINGLE_EVENT_MS : ROTATE_MS;
}

/** 輪播的步數（一直往上加）；每一頁停留的時間由 msAt 決定，排名動畫或得分特效播放中不切換 */
function useRotation(count: number, busy: boolean, msAt: (index: number) => number) {
  const [step, setStep] = useState(0);
  const ms = count === 0 ? ROTATE_MS : msAt(step % count);
  useEffect(() => {
    if (count <= 1 || busy) return;
    const id = window.setTimeout(() => setStep((s) => s + 1), ms);
    return () => window.clearTimeout(id);
  }, [count, busy, step, ms]);
  return step;
}

export default function DisplayApp() {
  const { token = '' } = useParams();
  const feed = useDisplayFeed(token);
  const scale = useStageScale();
  const now = useClock();
  const idle = useIdle();
  const [fullscreen, enterFullscreen] = useFullscreen();
  const [busy, setBusy] = useState(false);
  useNoIndex();
  const events = feed.data?.events ?? [];
  const hof = feed.data?.hallOfFame ?? [];
  const [shownId, setShownId] = useState<number | null>(null);
  const [fx, nextFx] = useFxQueue(events, shownId);
  // 輪播頁數只看賽事數與名人堂筆數，不受「這一輪插哪一筆名人堂」影響
  const slideCount = slidesOf(events, hof, 0).length;
  const step = useRotation(slideCount, busy || fx !== null, (i) => slideMs(slidesOf(events, hof, 0)[i], events));
  const slide = slidesOf(events, hof, Math.floor(step / Math.max(1, slideCount)))[step % Math.max(1, slideCount)] ?? { kind: 'idle' };
  const event = slide.kind === 'event' ? slide.event : null;
  const index = event ? events.indexOf(event) : 0;
  useEffect(() => setShownId(event?.event.id ?? null), [event?.event.id]);

  let body;
  if (feed.expired) {
    body = (
      <Notice eyebrow="FUNPLANET · 店內投屏" word="Link" punch="Expired.">
        <p className={styles.idleName}>此投屏網址已失效，或店內投屏尚未開放</p>
        <p className={styles.idleLabel}>請到後台「店內投屏」重新產生網址；尚未開放時只有登入站長帳號的瀏覽器能預覽。</p>
      </Notice>
    );
  } else if (!feed.data) {
    body = (
      <Notice eyebrow="FUNPLANET · 店內投屏" word="Now" punch="Loading.">
        <p className={styles.idleLabel}>{feed.offline ? '連不上伺服器，重新連線中…' : '正在載入賽事'}</p>
      </Notice>
    );
  } else if (slide.kind === 'hof') {
    body = (
      <Scene key={`hof:${slide.entry.id}`}>
        <HallOfFameSlide entry={slide.entry} />
      </Scene>
    );
  } else if (!event) {
    body = (
      <Scene key="idle">
        <IdleView snapshot={feed.data} />
      </Scene>
    );
  } else {
    body = (
      <Scene key={`${event.event.id}:${event.phase}`}>
        <EventView event={event} onBusy={setBusy} />
      </Scene>
    );
  }

  return (
    // data-cosmos 讓整個投屏換上前台的星空配色；passTheme 帶入選手證的強調色、切角與光束背景
    <div className={`${styles.screen} ${passTheme}`} data-cosmos="" data-m1="" data-idle={idle ? '' : undefined}>
      <div className={styles.stage} style={{ width: STAGE_W, height: STAGE_H, transform: `translate(-50%, -50%) scale(${scale})` }}>
        {feed.data && !feed.expired ? <Header snapshot={feed.data} event={event} title={slide.kind === 'hof' ? '名人堂' : undefined} index={index} count={event ? events.length : 0} now={now} /> : null}
        <main className={styles.body}>{body}</main>
        {fx && (
          <div className={styles.fxLayer}>
            {fx.kind === 'score' ? (
              <FinishMotion key={fx.id} score={fx.score} eventName={event?.event.name ?? ''} onDone={nextFx} />
            ) : (
              <AdvanceMotion key={fx.id} advance={fx.advance} eventName={event?.event.name ?? ''} onDone={nextFx} />
            )}
          </div>
        )}
        {feed.offline && feed.data && <p className={styles.offline}>連線中斷，重新連線中…</p>}
        {feed.data?.preview && !feed.expired && <p className={styles.preview}>站長預覽：店內投屏尚未開放，電視上看不到這個畫面</p>}
      </div>
      {!fullscreen && !idle && (
        <button type="button" className={`btn ${styles.fullscreen}`} onClick={enterFullscreen}>
          進入全螢幕
        </button>
      )}
    </div>
  );
}
