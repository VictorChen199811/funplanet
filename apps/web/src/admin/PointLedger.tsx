import { POINT_SOURCE_LABELS, POINT_SOURCES, type LedgerVerifyResult, type PointSource, type StaffLedgerEntry } from '@funplanet/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { FormDialog } from '../components/FormDialog';
import { ErrorNote, Loading } from '../components/marks';
import { post } from '../lib/api';
import { formatDateTime, formatPoints } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import styles from './rewards.module.css';
import { useStaff, useStaffFeatures } from './staff';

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

export interface LedgerPage {
  items: StaffLedgerEntry[];
  total: number;
  page: number;
  pageSize: number;
}

function ledgerPath(f: Filter, page: number) {
  const params = new URLSearchParams();
  if (f.q.trim()) params.set('q', f.q.trim());
  if (f.source) params.set('source', f.source);
  if (f.from) params.set('from', new Date(`${f.from}T00:00:00+08:00`).toISOString());
  if (f.to) params.set('to', new Date(new Date(`${f.to}T00:00:00+08:00`).getTime() + 86400000).toISOString());
  params.set('page', String(page));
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
  const close = () => setPicked(null);

  return (
    <section className={styles.panel} aria-labelledby="ledger-adjust">
      <h2 id="ledger-adjust" className="section-title">
        手動調整點數
      </h2>
      <p>用來補發或扣回。每次調整都會留下紀錄，無法刪除。</p>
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
                aria-haspopup="dialog"
                onClick={() => {
                  setPicked(p);
                  setDelta('');
                  setReason('');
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
      {done && (
        <p className="notice" role="status">
          {done}
        </p>
      )}
      <FormDialog open={picked !== null} title={picked ? `調整 ${picked.displayName} 的點數` : '調整點數'} onClose={close}>
        {picked && (
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              const amount = Number(delta);
              const r = await save.run();
              if (r) {
                setDone(`${picked.displayName} 已${amount > 0 ? '加' : '扣'} ${Math.abs(amount)} 點，目前 ${r.balance} 點。`);
                setDelta('');
                setReason('');
                setPicked(null);
                onDone();
              }
            }}
          >
            <p className="muted">
              <span className="num">{picked.memberNo}</span>
              {picked.teamName ? `　${picked.teamName}` : ''}
            </p>
            <div className="cluster">
              <label className="field">
                <span className="field-label">增減點數</span>
                <input
                  className="input num"
                  inputMode="numeric"
                  value={delta}
                  required
                  data-autofocus=""
                  placeholder="例如 10 或 -5"
                  onChange={(e) => setDelta(e.target.value)}
                />
              </label>
              <label className="field" style={{ flex: '1 1 16rem' }}>
                <span className="field-label">原因</span>
                <input className="input" value={reason} maxLength={200} required onChange={(e) => setReason(e.target.value)} />
              </label>
            </div>
            <p className="field-hint">正數補發，負數扣回。不能扣到 0 以下。</p>
            <button
              type="submit"
              className="btn"
              disabled={save.pending || !Number.isInteger(Number(delta)) || Number(delta) === 0 || !reason.trim()}
            >
              {Number(delta) < 0 ? '扣回點數' : '寫入調整'}
            </button>
            {save.error && <ErrorNote message={save.error} />}
          </form>
        )}
      </FormDialog>
    </section>
  );
}

export function describeLedger(r: StaffLedgerEntry) {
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
  const { can } = useStaff();
  const features = useStaffFeatures();
  const isAdmin = can('admin');
  const [draft, setDraft] = useState<Filter>({ q: '', source: '', from: '', to: '' });
  const [filter, setFilter] = useState<Filter>(draft);
  const [page, setPage] = useState(1);
  const [version, setVersion] = useState(0);
  const list = useResource<LedgerPage | StaffLedgerEntry[]>(`${ledgerPath(filter, page)}&v=${version}`);
  const reset = (f: Filter) => {
    setFilter(f);
    setPage(1);
    setVersion((v) => v + 1);
  };
  const data = list.data;
  const pageData = data && !Array.isArray(data) ? data : null;
  const rows = Array.isArray(data) ? data : (data?.items ?? []);
  const pages = pageData ? Math.max(1, Math.ceil(pageData.total / pageData.pageSize)) : 1;
  const from = pageData && rows.length > 0 ? (pageData.page - 1) * pageData.pageSize + 1 : 0;
  const to = pageData ? from + rows.length - 1 : 0;

  return (
    <>
      <p className="page-lede">所有點數的取得、兌換、退點與手動調整，依時間由新到舊。</p>

      {isAdmin && <Verify />}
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
              {POINT_SOURCES.filter((s) => s !== 'stamp' || features.stampCard).map((s) => (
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

        {list.loading && !list.data && <Loading label="正在載入紀錄" />}
        {list.error && <ErrorNote message={list.error} onRetry={list.reload} />}
        {list.data && rows.length === 0 && <p className="muted">沒有符合的紀錄。</p>}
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
                      <div className="cell-lines">
                        {formatDateTime(r.createdAt)}
                        <div className="muted">#{r.id}</div>
                      </div>
                    </td>
                    <td data-label="選手">
                      <div className="cell-lines">
                        {r.userName}
                        <div className="muted num">{r.memberNo}</div>
                      </div>
                    </td>
                    <td data-label="來源">
                    {POINT_SOURCE_LABELS[r.source]}
                    {r.wallet === 'bonus' && <div className="muted">獎勵點數</div>}
                  </td>
                    <td data-label="內容">{describeLedger(r)}</td>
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
        {pageData && pageData.total > pageData.pageSize && (
          <div className={styles.pager}>
            <button type="button" className="btn btn-outline btn-small" disabled={page <= 1} onClick={() => setPage((n) => Math.max(1, n - 1))}>
              上一頁
            </button>
            <p className="muted">
              第 {from}–{to} 筆，共 {pageData.total.toLocaleString('zh-TW')} 筆
            </p>
            <button type="button" className="btn btn-outline btn-small" disabled={page >= pages} onClick={() => setPage((n) => n + 1)}>
              下一頁
            </button>
          </div>
        )}
      </section>
    </>
  );
}
