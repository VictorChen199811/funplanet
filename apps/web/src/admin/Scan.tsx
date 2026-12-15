import type { CheckInResult, EventSummary } from '@funplanet/shared';
import { useCallback, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ScannerCamera } from '../components/ScannerCamera';
import { errorMessage, post } from '../lib/api';
import { useResource } from '../lib/hooks';
import { useLiveReload } from '../lib/useLiveReload';
import styles from './Scan.module.css';

type Outcome = { kind: 'ok'; result: CheckInResult } | { kind: 'error'; message: string };

const REPEAT_MS = 4000;

export function Scan() {
  const { id } = useParams();
  // 另一個櫃台也在掃碼時，已報到人數要跟著更新
  const event = useResource<EventSummary>(`/staff/events/${id}`, { pollMs: 5000 });
  useLiveReload(event.reload);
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

  const e = event.data;

  return (
    <div className="page">
      <p className="muted">
        <Link to={`/admin/events/${id}`}>回到賽事管理</Link>
      </p>
      <h1 className="page-title">掃碼報到</h1>
      {e && (
        <p>
          {e.name}　已報到 <strong className="num">{e.checkedIn}</strong>　正取 <span className="num">{e.confirmed}/{e.seats ?? e.capacity}</span>{e.teamSize ? ` 人（${e.capacity} 隊）` : ''}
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

      <ScannerCamera onCode={submit} />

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
