import { DRAW_ANIMATION_WINDOW_MS, type EventDraw, type EventDraws, type EventState } from '@funplanet/shared';
import { useEffect, useRef, useState } from 'react';
import { formatTime } from '../lib/format';
import { useResource } from '../lib/hooks';
import styles from './DrawShow.module.css';

const POLL_MS = 3000;
const ROLL_MS = 3200;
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

/** 全螢幕抽獎動畫：名字由快到慢輪播，停下後揭曉得獎者 */
function DrawOverlay({ draw, onClose }: { draw: EventDraw; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [rolling, setRolling] = useState<string | null>(() => (reducedMotion() || draw.pool.length < 2 ? null : draw.pool[0]!));

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  useEffect(() => {
    if (reducedMotion() || draw.pool.length < 2) {
      setRolling(null);
      return;
    }
    let elapsed = 0;
    let delay = 50;
    let handle = 0;
    const tick = () => {
      if (elapsed >= ROLL_MS) {
        setRolling(null);
        return;
      }
      setRolling(draw.pool[Math.floor(Math.random() * draw.pool.length)]!);
      elapsed += delay;
      // 越轉越慢，像轉盤停下來
      delay = Math.min(delay * 1.12, 420);
      handle = window.setTimeout(tick, delay);
    };
    setRolling(draw.pool[0]!);
    handle = window.setTimeout(tick, delay);
    return () => window.clearTimeout(handle);
  }, [draw]);

  return (
    <dialog ref={ref} className={styles.overlay} aria-labelledby="draw-show-title" onClose={onClose}>
      <div className={styles.stage}>
        <p id="draw-show-title" className={styles.kicker}>
          {rolling !== null ? '抽獎中' : '恭喜中獎'}
        </p>
        <p className={styles.meta}>
          {draw.pool.length} 位參賽者中抽出 {draw.winners.length} 位
        </p>
        {rolling !== null ? (
          <p className={styles.rolling} aria-hidden="true">
            {rolling}
          </p>
        ) : (
          <ul className={styles.winners} aria-live="assertive">
            {draw.winners.map((w, i) => (
              <li key={`${w.name}-${i}`} className={styles.winner} style={{ animationDelay: `${i * 180}ms` }}>
                <span className={styles.winnerName}>{w.name}</span>
                {w.teamName && <span className={styles.winnerTeam}>{w.teamName}</span>}
              </li>
            ))}
          </ul>
        )}
        {rolling === null && (
          <span className={styles.burst} aria-hidden="true">
            {Array.from({ length: 12 }, (_, i) => (
              <span key={i} style={{ ['--i' as string]: i }} />
            ))}
          </span>
        )}
        <button type="button" className={`btn ${styles.close}`} onClick={() => ref.current?.close()}>
          {rolling !== null ? '略過' : '關閉'}
        </button>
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
