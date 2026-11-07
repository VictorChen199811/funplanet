import { POINT_SOURCE_LABELS, POINT_SOURCES, type LedgerVerifyResult, type PointSource, type StaffLedgerEntry } from '@funplanet/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { ErrorNote, Loading } from '../components/marks';
import { api, post } from '../lib/api';
import { formatDateTime, formatPoints } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import styles from './rewards.module.css';

interface StaffPlayer {
  id: number;
  memberNo: string;
  displayName: string;
  teamName: string | null;
}

interface Filter {
  q: string;
  source: PointSource | '';
  from: string;
  to: string;
}

const PAGE = 100;

function ledgerPath(f: Filter, before?: number) {
  const params = new URLSearchParams();
  if (f.q.trim()) params.set('q', f.q.trim());
  if (f.source) params.set('source', f.source);
  if (f.from) params.set('from', new Date(`${f.from}T00:00:00+08:00`).toISOString());
  if (f.to) params.set('to', new Date(new Date(`${f.to}T00:00:00+08:00`).getTime() + 86400000).toISOString());
  params.set('limit', String(PAGE));
  if (before) params.set('before', String(before));
  return `/staff/points/ledger?${params}`;
}

function Verify() {
  const verify = useAction(() => post<LedgerVerifyResult>('/staff/points/verify'));
  const [result, setResult] = useState<LedgerVerifyResult | null>(null);
  return (
    <section className={styles.panel} aria-labelledby="ledger-verify">
      <h2 id="ledger-verify" className="section-title">
        驗證帳本
      </h2>
      <p>每筆點數紀錄都和同一位選手的上一筆用簽章串在一起，資料庫也禁止修改或刪除。驗證會逐筆重算，確認沒有紀錄被竄改，且每位選手的點數等於帳本加總。</p>
      <div className="cluster" style={{ marginTop: 'var(--space-3)' }}>
        <button
          type="button"
          className="btn btn-outline"
          disabled={verify.pending}
          onClick={async () => {
            const r = await verify.run();
            if (r) setResult(r);
          }}
        >
          {verify.pending ? '驗證中…' : '開始驗證'}
        </button>
      </div>
      {verify.error && <ErrorNote message={verify.error} />}
      {result && (
        <div className={result.ok ? styles.verifyOk : styles.verifyBad} role="status">
          {result.ok ? (
            <p>
              全部通過：<span className="num">{result.users}</span> 位選手、<span className="num">{result.entries}</span> 筆紀錄。
            </p>
          ) : (
            <>
              <p>
                發現 <span className="num">{result.problems.length}</span> 個問題：
              </p>
              <ul>
                {result.problems.map((p, i) => (
                  <li key={i}>
                    {p.userName} <span className="num">{p.memberNo}</span>
                    {p.ledgerId !== null && <span className="num">　紀錄 #{p.ledgerId}</span>}：{p.issue}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function Adjust({ onDone }: { onDone: () => void }) {
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<StaffPlayer | null>(null);
  const [delta, setDelta] = useState('');
  const [reason, setReason] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const players = useResource<StaffPlayer[]>(query ? `/staff/players?q=${encodeURIComponent(query)}` : null);
  const save = useAction(() => post<{ balance: number }>('/staff/points/adjust', { userId: picked!.id, delta: Number(delta), reason }));

  return (
    <section className={styles.panel} aria-labelledby="ledger-adjust">
      <h2 id="ledger-adjust" className="section-title">
        手動調整點數
      </h2>
      <p>用來補發或扣回。每次調整都會留下紀錄，無法刪除。</p>
      {!picked ? (
        <>
          <form
            className={styles.inlineForm}
            onSubmit={(e) => {
              e.preventDefault();
              setQuery(q.trim());
            }}
          >
            <input className="input" value={q} placeholder="名稱、選手編號或 Email" aria-label="找選手" onChange={(e) => setQ(e.target.value)} />
            <button type="submit" className="btn btn-outline">
              搜尋
            </button>
          </form>
          {players.data && players.data.length === 0 && <p className="muted">找不到符合的選手。</p>}
          {players.data && players.data.length > 0 && (
            <ul className={styles.pickList}>
              {players.data.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className="btn-link"
                    onClick={() => {
                      setPicked(p);
                      setDone(null);
                    }}
                  >
                    {p.displayName}
                  </button>
                  <span className="muted num"> {p.memberNo}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <form
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await save.run();
            if (r) {
              setDone(`${picked.displayName} 已${Number(delta) > 0 ? '加' : '扣'} ${Math.abs(Number(delta))} 點，目前 ${r.balance} 點。`);
              setPicked(null);
              setDelta('');
              setReason('');
              onDone();
            }
          }}
        >
          <p>
            <strong>{picked.displayName}</strong> <span className="muted num">{picked.memberNo}</span>　
            <button type="button" className="btn-link" onClick={() => setPicked(null)}>
              換一位
            </button>
          </p>
          <div className="cluster">
            <label className="field">
              <span className="field-label">增減點數</span>
              <input className="input num" inputMode="numeric" value={delta} required placeholder="例如 10 或 -5" onChange={(e) => setDelta(e.target.value)} />
            </label>
            <label className="field" style={{ flex: '1 1 16rem' }}>
              <span className="field-label">原因</span>
              <input className="input" value={reason} maxLength={200} required onChange={(e) => setReason(e.target.value)} />
            </label>
          </div>
          <button type="submit" className="btn" disabled={save.pending || !Number.isInteger(Number(delta)) || Number(delta) === 0 || !reason.trim()}>
            寫入調整
          </button>
          {save.error && <ErrorNote message={save.error} />}
        </form>
      )}
      {done && <p className="notice">{done}</p>}
    </section>
  );
}

function describe(r: StaffLedgerEntry) {
  return (
    <>
      {r.reason}
      {r.eventId && r.eventName && (
        <div className="muted">
          賽事 <Link to={`/admin/events/${r.eventId}`}>{r.eventName}</Link>
        </div>
      )}
      {r.redemptionId && <div className="muted num">兌換單 #{r.redemptionId}</div>}
      {r.staffName && <div className="muted">操作：{r.staffName}</div>}
    </>
  );
}

export function PointLedger() {
  const [draft, setDraft] = useState<Filter>({ q: '', source: '', from: '', to: '' });
  const [filter, setFilter] = useState<Filter>(draft);
  const [version, setVersion] = useState(0);
  const first = useResource<StaffLedgerEntry[]>(`${ledgerPath(filter)}&v=${version}`);
  const [more, setMore] = useState<StaffLedgerEntry[]>([]);
  const [end, setEnd] = useState(false);
  const loadMore = useAction(async () => {
    const rows = [...(first.data ?? []), ...more];
    const next = await api<StaffLedgerEntry[]>(ledgerPath(filter, rows[rows.length - 1]?.id));
    setMore((m) => [...m, ...next]);
    if (next.length < PAGE) setEnd(true);
  });
  const rows = [...(first.data ?? []), ...more];
  const reset = (f: Filter) => {
    setFilter(f);
    setMore([]);
    setEnd(false);
    setVersion((v) => v + 1);
  };

  return (
    <div className="page-wide">
      <h1 className="page-title">點數稽核</h1>
      <p className="page-lede">所有點數的取得、兌換、退點與手動調整，依時間由新到舊。</p>

      <Verify />
      <Adjust onDone={() => reset(filter)} />

      <section className="section" aria-labelledby="ledger-list">
        <h2 id="ledger-list" className="section-title">
          異動紀錄
        </h2>
        <form
          className={styles.filters}
          onSubmit={(e) => {
            e.preventDefault();
            reset(draft);
          }}
        >
          <label className="field">
            <span className="field-label">選手</span>
            <input className="input" value={draft.q} placeholder="名稱或選手編號" onChange={(e) => setDraft({ ...draft, q: e.target.value })} />
          </label>
          <label className="field">
            <span className="field-label">來源</span>
            <select className="select" value={draft.source} onChange={(e) => setDraft({ ...draft, source: e.target.value as PointSource | '' })}>
              <option value="">全部</option>
              {POINT_SOURCES.map((s) => (
                <option key={s} value={s}>
                  {POINT_SOURCE_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">從</span>
            <input className="input" type="date" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} />
          </label>
          <label className="field">
            <span className="field-label">到</span>
            <input className="input" type="date" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} />
          </label>
          <button type="submit" className="btn btn-outline">
            篩選
          </button>
        </form>

        {first.loading && !first.data && <Loading label="正在載入紀錄" />}
        {first.error && <ErrorNote message={first.error} onRetry={first.reload} />}
        {first.data && rows.length === 0 && <p className="muted">沒有符合的紀錄。</p>}
        {rows.length > 0 && (
          <div className="table-scroll table-stack">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">時間</th>
                  <th scope="col">選手</th>
                  <th scope="col">來源</th>
                  <th scope="col">內容</th>
                  <th scope="col">異動</th>
                  <th scope="col">餘額</th>
                  <th scope="col">簽章</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td data-label="時間" className="num">
                      {formatDateTime(r.createdAt)}
                      <div className="muted">#{r.id}</div>
                    </td>
                    <td data-label="選手">
                      {r.userName}
                      <div className="muted num">{r.memberNo}</div>
                    </td>
                    <td data-label="來源">{POINT_SOURCE_LABELS[r.source]}</td>
                    <td data-label="內容">{describe(r)}</td>
                    <td data-label="異動" className={`num ${r.delta > 0 ? styles.plus : styles.minus}`}>
                      {formatPoints(r.delta)}
                    </td>
                    <td data-label="餘額" className="num">
                      {r.balanceAfter}
                    </td>
                    <td data-label="簽章">
                      <code className={styles.hash} title={r.hash}>
                        {r.hash.slice(0, 10)}
                      </code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {first.data && first.data.length === PAGE && !end && (
          <button type="button" className="btn btn-outline" style={{ marginTop: 'var(--space-4)' }} disabled={loadMore.pending} onClick={() => void loadMore.run()}>
            載入更早的紀錄
          </button>
        )}
        {loadMore.error && <ErrorNote message={loadMore.error} />}
      </section>
    </div>
  );
}
