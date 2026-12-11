import {
  AUDIT_ACTION_LABELS,
  AUDIT_CATEGORIES,
  AUDIT_CATEGORY_LABELS,
  type AuditCategory,
  type AuditLogEntry,
  type AuditLogPage,
  type Season,
} from '@funplanet/shared';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ErrorNote, Loading } from '../components/marks';
import { formatDateTime } from '../lib/format';
import { useResource } from '../lib/hooks';
import styles from './rewards.module.css';
import { useStaffFeatures } from './staff';

interface Filter {
  category: AuditCategory | '';
  staffId: string;
  seasonId: string;
  q: string;
  from: string;
  to: string;
}

const FILTER_KEYS = ['category', 'staffId', 'seasonId', 'q', 'from', 'to'] as const;

function readFilter(params: URLSearchParams): Filter {
  const category = params.get('category') ?? '';
  return {
    category: (AUDIT_CATEGORIES as readonly string[]).includes(category) ? (category as AuditCategory) : '',
    staffId: params.get('staffId') ?? '',
    seasonId: params.get('seasonId') ?? '',
    q: params.get('q') ?? '',
    from: params.get('from') ?? '',
    to: params.get('to') ?? '',
  };
}

/** 日期篩選以台北時間的整天計算 */
function apiQuery(f: Filter) {
  const params = new URLSearchParams();
  if (f.category) params.set('category', f.category);
  if (f.staffId) params.set('staffId', f.staffId);
  if (f.seasonId) params.set('seasonId', f.seasonId);
  if (f.q.trim()) params.set('q', f.q.trim());
  if (f.from) params.set('from', new Date(`${f.from}T00:00:00+08:00`).toISOString());
  if (f.to) params.set('to', new Date(new Date(`${f.to}T00:00:00+08:00`).getTime() + 86400000).toISOString());
  return params;
}

/** 能直接跳過去看的對象 */
function entityLink(r: AuditLogEntry) {
  switch (r.entityType) {
    case 'event':
      return { to: `/admin/events/${r.entityId}`, label: `賽事 #${r.entityId}` };
    case 'season':
      if (r.action === 'season.board-points.adjust') return { to: '/admin/boards', label: '排行榜' };
      return { to: '/admin/points', label: '積分' };
    case 'mission':
      return { to: '/admin/missions', label: `任務 #${r.entityId}` };
    case 'product':
      return { to: '/admin/shop/products', label: `商品 #${r.entityId}` };
    case 'redemption':
      return { to: '/admin/shop/redemptions', label: `兌換單 #${r.entityId}` };
    case 'user':
      if (r.action.startsWith('member.')) return { to: '/admin/members', label: '會員' };
      return { to: '/admin/shop/ledger', label: '點數帳本' };
    case 'avatar-frame':
      return { to: '/admin/appearance/frames', label: '頭像框' };
    case 'custom-title':
      return { to: '/admin/appearance/titles', label: '稱號' };
    case 'ranking-bar':
    case 'team-ranking-bar':
      return { to: '/admin/appearance/bars', label: '背景版' };
    default:
      return null;
  }
}

export function AuditReport() {
  const features = useStaffFeatures();
  const [params, setParams] = useSearchParams();
  const filter = readFilter(params);
  const [draft, setDraft] = useState<Filter>(filter);
  const page = Math.max(1, Number(params.get('page')) || 1);
  const query = apiQuery(filter);
  const listQuery = new URLSearchParams(query);
  listQuery.set('page', String(page));

  const list = useResource<AuditLogPage>(`/staff/audit-logs?${listQuery}`);
  const staff = useResource<{ id: number; displayName: string }[]>('/staff/audit-logs/staff');
  const seasons = useResource<Season[]>('/staff/seasons');

  const paramsKey = params.toString();
  useEffect(() => {
    setDraft(readFilter(new URLSearchParams(paramsKey)));
  }, [paramsKey]);

  const apply = (f: Filter, nextPage = 1) => {
    const next = new URLSearchParams();
    for (const key of FILTER_KEYS) if (f[key].trim()) next.set(key, f[key].trim());
    if (nextPage > 1) next.set('page', String(nextPage));
    setParams(next);
  };

  const data = list.data;
  const rows = data?.items ?? [];
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const first = data && rows.length > 0 ? (data.page - 1) * data.pageSize + 1 : 0;
  const filtered = FILTER_KEYS.some((k) => filter[k]);

  return (
    <div className="page-wide">
      <h1 className="page-title">稽核報表</h1>
      <p className="page-lede">
        所有工作人員的後台操作：賽季與排行榜積分調整、商城點數調整、任務、商品、兌換、裝飾設定與會員角度檢視，依時間由新到舊。紀錄無法修改或刪除。選手取得與使用點數的明細在
        <Link to="/admin/shop/ledger">點數帳本</Link>。
      </p>

      <form
        className={styles.filters}
        onSubmit={(e) => {
          e.preventDefault();
          apply(draft);
        }}
      >
        <label className="field">
          <span className="field-label">分類</span>
          <select className="select" value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value as AuditCategory | '' })}>
            <option value="">全部</option>
            {AUDIT_CATEGORIES.filter((c) => c !== 'stamp' || features.stampCard).map((c) => (
              <option key={c} value={c}>
                {AUDIT_CATEGORY_LABELS[c]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">操作人員</span>
          <select className="select" value={draft.staffId} onChange={(e) => setDraft({ ...draft, staffId: e.target.value })}>
            <option value="">全部</option>
            {staff.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.displayName}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">賽季</span>
          <select className="select" value={draft.seasonId} onChange={(e) => setDraft({ ...draft, seasonId: e.target.value })}>
            <option value="">全部</option>
            {seasons.data?.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">內容關鍵字</span>
          <input className="input" value={draft.q} maxLength={60} placeholder="選手、商品、原因…" onChange={(e) => setDraft({ ...draft, q: e.target.value })} />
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
        {filtered && (
          <button type="button" className="btn-link" onClick={() => apply({ category: '', staffId: '', seasonId: '', q: '', from: '', to: '' })}>
            清除條件
          </button>
        )}
      </form>
      {draft.seasonId && <p className="field-hint">選了賽季時只會列出賽季積分與排行榜積分的調整。</p>}

      <div className="cluster" style={{ marginBottom: 'var(--space-4)' }}>
        <a className="btn btn-outline btn-small" href={`/api/staff/audit-logs/export?${query}`} download="audit-logs.csv">
          匯出 CSV
        </a>
        {data && <span className="muted">符合條件共 {data.total.toLocaleString('zh-TW')} 筆{data.total > 10000 ? '，匯出最新 10,000 筆' : ''}</span>}
      </div>

      {list.loading && !list.data && <Loading label="正在載入稽核紀錄" />}
      {list.error && <ErrorNote message={list.error} onRetry={list.reload} />}
      {data && rows.length === 0 && <p className="muted">沒有符合的稽核紀錄。</p>}
      {rows.length > 0 && (
        <div className="table-scroll table-stack">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">時間</th>
                <th scope="col">分類</th>
                <th scope="col">動作</th>
                <th scope="col">內容</th>
                <th scope="col">對象</th>
                <th scope="col">操作人員</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const link = entityLink(r);
                return (
                  <tr key={r.id}>
                    <td data-label="時間" className="num">
                      <div className="cell-lines">
                        {formatDateTime(r.createdAt)}
                        <div className="muted">#{r.id}</div>
                      </div>
                    </td>
                    <td data-label="分類">{r.category ? AUDIT_CATEGORY_LABELS[r.category] : '其他'}</td>
                    <td data-label="動作">{AUDIT_ACTION_LABELS[r.action] ?? r.action}</td>
                    <td data-label="內容">{r.summary}</td>
                    <td data-label="對象">{link ? <Link to={link.to}>{link.label}</Link> : <span className="muted">{`${r.entityType} #${r.entityId}`}</span>}</td>
                    <td data-label="操作人員">{r.staffName}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {data && data.total > data.pageSize && (
        <div className={styles.pager}>
          <button type="button" className="btn btn-outline btn-small" disabled={page <= 1} onClick={() => apply(filter, page - 1)}>
            上一頁
          </button>
          <p className="muted">
            第 {first}–{first + rows.length - 1} 筆，共 {data.total.toLocaleString('zh-TW')} 筆
          </p>
          <button type="button" className="btn btn-outline btn-small" disabled={page >= pages} onClick={() => apply(filter, page + 1)}>
            下一頁
          </button>
        </div>
      )}
    </div>
  );
}
