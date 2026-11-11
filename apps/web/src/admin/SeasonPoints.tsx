import type { Season } from '@funplanet/shared';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ErrorNote, Loading } from '../components/marks';
import { post } from '../lib/api';
import { useApp } from '../lib/app';
import { formatDate, formatTime } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import styles from './admin.module.css';

interface StaffSeason extends Season {
  pointsRule: unknown;
}

interface StaffPlayer {
  id: number;
  memberNo: string;
  displayName: string;
  teamName: string | null;
}

interface Ledger {
  user: { id: number; memberNo: string; displayName: string; teamId: number | null; teamName: string | null };
  eventPoints: number;
  adjusted: number;
  total: number;
  events: { eventId: number; eventName: string; date: string; rank: number | null; points: number }[];
  adjustments: { id: number; delta: number; reason: string; teamName: string | null; staffName: string; createdAt: string }[];
}

interface AuditRow {
  id: number;
  summary: string;
  staffName: string;
  createdAt: string;
}

function signed(n: number) {
  return n > 0 ? `+${n}` : String(n);
}

export function SeasonPoints() {
  const { config } = useApp();
  const seasons = useResource<StaffSeason[]>('/staff/seasons');
  const [params, setParams] = useSearchParams();
  const [seasonId, setSeasonId] = useState(config.currentSeasonId);
  const linkedName = params.get('name') ?? '';
  const [q, setQ] = useState(linkedName);
  const [query, setQuery] = useState('');
  const [delta, setDelta] = useState('1');
  const [reason, setReason] = useState('');
  const [applyToTeam, setApplyToTeam] = useState(true);
  const adjustRef = useRef<HTMLElement>(null);
  const deltaRef = useRef<HTMLInputElement>(null);
  const openedFor = useRef<number | null>(null);

  const playerId = Number(params.get('player')) || null;
  const players = useResource<StaffPlayer[]>(query ? `/staff/players?q=${encodeURIComponent(query)}` : null);
  const ledger = useResource<Ledger>(seasonId && playerId ? `/staff/seasons/${seasonId}/points/${playerId}` : null);
  const audit = useResource<AuditRow[]>(seasonId ? `/staff/seasons/${seasonId}/audit-logs` : null);

  useEffect(() => {
    if (!seasonId && seasons.data?.[0]) setSeasonId(seasons.data[0].id);
  }, [seasonId, seasons.data]);

  const save = useAction(async () => {
    if (!seasonId || !playerId) return;
    const next = await post<Ledger>(`/staff/seasons/${seasonId}/points`, {
      userId: playerId,
      delta: Number(delta),
      reason,
      applyToTeam,
    });
    ledger.setData(next);
    setReason('');
    void audit.reload();
    return next;
  });

  const pick = (player: StaffPlayer) => {
    setParams({ player: String(player.id), name: player.displayName });
    setQuery('');
    setQ(player.displayName);
  };

  const selected = ledger.data?.user;

  useEffect(() => {
    if (!selected || openedFor.current === selected.id) return;
    openedFor.current = selected.id;
    setQ(selected.displayName);
    adjustRef.current?.scrollIntoView({ block: 'center' });
    deltaRef.current?.focus();
  }, [selected]);

  return (
    <div className="page-wide">
      <h1 className="page-title">積分</h1>
      <p className="page-lede">賽事結束會依人數檔自動給分。這裡用來補發、扣回或更正，每一次都會寫進稽核紀錄。</p>

      {(seasons.data?.length ?? 0) > 1 && (
        <label className="field" style={{ maxWidth: '16rem' }}>
          <span className="field-label">賽季</span>
          <select className="select" value={seasonId ?? ''} onChange={(e) => setSeasonId(Number(e.target.value))}>
            {seasons.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      )}

      <form
        className={styles.toolbar}
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(q.trim());
        }}
      >
        <label className="field">
          <span className="field-label">找選手</span>
          <input className="input" value={q} placeholder="名稱、選手編號或 Email" onChange={(e) => setQ(e.target.value)} />
        </label>
        <button type="submit" className="btn btn-outline">
          搜尋
        </button>
      </form>
      {query && players.data && players.data.length === 0 && <p className="muted">找不到符合的選手。</p>}
      {query && players.data && players.data.length > 0 && (
        <ul>
          {players.data.map((p) => (
            <li key={p.id}>
              <button type="button" className="btn-link" onClick={() => pick(p)}>
                {p.displayName}
              </button>
              <span className="muted">
                {' '}
                {p.memberNo}
                {p.teamName ? `　${p.teamName}` : ''}
              </span>
            </li>
          ))}
        </ul>
      )}

      {ledger.loading && !ledger.data && <Loading label={linkedName ? `正在載入 ${linkedName} 的積分` : '正在載入積分'} />}
      {ledger.error && <ErrorNote message={ledger.error} onRetry={ledger.reload} />}

      {selected && ledger.data && (
        <section ref={adjustRef} className="section" aria-label={`${selected.displayName} 的積分調整`}>
          <h2 className="section-title">{selected.displayName}</h2>
          <p className="muted">
            {selected.memberNo}
            {selected.teamName ? `　${selected.teamName}` : '　無戰隊'}
          </p>
          <div className={styles.counts}>
            <div className={styles.count}>
              <span className={`${styles.countValue} num`}>{ledger.data.total}</span>
              <span className={styles.countLabel}>目前積分</span>
            </div>
            <div className={styles.count}>
              <span className={`${styles.countValue} num`}>{ledger.data.eventPoints}</span>
              <span className={styles.countLabel}>賽事得分</span>
            </div>
            <div className={styles.count}>
              <span className={`${styles.countValue} num`}>{signed(ledger.data.adjusted)}</span>
              <span className={styles.countLabel}>手動調整</span>
            </div>
          </div>

          <form
            className="form-grid"
            onSubmit={async (e) => {
              e.preventDefault();
              await save.run();
            }}
          >
            <div className="cluster">
              <label className="field">
                <span className="field-label">增減分數</span>
                <input ref={deltaRef} className="input num" inputMode="numeric" value={delta} required onChange={(e) => setDelta(e.target.value)} />
              </label>
              <label className="field" style={{ flex: '1 1 16rem' }}>
                <span className="field-label">原因</span>
                <input className="input" value={reason} maxLength={200} required placeholder="例如：64 人賽季軍漏給分" onChange={(e) => setReason(e.target.value)} />
              </label>
            </div>
            <label className="check">
              <input type="checkbox" checked={applyToTeam} disabled={!selected.teamId} onChange={(e) => setApplyToTeam(e.target.checked)} />
              {selected.teamName ? `同步計入 ${selected.teamName}` : '這位選手目前沒有戰隊，只計個人'}
            </label>
            <button type="submit" className="btn" disabled={save.pending || Number(delta) === 0 || !reason.trim()}>
              寫入調整
            </button>
            {save.error && <ErrorNote message={save.error} />}
          </form>

          {ledger.data.events.length > 0 && (
            <div className="table-scroll table-stack" style={{ marginTop: 'var(--space-5)' }}>
              <table className="table">
                <caption className="section-title">賽事得分</caption>
                <thead>
                  <tr>
                    <th scope="col">日期</th>
                    <th scope="col">賽事</th>
                    <th scope="col">名次</th>
                    <th scope="col">積分</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.data.events.map((r) => (
                    <tr key={r.eventId}>
                      <td className="num">{formatDate(r.date)}</td>
                      <td>
                        <Link to={`/admin/events/${r.eventId}`}>{r.eventName}</Link>
                      </td>
                      <td className="num">{r.rank ?? '—'}</td>
                      <td className="num">{r.points}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {ledger.data.adjustments.length > 0 && (
            <div className="table-scroll table-stack" style={{ marginTop: 'var(--space-5)' }}>
              <table className="table">
                <caption className="section-title">這位選手的調整</caption>
                <thead>
                  <tr>
                    <th scope="col">時間</th>
                    <th scope="col">分數</th>
                    <th scope="col">原因</th>
                    <th scope="col">操作者</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.data.adjustments.map((r) => (
                    <tr key={r.id}>
                      <td className="num">
                        {formatDate(r.createdAt)} {formatTime(r.createdAt)}
                      </td>
                      <td className="num">{signed(r.delta)}</td>
                      <td>
                        {r.reason}
                        {r.teamName && <span className="muted">　{r.teamName}</span>}
                      </td>
                      <td>{r.staffName}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      <section className="section">
        <h2 className="section-title">稽核紀錄</h2>
        {audit.loading && !audit.data && <Loading />}
        {audit.error && <ErrorNote message={audit.error} onRetry={audit.reload} />}
        {audit.data && audit.data.length === 0 && <p className="muted">這個賽季還沒有手動調整。</p>}
        {audit.data && audit.data.length > 0 && (
          <ol className={styles.counts} style={{ display: 'grid', gap: 'var(--space-3)' }}>
            {audit.data.map((r) => (
              <li key={r.id}>
                <strong>{r.summary}</strong>
                <div className="muted">
                  {r.staffName}　{formatDate(r.createdAt)} {formatTime(r.createdAt)}
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
