import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { useAnnouncer } from './useAnnouncer';
import { CLIPS, type ClipId, clipSeconds, playClip, type BxHandle } from './motionPlayback';
import styles from './MotionPreview.module.css';

/**
 * 轉播字卡動畫預覽：播放 repo 根目錄 motion/ 的 HyperFrames 動畫（同源 /motion/）。
 * 動畫在 iframe 裡跑，這裡只負責選片、帶入範例資料、縮放與播放控制。
 */

const STAGE_W = 1920;
const STAGE_H = 1080;

function useFitWidth() {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.4);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setScale(el.clientWidth / STAGE_W);
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [box, scale] as const;
}

export default function MotionPreview() {
  const [box, scale] = useFitWidth();
  const [clip, setClip] = useState<ClipId | null>(null);
  const [alpha, setAlpha] = useState(false);
  const [winner, setWinner] = useState('範例選手');
  const [opponent, setOpponent] = useState('對手選手');
  const [run, setRun] = useState(0);
  const [state, setState] = useState<'idle' | 'loading' | 'playing' | 'done'>('idle');
  const frame = useRef<HTMLIFrameElement>(null);

  const { announce, enable, mute, muted } = useAnnouncer();
  const voice = useEffectEvent(announce);
  const current = clip && CLIPS[clip];
  const seconds = clip ? clipSeconds(clip) : 0;
  const src = current
    ? `/motion/${current.file}?${new URLSearchParams({
        vars: JSON.stringify({ ...('vars' in current ? current.vars : {}), winnerName: winner, opponentName: opponent }),
        ...(alpha ? { alpha: '1' } : {}),
        run: String(run),
      })}`
    : null;

  // iframe 載入後等 composition 建好（字型與版面完成才會出現 __bx），再從頭播放
  useEffect(() => {
    const el = frame.current;
    if (!el || !src || !clip) return;
    let stopVoice: (() => void) | undefined;
    let cancelled = false;
    let timer = 0;
    setState('loading');
    const start = () => {
      const bx = (el.contentWindow as (Window & { __bx?: BxHandle }) | null)?.__bx;
      if (cancelled) return;
      if (!bx) {
        timer = window.setTimeout(start, 50);
        return;
      }
      playClip(bx, seconds, () => {
        stopVoice?.();
        if (!cancelled) setState('done');
      });
      stopVoice = voice(clip);
      setState('playing');
    };
    el.addEventListener('load', start, { once: true });
    return () => {
      cancelled = true;
      stopVoice?.();
      window.clearTimeout(timer);
      el.removeEventListener('load', start);
    };
  }, [src, seconds, clip]);

  const play = (id: ClipId) => {
    if (!muted) enable();
    setClip(id);
    setRun((n) => n + 1);
  };

  return (
    <div className="stack">
      <div className="cluster" role="group" aria-label="選擇要預覽的字卡動畫">
        {(Object.keys(CLIPS) as ClipId[]).map((id) => (
          <button key={id} type="button" className="btn btn-outline" onClick={() => play(id)}>
            播放{CLIPS[id].label}
          </button>
        ))}
      </div>
      <div className="form-grid">
        <label className="field">
          <span className="field-label">勝方名稱</span>
          <input className="input" value={winner} maxLength={18} onChange={(e) => setWinner(e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">敗方名稱</span>
          <input className="input" value={opponent} maxLength={18} onChange={(e) => setOpponent(e.target.value)} />
        </label>
        <label className="check">
          <input type="checkbox" checked={alpha} onChange={(e) => setAlpha(e.target.checked)} />
          透明背景（疊在直播畫面上的樣子）
        </label>
        <label className="check">
          <input type="checkbox" checked={!muted} onChange={muted ? enable : mute} />
          英文播報
        </label>
      </div>
      <div ref={box} className={`${styles.frame} ${alpha ? styles.checker : ''}`} style={{ height: STAGE_H * scale }}>
        {src ? (
          <iframe
            key={src}
            ref={frame}
            src={src}
            title={`${current?.label ?? ''}字卡動畫預覽`}
            className={styles.stage}
            style={{ width: STAGE_W, height: STAGE_H, transform: `scale(${scale})` }}
          />
        ) : (
          <p className={styles.hint}>按上面的按鈕播放動畫</p>
        )}
      </div>
      {current && (
        <div className="cluster">
          <p className="muted" aria-live="polite">
            {state === 'loading' ? '載入中…' : state === 'playing' ? `播放中（${seconds} 秒）` : state === 'done' ? '播放完畢' : ''}
          </p>
          {state === 'done' && (
            <button type="button" className="btn btn-outline btn-small" onClick={() => play(clip)}>
              再播一次
            </button>
          )}
        </div>
      )}
    </div>
  );
}
