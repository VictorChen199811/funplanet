import type { CheckInResult, EventSummary } from '@funplanet/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ErrorNote } from '../components/marks';
import { errorMessage, post } from '../lib/api';
import { useResource } from '../lib/hooks';
import styles from './Scan.module.css';

interface Detector {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}
declare global {
  interface Window {
    BarcodeDetector?: new (options: { formats: string[] }) => Detector;
  }
}

type Outcome = { kind: 'ok'; result: CheckInResult } | { kind: 'error'; message: string };

const REPEAT_MS = 4000;

/** 相機掃描：優先用瀏覽器內建 BarcodeDetector，沒有時改用 html5-qrcode */
function useScanner(active: boolean, onCode: (code: string) => void) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const fallbackId = 'qr-fallback';
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'native' | 'fallback' | null>(null);
  const handler = useRef(onCode);
  handler.current = onCode;

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let cleanup = () => {};
    setError(null);

    (async () => {
      try {
        if (window.BarcodeDetector) {
          setMode('native');
          const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
          if (stopped) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          const video = videoRef.current!;
          video.srcObject = stream;
          await video.play();
          const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
          let timer = 0;
          const tick = async () => {
            if (stopped) return;
            try {
              const found = await detector.detect(video);
              if (found[0]) handler.current(found[0].rawValue);
            } catch {
              /* 單一畫格辨識失敗時繼續下一格 */
            }
            timer = window.setTimeout(tick, 200);
          };
          void tick();
          cleanup = () => {
            window.clearTimeout(timer);
            stream.getTracks().forEach((t) => t.stop());
          };
        } else {
          setMode('fallback');
          const { Html5Qrcode } = await import('html5-qrcode');
          if (stopped) return;
          const scanner = new Html5Qrcode(fallbackId, { verbose: false });
          await scanner.start(
            { facingMode: 'environment' },
            {
              fps: 8,
              aspectRatio: 1,
              qrbox: (w, h) => {
                const side = Math.floor(Math.min(w, h) * 0.7);
                return { width: side, height: side };
              },
            },
            (text) => handler.current(text),
            () => {},
          );
          cleanup = () => {
            void scanner.stop().catch(() => {});
          };
          if (stopped) cleanup();
        }
      } catch (err) {
        setError((err as Error).name === 'NotAllowedError' ? '沒有相機權限，請在瀏覽器設定允許使用相機，或改用下方手動輸入。' : `無法開啟相機：${errorMessage(err)}`);
      }
    })();

    return () => {
      stopped = true;
      cleanup();
    };
  }, [active]);

  return { videoRef, fallbackId, error, mode };
}

export function Scan() {
  const { id } = useParams();
  const event = useResource<EventSummary>(`/staff/events/${id}`);
  const [camera, setCamera] = useState(false);
  const [manual, setManual] = useState('');
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [history, setHistory] = useState<CheckInResult[]>([]);
  const last = useRef<{ code: string; at: number } | null>(null);

  const submit = useCallback(
    async (raw: string) => {
      const code = raw.trim();
      if (!code || busy) return;
      if (last.current && last.current.code === code && Date.now() - last.current.at < REPEAT_MS) return;
      last.current = { code, at: Date.now() };
      setBusy(true);
      try {
        const result = await post<CheckInResult>(`/staff/events/${id}/check-in`, { code });
        setOutcome({ kind: 'ok', result });
        setHistory((h) => [result, ...h.filter((x) => x.memberNo !== result.memberNo)].slice(0, 12));
        navigator.vibrate?.(60);
        void event.reload();
      } catch (err) {
        setOutcome({ kind: 'error', message: errorMessage(err) });
        navigator.vibrate?.([40, 60, 40]);
      } finally {
        setBusy(false);
      }
    },
    [busy, id, event],
  );

  const scanner = useScanner(camera, submit);
  const e = event.data;

  return (
    <div className="page">
      <p className="muted">
        <Link to={`/admin/events/${id}`}>回到賽事管理</Link>
      </p>
      <h1 className="page-title">掃碼報到</h1>
      {e && (
        <p>
          {e.name}　已報到 <strong className="num">{e.checkedIn}</strong>　正取 <span className="num">{e.confirmed}/{e.capacity}</span>
        </p>
      )}

      <div className={styles.result} aria-live="assertive">
        {outcome?.kind === 'ok' && (
          <div className={outcome.result.alreadyCheckedIn ? styles.repeat : styles.ok}>
            <span className={styles.resultName}>{outcome.result.name}</span>
            <span className="num">{outcome.result.memberNo}</span>
            <span>
              {outcome.result.alreadyCheckedIn
                ? '先前已報到'
                : outcome.result.checkedInCount > 1
                  ? `${outcome.result.checkedInCount} 筆報名一起報到完成，請收取 ${outcome.result.checkedInCount} 份報名費`
                  : outcome.result.status === 'waitlisted'
                    ? '候補報到完成，開賽時有空位會依序遞補'
                    : '報到完成，請收取報名費'}
            </span>
          </div>
        )}
        {outcome?.kind === 'error' && (
          <div className={styles.fail}>
            <span className={styles.resultName}>無法報到</span>
            <span>{outcome.message}</span>
          </div>
        )}
        {!outcome && <p className="muted">請選手打開「我的」頁面出示報到碼。</p>}
      </div>

      <div className={styles.camera}>
        {camera ? (
          <>
            <video ref={scanner.videoRef} className={styles.video} hidden={scanner.mode !== 'native'} muted playsInline />
            {scanner.mode !== 'native' && <div id={scanner.fallbackId} className={scanner.mode === 'fallback' ? styles.fallback : undefined} />}
            <button type="button" className="btn btn-outline" onClick={() => setCamera(false)}>
              關閉相機
            </button>
          </>
        ) : (
          <button type="button" className="btn" onClick={() => setCamera(true)}>
            開啟相機掃描
          </button>
        )}
        {scanner.error && <ErrorNote message={scanner.error} />}
      </div>

      <form
        className={styles.manual}
        onSubmit={(ev) => {
          ev.preventDefault();
          last.current = null;
          void submit(manual).then(() => setManual(''));
        }}
      >
        <label className="field">
          <span className="field-label">手動輸入報到碼</span>
          <span className="field-hint">掃碼槍也可以直接輸入到這裡。</span>
          <input className="input" value={manual} autoComplete="off" onChange={(ev) => setManual(ev.target.value)} />
        </label>
        <button type="submit" className="btn btn-outline" disabled={busy || !manual.trim()}>
          報到
        </button>
      </form>

      {history.length > 0 && (
        <section className="section">
          <h2 className="section-title">這次掃描</h2>
          <ol className={styles.history}>
            {history.map((h) => (
              <li key={h.memberNo}>
                <span>{h.name}</span>
                <span className="muted num">{h.memberNo}</span>
                <span className="muted">{h.status === 'waitlisted' ? '候補' : '正取'}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
