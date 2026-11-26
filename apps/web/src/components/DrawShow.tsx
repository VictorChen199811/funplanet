import { DRAW_ANIMATION_WINDOW_MS, type EventDraw, type EventDraws, type EventState } from '@funplanet/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatTime } from '../lib/format';
import { useResource } from '../lib/hooks';
import styles from './DrawShow.module.css';

const POLL_MS = 3000;
const SEEN_KEY = 'funplanet.drawsSeen';
const DRAW_STATES: EventState[] = ['registration', 'check_in', 'running', 'finished'];

function readSeen(): Set<number> {
  try {
    const raw = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]');
    return new Set(Array.isArray(raw) ? raw.filter((x): x is number => typeof x === 'number') : []);
  } catch {
    return new Set();
  }
}

function markSeen(id: number) {
  try {
    // 只留最近的幾十筆，避免越存越多
    const ids = [...readSeen(), id].slice(-50);
    localStorage.setItem(SEEN_KEY, JSON.stringify(ids));
  } catch {
    // 無法儲存就算了，最多是重新整理時再播一次
  }
}

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** 第一位跑久一點，之後每位短一些，抽很多位時才不會等太久 */
const FIRST_RUN_MS = 4800;
const NEXT_RUN_MS = 3400;
/** 每位停下後停留多久再抽下一位 */
const PAUSE_MS = 1400;
/** 揭曉名單後幾秒自動回到賽事頁面 */
const CLOSE_AFTER_S = 3;

/** 名單排成接近正方形：欄數取平方根 */
const columnsFor = (n: number) => Math.max(2, Math.ceil(Math.sqrt(n)));

/** 欄數越多字越小，名字才放得下 */
const cellFontFor = (cols: number) => (cols <= 3 ? '1.25rem' : cols <= 5 ? '1.0625rem' : cols <= 7 ? '0.9375rem' : '0.8125rem');

const mod = (x: number, m: number) => ((x % m) + m) % m;
const easeOut = (t: number) => 1 - (1 - t) ** 3;

/** 得獎者對應到名單上的哪一格：同名的人依序對應，不重複 */
function winnerCells(draw: EventDraw): number[] {
  const used = new Set<number>();
  return draw.winners.map((w) => {
    const i = draw.pool.findIndex((name, j) => name === w.name && !used.has(j));
    const idx = i === -1 ? 0 : i;
    used.add(idx);
    return idx;
  });
}

/** 全螢幕抽獎動畫：亮光在 n×n 名單上跑 1～3 輪後停在得獎者，依序抽出每一位，最後揭曉名單 */
function DrawOverlay({ draw, onClose }: { draw: EventDraw; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const targets = useMemo(() => winnerCells(draw), [draw]);
  const animate = !reducedMotion() && draw.pool.length >= 2;
  /** 已抽出幾位 */
  const [revealed, setRevealed] = useState(animate ? 0 : draw.winners.length);
  const [running, setRunning] = useState(false);
  /** 亮光目前停在哪一格 */
  const [lit, setLit] = useState<number | null>(null);
  /** 全部抽完並停留一下後，才換成得獎名單 */
  const [done, setDone] = useState(!animate);
  const allDrawn = revealed >= draw.winners.length;
  const n = draw.pool.length;
  const cols = columnsFor(n);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  // 抽下一位：亮光只在還沒中獎的格子間跑，先跑 1～3 整輪，再停到得獎者那格，越跑越慢
  useEffect(() => {
    if (done) return;
    if (allDrawn) {
      const handle = window.setTimeout(() => setDone(true), PAUSE_MS);
      return () => window.clearTimeout(handle);
    }
    let frame = 0;
    const handle = window.setTimeout(
      () => {
        const wonSoFar = new Set(targets.slice(0, revealed));
        const active = draw.pool.map((_, i) => i).filter((i) => !wonSoFar.has(i));
        const m = active.length;
        const target = targets[revealed]!;
        // 從目前亮著的位置接著跑（那格可能剛中獎、已不在 active 裡）
        const from = lit === null ? -1 : active.findIndex((i) => i > lit) - 1;
        const start = lit === null ? -1 : from === -2 ? m - 1 : from;
        const laps = 1 + Math.floor(Math.random() * 3);
        const steps = laps * m + mod(active.indexOf(target) - start, m || 1);
        const duration = revealed === 0 ? FIRST_RUN_MS : NEXT_RUN_MS;
        const began = performance.now();
        setRunning(true);
        const tick = (now: number) => {
          const t = Math.min(1, (now - began) / duration);
          const pos = Math.max(1, Math.round(steps * easeOut(t)));
          setLit(active[mod(start + pos, m)]!);
          if (t < 1) {
            frame = requestAnimationFrame(tick);
          } else {
            setLit(target);
            setRunning(false);
            setRevealed((r) => r + 1);
          }
        };
        frame = requestAnimationFrame(tick);
      },
      revealed === 0 ? 500 : PAUSE_MS,
    );
    return () => {
      window.clearTimeout(handle);
      cancelAnimationFrame(frame);
    };
    // 只在抽下一位時重新開始；lit、running 在跑動中會變，不能放進依賴，否則會把正在跑的動畫取消
  }, [done, allDrawn, revealed, targets, draw.pool]);

  // 已中獎的格子低亮度；剛停下的那格先保持亮著
  const won = useMemo(() => new Set(targets.slice(0, running ? revealed : Math.max(0, revealed - 1))), [targets, revealed, running]);
  const current = draw.winners[revealed - 1];

  // 揭曉名單後倒數，時間到自動關閉回到賽事頁面
  const [countdown, setCountdown] = useState(CLOSE_AFTER_S);
  useEffect(() => {
    if (!done) return;
    if (countdown <= 0) {
      ref.current?.close();
      return;
    }
    const handle = window.setTimeout(() => setCountdown((c) => c - 1), 1000);
    return () => window.clearTimeout(handle);
  }, [done, countdown]);

  const landed = !running && current !== undefined;

  return (
    <dialog ref={ref} className={styles.overlay} aria-labelledby="draw-show-title" onClose={onClose}>
      <div className={styles.stage}>
        <p id="draw-show-title" className={styles.kicker}>
          {done ? '恭喜中獎' : '抽獎中'}
        </p>
        <p className={styles.meta}>
          {n} 位參賽者中抽出 {draw.winners.length} 位
          {!done && draw.winners.length > 1 && `．第 ${running || revealed === 0 ? revealed + 1 : revealed} 位`}
        </p>
        {done ? (
          <ul className={styles.winners} aria-live="assertive">
            {draw.winners.map((w, i) => (
              <li key={`${w.name}-${i}`} className={styles.winner} style={{ animationDelay: `${i * 180}ms` }}>
                <span className={styles.winnerName}>{w.name}</span>
                {w.teamName && <span className={styles.winnerTeam}>{w.teamName}</span>}
              </li>
            ))}
          </ul>
        ) : (
          <>
            <ol
              className={styles.board}
              style={{ ['--cols' as string]: cols, ['--cell-fs' as string]: cellFontFor(cols) }}
              aria-hidden="true"
            >
              {draw.pool.map((name, i) => (
                <li
                  key={i}
                  className={[
                    styles.cell,
                    won.has(i) ? styles.cellWon : '',
                    lit === i ? (landed ? styles.cellHit : styles.cellLit) : '',
                  ].join(' ')}
                >
                  {name}
                </li>
              ))}
            </ol>
            <p className={`${styles.pointing} ${landed ? styles.pointingWon : ''}`} aria-hidden="true">
              {landed ? current.name : lit !== null ? draw.pool[lit] : ' '}
            </p>
            {revealed > 0 && (
              <ol className={styles.revealed} aria-live="polite">
                {draw.winners.slice(0, revealed).map((w, i) => (
                  <li key={`${w.name}-${i}`}>{w.name}</li>
                ))}
              </ol>
            )}
          </>
        )}
        {done && (
          <span className={styles.burst} aria-hidden="true">
            {Array.from({ length: 12 }, (_, i) => (
              <span key={i} style={{ ['--i' as string]: i }} />
            ))}
          </span>
        )}
        {done && (
          <p className={styles.countdown} aria-live="polite">
            <span className="num">{countdown}</span> 秒後回到賽事頁面
          </p>
        )}
      </div>
    </dialog>
  );
}

/**
 * 賽事頁的抽獎：輪詢抽獎結果，後台一按抽獎，正在看這頁的人就會跳出抽獎動畫；
 * 抽獎後一分鐘內才打開頁面的人也會補播一次。下方列出這場所有抽獎結果。
 */
export function DrawShow({ eventId, state }: { eventId: number; state: EventState }) {
  const enabled = DRAW_STATES.includes(state);
  const res = useResource<EventDraws>(enabled ? `/dojo/events/${eventId}/draws` : null, { pollMs: enabled ? POLL_MS : undefined });
  const [playing, setPlaying] = useState<EventDraw | null>(null);
  const baseline = useRef<number | null>(null);

  useEffect(() => {
    const data = res.data;
    if (!data) return;
    const latest = data.draws[0];
    const first = baseline.current === null;
    const maxId = latest?.id ?? 0;
    if (first) {
      baseline.current = maxId;
      // 剛抽完一分鐘內打開頁面：還沒看過就補播
      if (latest && Date.parse(data.now) - Date.parse(latest.createdAt) < DRAW_ANIMATION_WINDOW_MS && !readSeen().has(latest.id)) {
        markSeen(latest.id);
        setPlaying(latest);
      }
      return;
    }
    if (latest && latest.id > baseline.current!) {
      markSeen(latest.id);
      setPlaying(latest);
    }
    baseline.current = Math.max(baseline.current!, maxId);
  }, [res.data]);

  const draws = res.data?.draws ?? [];
  return (
    <>
      {playing && <DrawOverlay key={playing.id} draw={playing} onClose={() => setPlaying(null)} />}
      {draws.length > 0 && (
        <section className="section" aria-labelledby="draw-results">
          <h2 id="draw-results" className="section-title">
            抽獎結果
          </h2>
          <ol className={styles.results} reversed>
            {draws.map((d, i) => (
              <li key={d.id}>
                <span className={styles.resultMeta}>
                  第 {draws.length - i} 次　<span className="num">{formatTime(d.createdAt)}</span>
                  <button type="button" className="btn-link" onClick={() => setPlaying(d)}>
                    重播
                  </button>
                </span>
                <span className={styles.resultNames}>
                  {d.winners.map((w, j) => (
                    <span key={j}>
                      <strong>{w.name}</strong>
                      {w.teamName && <span className="muted">　{w.teamName}</span>}
                    </span>
                  ))}
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </>
  );
}
