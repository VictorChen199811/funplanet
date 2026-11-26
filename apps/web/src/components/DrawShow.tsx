import { DRAW_ANIMATION_WINDOW_MS, type EventDraw, type EventDraws, type EventState } from '@funplanet/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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

/** 第一位轉久一點，之後每位轉短一些，抽很多位時才不會等太久 */
const FIRST_SPIN_MS = 5200;
const NEXT_SPIN_MS = 3400;
/** 每位停下後停留多久再轉下一位 */
const PAUSE_MS = 1400;
/** 超過這麼多格就不在轉盤上寫名字，只看指針下方的名字 */
const MAX_LABELS = 48;

const SIZE = 400;
const C = SIZE / 2;
const R = 188;

/** 轉盤格子的配色：金、深藍交錯 */
const SLICE_FILLS = ['#c29a2e', '#1f2a47', '#8c6a16', '#2b3760'];
const SLICE_TEXT = ['#12182a', '#ffffff', '#ffffff', '#ffffff'];

const point = (deg: number, r: number) => {
  const rad = (deg * Math.PI) / 180;
  return `${(C + r * Math.sin(rad)).toFixed(2)} ${(C - r * Math.cos(rad)).toFixed(2)}`;
};

const short = (name: string) => ([...name].length > 6 ? `${[...name].slice(0, 5).join('')}…` : name);

/** 得獎者對應到轉盤上的哪一格：同名的人依序對應，不重複 */
function winnerSlices(draw: EventDraw): number[] {
  const used = new Set<number>();
  return draw.winners.map((w) => {
    const i = draw.pool.findIndex((name, j) => name === w.name && !used.has(j));
    const idx = i === -1 ? 0 : i;
    used.add(idx);
    return idx;
  });
}

/** 轉盤：依序為每位得獎者轉一次，指針停在得獎者那一格 */
function Wheel({
  pool,
  rotation,
  duration,
  won,
  onStop,
  onTick,
}: {
  pool: string[];
  rotation: number;
  duration: number;
  won: Set<number>;
  onStop: () => void;
  onTick: (index: number) => void;
}) {
  const ref = useRef<SVGGElement>(null);
  const n = pool.length;
  const step = 360 / n;
  const labels = n <= MAX_LABELS;
  const fontSize = Math.min(R * 0.1, ((2 * Math.PI * R * 0.7) / n) * 0.55);

  // 轉動中隨時讀出指針指到哪一格，顯示在轉盤下方
  useEffect(() => {
    let frame = 0;
    const read = () => {
      const el = ref.current;
      if (el) {
        const m = new DOMMatrixReadOnly(getComputedStyle(el).transform);
        const deg = (Math.atan2(m.b, m.a) * 180) / Math.PI;
        const atPointer = (((-deg % 360) + 360) % 360) / step;
        onTick(Math.floor(atPointer) % n);
      }
      frame = requestAnimationFrame(read);
    };
    frame = requestAnimationFrame(read);
    return () => cancelAnimationFrame(frame);
  }, [n, step, onTick]);

  return (
    <div className={styles.wheelWrap}>
      <svg className={styles.wheel} viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
        <circle cx={C} cy={C} r={R + 8} fill="#12182a" stroke="#c29a2e" strokeWidth="4" />
        <g
          ref={ref}
          className={styles.wheelSpin}
          style={{ transform: `rotate(${rotation}deg)`, transitionDuration: `${duration}ms` }}
          onTransitionEnd={(ev) => {
            if (ev.target === ev.currentTarget) onStop();
          }}
        >
          {pool.map((name, i) => {
            const a0 = i * step;
            const a1 = (i + 1) * step;
            // 首尾相鄰的兩格不要同色
            const color = n % SLICE_FILLS.length === 1 && i === n - 1 ? 1 : i % SLICE_FILLS.length;
            return (
              <g key={i} opacity={won.has(i) ? 0.35 : 1}>
                <path
                  d={`M ${C} ${C} L ${point(a0, R)} A ${R} ${R} 0 ${step > 180 ? 1 : 0} 1 ${point(a1, R)} Z`}
                  fill={SLICE_FILLS[color]}
                  stroke="#12182a"
                  strokeWidth={n > 60 ? 0.5 : 1.5}
                />
                {labels && (
                  <text
                    transform={`rotate(${a0 + step / 2 - 90} ${C} ${C})`}
                    x={C + R - 14}
                    y={C}
                    textAnchor="end"
                    dominantBaseline="central"
                    fontSize={fontSize}
                    fontWeight={700}
                    fill={SLICE_TEXT[color]}
                  >
                    {short(name)}
                  </text>
                )}
              </g>
            );
          })}
        </g>
        <circle cx={C} cy={C} r={30} fill="#12182a" stroke="#c29a2e" strokeWidth="4" />
        <path d={`M ${C} ${C - 16} L ${C + 5} ${C - 5} L ${C + 16} ${C} L ${C + 5} ${C + 5} L ${C} ${C + 16} L ${C - 5} ${C + 5} L ${C - 16} ${C} L ${C - 5} ${C - 5} Z`} fill="#c29a2e" />
      </svg>
      <span className={styles.pointer} aria-hidden="true" />
    </div>
  );
}

/** 全螢幕抽獎動畫：轉盤依序轉出每位得獎者，全部轉完後揭曉名單 */
function DrawOverlay({ draw, onClose }: { draw: EventDraw; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const targets = useMemo(() => winnerSlices(draw), [draw]);
  const animate = !reducedMotion() && draw.pool.length >= 2;
  /** 已轉出幾位 */
  const [revealed, setRevealed] = useState(animate ? 0 : draw.winners.length);
  const [spinning, setSpinning] = useState(false);
  const [rotation, setRotation] = useState(0);
  const [duration, setDuration] = useState(0);
  const [pointing, setPointing] = useState<number | null>(null);
  /** 全部轉完並停留一下後，才換成得獎名單 */
  const [done, setDone] = useState(!animate);
  const allSpun = revealed >= draw.winners.length;

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  // 開始轉下一位：至少多轉幾圈，停在目標格子裡的隨機位置（不貼著格線）
  useEffect(() => {
    if (done || spinning) return;
    if (allSpun) {
      const handle = window.setTimeout(() => setDone(true), PAUSE_MS);
      return () => window.clearTimeout(handle);
    }
    const delay = revealed === 0 ? 400 : PAUSE_MS;
    const handle = window.setTimeout(() => {
      const step = 360 / draw.pool.length;
      const jitter = step * (0.2 + Math.random() * 0.6);
      const target = targets[revealed]! * step + jitter;
      setRotation((current) => {
        const turns = Math.ceil(current / 360) + (revealed === 0 ? 6 : 4);
        return turns * 360 - target;
      });
      setDuration(revealed === 0 ? FIRST_SPIN_MS : NEXT_SPIN_MS);
      setSpinning(true);
    }, delay);
    return () => window.clearTimeout(handle);
  }, [done, allSpun, spinning, revealed, targets, draw.pool.length]);

  const stop = useCallback(() => {
    setSpinning(false);
    setRevealed((r) => r + 1);
  }, []);

  // 已中獎的格子變暗；剛停下的那格先保持亮著
  const won = useMemo(() => new Set(targets.slice(0, spinning ? revealed : Math.max(0, revealed - 1))), [targets, revealed, spinning]);
  const current = draw.winners[revealed - 1];
  const onTick = useCallback((i: number) => setPointing(i), []);

  return (
    <dialog ref={ref} className={styles.overlay} aria-labelledby="draw-show-title" onClose={onClose}>
      <div className={styles.stage}>
        <p id="draw-show-title" className={styles.kicker}>
          {done ? '恭喜中獎' : '抽獎中'}
        </p>
        <p className={styles.meta}>
          {draw.pool.length} 位參賽者中抽出 {draw.winners.length} 位
          {!done && draw.winners.length > 1 && `．第 ${spinning || revealed === 0 ? revealed + 1 : revealed} 位`}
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
            <Wheel pool={draw.pool} rotation={rotation} duration={duration} won={won} onStop={stop} onTick={onTick} />
            <p className={`${styles.pointing} ${!spinning && current ? styles.pointingWon : ''}`} aria-hidden="true">
              {!spinning && current ? current.name : pointing !== null ? draw.pool[pointing] : ' '}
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
        {!done && (
          <button type="button" className={`btn btn-outline ${styles.skip}`} onClick={() => setDone(true)}>
            略過
          </button>
        )}
        {done && (
          <button type="button" className={`btn ${styles.close}`} onClick={() => ref.current?.close()}>
            關閉
          </button>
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
