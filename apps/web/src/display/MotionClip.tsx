import type { DisplayRankChange, DisplayScore, FinishType } from '@funplanet/shared';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { DisplayAdvance } from './advance';
import { prefersReducedMotion } from './motion';
import styles from './MotionClip.module.css';

/**
 * 在投屏上播放 repo 根目錄 motion/ 的轉播字卡動畫（同源 /motion/，HyperFrames composition）。
 * 動畫在 iframe 裡跑；這裡負責帶入資料、等比縮放、播完通知。
 * 載入失敗或卡住時不擋住投屏：超過時限就當作播完。
 */

const STAGE_W = 1920;
const STAGE_H = 1080;
/** 減少動態時只播最後這一段，留下定格的結果 */
const REDUCED_TAIL = 0.9;
/** 動畫長度之外，最多再等這麼久（載入字型與版面）就放棄 */
const LOAD_GRACE_MS = 8000;

const FINISH_FILE: Record<FinishType, { file: string; seconds: number }> = {
  xtreme: { file: 'index.html', seconds: 3 },
  spin: { file: 'spin-finish.html', seconds: 2.5 },
  over: { file: 'over-finish.html', seconds: 2 },
  burst: { file: 'burst-finish.html', seconds: 2.5 },
};

interface BxHandle {
  duration: number;
  render: (t: number) => void;
  tl: { play: (from?: number) => void; pause: () => void; seek: (t: number) => void; eventCallback: (type: 'onComplete', cb: () => void) => void };
}

/** 依外框大小把 1920×1080 等比縮放並置中 */
function useContain() {
  const box = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ scale: 0.5, x: 0, y: 0 });
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const update = () => {
      const scale = Math.min(el.clientWidth / STAGE_W, el.clientHeight / STAGE_H);
      setFit({ scale, x: (el.clientWidth - STAGE_W * scale) / 2, y: (el.clientHeight - STAGE_H * scale) / 2 });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [box, fit] as const;
}

function MotionFrame({ file, seconds, vars, onDone }: { file: string; seconds: number; vars: Record<string, unknown>; onDone: () => void }) {
  const [box, fit] = useContain();
  const frame = useRef<HTMLIFrameElement>(null);
  const done = useRef(onDone);
  done.current = onDone;
  // 透明背景：疊在投屏畫面上，賽程與星空底仍看得到
  const src = `/motion/${file}?${new URLSearchParams({ vars: JSON.stringify(vars), alpha: '1' })}`;

  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    let finished = false;
    let poll = 0;
    const finish = () => {
      if (finished) return;
      finished = true;
      done.current();
    };
    const giveUp = window.setTimeout(finish, seconds * 1000 + LOAD_GRACE_MS);
    const start = () => {
      const bx = (el.contentWindow as (Window & { __bx?: BxHandle }) | null)?.__bx;
      if (finished) return;
      if (!bx) {
        poll = window.setTimeout(start, 50);
        return;
      }
      bx.tl.eventCallback('onComplete', finish);
      bx.tl.play(prefersReducedMotion() ? Math.max(0, bx.duration - REDUCED_TAIL) : 0);
    };
    el.addEventListener('load', start, { once: true });
    el.addEventListener('error', finish, { once: true });
    return () => {
      finished = true;
      window.clearTimeout(giveUp);
      window.clearTimeout(poll);
      el.removeEventListener('load', start);
    };
  }, [src, seconds]);

  return (
    <div ref={box} className={styles.box}>
      <iframe
        ref={frame}
        src={src}
        title="轉播字卡動畫"
        aria-hidden="true"
        tabIndex={-1}
        className={styles.frame}
        style={{ width: STAGE_W, height: STAGE_H, transform: `translate(${fit.x}px, ${fit.y}px) scale(${fit.scale})` }}
      />
    </div>
  );
}

/** 有人得分時的終結字卡：得分選手、對手與當下比分 */
export function FinishMotion({ score, eventName, onDone }: { score: DisplayScore; eventName: string; onDone: () => void }) {
  const clip = FINISH_FILE[score.finish];
  const vars = {
    winnerName: score.name,
    opponentName: score.opponentName ?? '—',
    scoreBefore: score.scoreBefore,
    scoreAfter: score.scoreAfter,
    opponentScore: score.opponentScore,
    points: score.points,
    matchLabel: eventName,
    eventName: 'FUNPLANET',
  };
  return <MotionFrame file={clip.file} seconds={clip.seconds} vars={vars} onDone={onDone} />;
}

/** 賽事結束時本季排行榜前 10 名的變化（只列賽後仍在榜上的人） */
export function RankMotion({ changes, title, eventName, onDone }: { changes: DisplayRankChange[]; title: string; eventName: string; onDone: () => void }) {
  const leaderboard = changes
    .filter((c) => c.after !== null)
    .map((c) => ({ name: c.name, prevRank: c.before, rank: c.after, prevPoints: c.beforePoints, points: c.afterPoints }));
  const vars = { title: 'RANKING UPDATE', roundLabel: title, eventName, leaderboard: JSON.stringify(leaderboard) };
  return <MotionFrame file="ranking-update.html" seconds={7} vars={vars} onDone={onDone} />;
}

/** 一場淘汰賽打完：勝方晉級下一輪；冠軍戰打完改成冠軍字卡 */
export function AdvanceMotion({ advance, eventName, onDone }: { advance: DisplayAdvance; eventName: string; onDone: () => void }) {
  const vars = {
    winnerName: advance.winnerName,
    opponentName: advance.opponentName,
    winnerScore: advance.winnerScore,
    opponentScore: advance.opponentScore,
    showScore: advance.showScore,
    matchLabel: advance.matchLabel,
    nextLabel: advance.nextLabel ?? '',
    champion: advance.champion,
    eventName: eventName || 'FUNPLANET',
  };
  return <MotionFrame file="advance.html" seconds={3.4} vars={vars} onDone={onDone} />;
}
