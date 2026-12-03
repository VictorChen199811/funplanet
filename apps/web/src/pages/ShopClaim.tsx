import type { MissionClaimResult } from '@funplanet/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ScannerCamera } from '../components/ScannerCamera';
import { Loading } from '../components/marks';
import { errorMessage, post } from '../lib/api';
import { useApp } from '../lib/app';
import styles from './ShopClaim.module.css';
import { PassHero, passLead, passTheme } from '../components/PlayerPass';

/** 用手機相機掃到網址、但還沒登入時，先記住代碼，登入後回到這頁繼續領 */
const PENDING_KEY = 'fp-pending-claim';
const REPEAT_MS = 4000;

type Outcome = { kind: 'ok'; result: MissionClaimResult } | { kind: 'error'; message: string };

export function ShopClaimPage() {
  const { member, memberLoading, reloadMember } = useApp();
  const [params, setParams] = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [manual, setManual] = useState('');
  const last = useRef<{ code: string; at: number } | null>(null);
  const linked = params.get('c');

  const submit = useCallback(
    async (raw: string) => {
      const code = raw.trim();
      if (!code || busy) return;
      if (last.current && last.current.code === code && Date.now() - last.current.at < REPEAT_MS) return;
      last.current = { code, at: Date.now() };
      setBusy(true);
      try {
        const result = await post<MissionClaimResult>('/members/missions/claim', { code });
        setOutcome({ kind: 'ok', result });
        navigator.vibrate?.(60);
        void reloadMember();
      } catch (err) {
        setOutcome({ kind: 'error', message: errorMessage(err) });
        navigator.vibrate?.([40, 60, 40]);
      } finally {
        setBusy(false);
      }
    },
    [busy, reloadMember],
  );

  useEffect(() => {
    if (memberLoading) return;
    if (!member) {
      if (linked) sessionStorage.setItem(PENDING_KEY, linked);
      return;
    }
    const code = linked ?? sessionStorage.getItem(PENDING_KEY);
    sessionStorage.removeItem(PENDING_KEY);
    if (linked) setParams({}, { replace: true });
    if (code) void submit(code);
    // 只在登入狀態確定後處理一次網址帶進來的代碼
  }, [memberLoading, member?.id]);

  if (memberLoading && !member) return <Loading label="正在確認登入狀態" />;

  if (!member) {
    const next = `/shop/claim${linked ? `?c=${encodeURIComponent(linked)}` : ''}`;
    return (
      <div className={`page ${passTheme}`} data-m1="">
        <PassHero eyebrow="FUNPLANET · 任務" word="Mission" punch="Claim." title="領取任務點數" />
        <p className={passLead}>要先登入，點數才能記到你的帳號。</p>
        <Link to={`/account?next=${encodeURIComponent(next)}`} className="btn">
          登入後領取
        </Link>
      </div>
    );
  }

  return (
    <div className={`page ${passTheme}`} data-m1="">
      <p className={`muted ${styles.back}`}>
        <Link to="/shop?tab=missions">回到任務</Link>
      </p>
      <PassHero eyebrow="FUNPLANET · 任務" word="Mission" punch="Claim." title="領取任務點數" />
      <p className={passLead}>掃描店內張貼的任務 QR code。每個任務每人只能領一次。</p>

      <div className={styles.result} aria-live="assertive">
        {busy && !outcome && <p className="muted">正在確認…</p>}
        {outcome?.kind === 'ok' && (
          <div className={styles.ok}>
            <span className={styles.gain}>
              +<span className="num">{outcome.result.points}</span> 點
            </span>
            <span>完成「{outcome.result.missionTitle}」</span>
            <span>
              目前共 <span className="num">{outcome.result.balance.toLocaleString('zh-TW')}</span> 點　<Link to="/shop">去兌換</Link>
            </span>
          </div>
        )}
        {outcome?.kind === 'error' && (
          <div className={styles.fail}>
            <span className={styles.failTitle}>沒有領到點數</span>
            <span>{outcome.message}</span>
          </div>
        )}
      </div>

      <ScannerCamera onCode={submit} openLabel="開啟相機掃描 QR code" />

      <form
        className={styles.manual}
        onSubmit={(ev) => {
          ev.preventDefault();
          last.current = null;
          void submit(manual).then(() => setManual(''));
        }}
      >
        <label className="field">
          <span className="field-label">手動輸入</span>
          <span className="field-hint">相機無法使用時，可以貼上 QR code 的網址或代碼。</span>
          <input className="input" value={manual} autoComplete="off" onChange={(ev) => setManual(ev.target.value)} />
        </label>
        <button type="submit" className="btn btn-outline" disabled={busy || !manual.trim()}>
          領取
        </button>
      </form>
    </div>
  );
}
