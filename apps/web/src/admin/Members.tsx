import { isOwnerAccount, STAFF_ROLE_LABELS, STAFF_ROLES, type StaffRole } from '@funplanet/shared';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { ErrorNote, Loading } from '../components/marks';
import { RowMenu } from '../components/RowMenu';
import { patch, post } from '../lib/api';
import { formatDate } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import { useStaff } from './staff';
import type { StaffTeam } from './Teams';
import styles from './admin.module.css';

interface MemberRow {
  id: number;
  memberNo: string;
  displayName: string;
  email: string | null;
  instagram: string;
  lineCommunity: string;
  teamId: number | null;
  teamName: string | null;
  viceCaptain: boolean;
  pointBalance: number;
  provider: 'google' | 'dev' | null;
  /** 綁定這位會員 Google 的工作人員帳號 */
  staffUsername: string | null;
  profileComplete: boolean;
  createdAt: string;
}

interface MemberList {
  total: number;
  incomplete: number;
  page: number;
  pageSize: number;
  items: MemberRow[];
}

const PROVIDER_LABEL: Record<string, string> = { google: 'Google', dev: '測試登入' };

/** 把會員設為工作人員：建立只用 Google 登入的工作人員帳號 */
function MakeStaff({ m, onDone, onCancel }: { m: MemberRow; onDone: () => void; onCancel: () => void }) {
  const [form, setForm] = useState<{ username: string; displayName: string; role: StaffRole }>({ username: '', displayName: m.displayName.slice(0, 24), role: 'referee' });
  const create = useAction(async () => {
    await post(`/staff/members/${m.id}/staff-account`, form);
    return true;
  });
  return (
    <form
      className="form-grid"
      onSubmit={async (e) => {
        e.preventDefault();
        if (await create.run()) onDone();
      }}
    >
      <p className="field-hint">會建立一個工作人員帳號，綁定 {m.email ?? '這位會員'} 的 Google。對方用同一個 Google 就能登入後台，不需要密碼。</p>
      <label className="field">
        <span className="field-label">帳號</span>
        <input
          className="input"
          value={form.username}
          required
          minLength={3}
          maxLength={30}
          pattern="[a-z0-9._\-]+"
          title="小寫英數、點、底線與連字號"
          autoCapitalize="none"
          onChange={(e) => setForm({ ...form, username: e.target.value.toLowerCase() })}
        />
      </label>
      <label className="field">
        <span className="field-label">顯示名稱</span>
        <input className="input" value={form.displayName} required maxLength={24} onChange={(e) => setForm({ ...form, displayName: e.target.value })} />
      </label>
      <label className="field">
        <span className="field-label">權限</span>
        <select className="select" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as StaffRole })}>
          {STAFF_ROLES.map((r) => (
            <option key={r} value={r}>
              {STAFF_ROLE_LABELS[r]}
            </option>
          ))}
        </select>
        {form.role === 'keeper' && <span className="field-hint">館主只能登記被指定的館主挑戰；建立後到「館主挑戰 → 挑戰設定」指定負責的挑戰。</span>}
      </label>
      <div className={styles.rowActions}>
        <button type="submit" className="btn btn-small" disabled={create.pending}>
          {create.pending ? '建立中…' : '建立工作人員帳號'}
        </button>
        <button type="button" className="btn btn-outline btn-small" onClick={onCancel}>
          取消
        </button>
      </div>
      {create.error && <ErrorNote message={create.error} />}
    </form>
  );
}

function MemberLine({
  m,
  teams,
  canAdjust,
  canView,
  canMakeStaff,
  onSaved,
}: {
  m: MemberRow;
  teams: StaffTeam[];
  canAdjust: boolean;
  canView: boolean;
  canMakeStaff: boolean;
  onSaved: () => void;
}) {
  const navigate = useNavigate();
  const [editing, setEditing] = useState(false);
  const [makingStaff, setMakingStaff] = useState(false);
  const [name, setName] = useState(m.displayName);
  const [teamId, setTeamId] = useState<number | null>(m.teamId);
  const save = useAction(async () => {
    await patch(`/staff/players/${m.id}`, { displayName: name, teamId });
    return true;
  });
  const view = useAction(async () => {
    await post(`/staff/members/${m.id}/view-as`);
    window.location.assign('/account');
  });
  const captain = useAction(async () => {
    await patch(`/staff/teams/${m.teamId}`, { captainUserId: m.id });
    return true;
  });
  const vice = useAction(async () => {
    await patch(`/staff/players/${m.id}`, { viceCaptain: !m.viceCaptain });
    return true;
  });
  const team = teams.find((t) => t.id === m.teamId);
  const isCaptain = team?.captainUserId === m.id;

  return (
    <tr>
      <td className="num" data-label="編號">
        {m.memberNo}
      </td>
      <td data-label="會員">
        {editing ? (
          <input className="input" value={name} maxLength={24} aria-label="選手名稱" onChange={(e) => setName(e.target.value)} />
        ) : (
          <div className="cell-lines">
            <strong>{m.displayName}</strong>
            {!m.profileComplete && <span className="muted">　未填資料</span>}
            {m.email && (
              <>
                <br />
                <span className="muted">{m.email}</span>
              </>
            )}
            {m.instagram && (
              <>
                <br />
                <span className="muted">@{m.instagram}</span>
              </>
            )}
            {m.lineCommunity && (
              <>
                <br />
                <span className="muted">LINE {m.lineCommunity}</span>
              </>
            )}
          </div>
        )}
      </td>
      <td data-label="戰隊">
        {editing ? (
          <select className="select" value={teamId ?? ''} aria-label="戰隊" onChange={(e) => setTeamId(e.target.value ? Number(e.target.value) : null)}>
            <option value="">無戰隊</option>
            {teams
              .filter((t) => t.active || t.id === m.teamId)
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
          </select>
        ) : (
          <div className="cell-lines">
            {m.teamName ?? <span className="muted">—</span>}
            {isCaptain && <span className="muted">　隊長</span>}
            {!isCaptain && m.viceCaptain && <span className="muted">　副隊長</span>}
          </div>
        )}
      </td>
      <td className="num" data-label="點數">
        {m.pointBalance.toLocaleString('zh-TW')}
      </td>
      <td data-label="登入">
        {m.provider ? PROVIDER_LABEL[m.provider] ?? m.provider : '—'}
        {m.staffUsername && <div className="muted">工作人員：{m.staffUsername}</div>}
      </td>
      <td className="num muted" data-label="加入">
        {formatDate(m.createdAt)}
      </td>
      <td>
        {makingStaff ? (
          <MakeStaff
            m={m}
            onCancel={() => setMakingStaff(false)}
            onDone={() => {
              setMakingStaff(false);
              onSaved();
            }}
          />
        ) : (
          <div className={styles.rowActions}>
            {editing ? (
              <>
                <button
                  type="button"
                  className="btn btn-small"
                  disabled={save.pending || !name.trim()}
                  onClick={async () => {
                    if (await save.run()) {
                      setEditing(false);
                      onSaved();
                    }
                  }}
                >
                  {save.pending ? '儲存中…' : '儲存變更'}
                </button>
                <button
                  type="button"
                  className="btn btn-outline btn-small"
                  onClick={() => {
                    setName(m.displayName);
                    setTeamId(m.teamId);
                    setEditing(false);
                  }}
                >
                  取消
                </button>
              </>
            ) : (
              <>
                <button type="button" className="btn btn-outline btn-small" aria-label={`編輯 ${m.displayName} 的名稱與戰隊`} onClick={() => setEditing(true)}>
                  編輯
                </button>
                <RowMenu
                  label={`${m.displayName} 的更多操作`}
                  items={[
                    canAdjust && {
                      label: '調整積分',
                      onSelect: () => navigate(`/admin/points?${new URLSearchParams({ player: String(m.id), name: m.displayName })}`),
                    },
                    canView && {
                      label: '檢視前台',
                      hint: `以 ${m.displayName} 的角度唯讀檢視前台`,
                      disabled: view.pending,
                      onSelect: () => void view.run(),
                    },
                    m.teamId != null &&
                      !isCaptain && {
                        label: '設為隊長',
                        disabled: captain.pending,
                        onSelect: async () => {
                          if (await captain.run()) onSaved();
                        },
                      },
                    m.teamId != null &&
                      !isCaptain && {
                        label: m.viceCaptain ? '取消副隊長' : '設為副隊長',
                        disabled: vice.pending,
                        onSelect: async () => {
                          if (await vice.run()) onSaved();
                        },
                      },
                    canMakeStaff &&
                      m.provider === 'google' &&
                      !m.staffUsername && {
                        label: '設為工作人員…',
                        onSelect: () => setMakingStaff(true),
                      },
                  ]}
                />
              </>
            )}
          </div>
        )}
        {(save.error || captain.error || vice.error || view.error) && <p className="field-hint">{save.error ?? captain.error ?? vice.error ?? view.error}</p>}
      </td>
    </tr>
  );
}

export function Members() {
  const { me, can } = useStaff();
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const list = useResource<MemberList>(`/staff/members?q=${encodeURIComponent(query)}&page=${page}`);
  const teams = useResource<StaffTeam[]>('/staff/teams');
  const data = list.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const from = data && data.items.length > 0 ? (data.page - 1) * data.pageSize + 1 : 0;
  const to = data ? from + data.items.length - 1 : 0;

  return (
    <div className="page-wide">
      <h1 className="page-title">會員清單</h1>
      <p className="page-lede">登入過的人都在這裡。可以更正名稱、分配戰隊、指定隊長與副隊長（每隊最多 2 位）。選手也可以自己申請加入（由隊長核准）或退出戰隊；在這裡分配會直接生效，還沒結算的賽事會一起改到新戰隊。</p>
      <form
        className={styles.toolbar}
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setQuery(q.trim());
        }}
      >
        <label className={`field ${styles.search}`}>
          <span className="field-label">搜尋</span>
          <input className="input" value={q} placeholder="名稱、編號、Email 或 Instagram" onChange={(e) => setQ(e.target.value)} />
        </label>
        <button type="submit" className="btn btn-outline">
          搜尋
        </button>
      </form>
      {data && (
        <div className={styles.counts}>
          <p className={styles.count}>
            <span className={`${styles.countValue} num`}>{data.total.toLocaleString('zh-TW')}</span>
            <span className={styles.countLabel}>{query ? '符合的會員' : '會員'}</span>
          </p>
          <p className={styles.count}>
            <span className={`${styles.countValue} num`}>{data.incomplete.toLocaleString('zh-TW')}</span>
            <span className={styles.countLabel}>未填資料</span>
          </p>
        </div>
      )}
      {list.loading && !data && <Loading />}
      {list.error && <ErrorNote message={list.error} onRetry={list.reload} />}
      {data && data.total === 0 && <p className="muted">找不到符合的會員。</p>}
      {data && data.items.length > 0 && (
        <div className="table-scroll table-stack">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">編號</th>
                <th scope="col">會員</th>
                <th scope="col">戰隊</th>
                <th scope="col">點數</th>
                <th scope="col">登入</th>
                <th scope="col">加入</th>
                <th scope="col">
                  <span className="visually-hidden">操作</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((m) => (
                <MemberLine
                  key={`${m.id}-${m.teamId}-${m.displayName}`}
                  m={m}
                  teams={teams.data ?? []}
                  canAdjust={can('admin')}
                  canView={isOwnerAccount(me)}
                  canMakeStaff={can('admin')}
                  onSaved={() => {
                    void list.reload();
                    void teams.reload();
                  }}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && data.total > data.pageSize && (
        <div className={styles.pager}>
          <button type="button" className="btn btn-outline btn-small" disabled={page <= 1} onClick={() => setPage((n) => Math.max(1, n - 1))}>
            上一頁
          </button>
          <p className="muted">
            第 {from}–{to} 筆，共 {data.total.toLocaleString('zh-TW')} 人
          </p>
          <button type="button" className="btn btn-outline btn-small" disabled={page >= pages} onClick={() => setPage((n) => n + 1)}>
            下一頁
          </button>
        </div>
      )}
    </div>
  );
}
