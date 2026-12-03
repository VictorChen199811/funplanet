import { useState } from 'react';
import { Link } from 'react-router';
import { ErrorNote, Loading } from '../components/marks';
import { patch, post } from '../lib/api';
import { useAction, useResource } from '../lib/hooks';
import { useStaff } from './staff';
import { imageFallback, thumbnailUrl } from '../lib/thumbnail';
import styles from './admin.module.css';

export interface StaffTeam {
  id: number;
  name: string;
  venueId: string | null;
  active: boolean;
  captainUserId: number | null;
  captainName: string | null;
  members: number;
  logoUrl: string | null;
}

function TeamRow({ t, canRename, onSaved }: { t: StaffTeam; canRename: boolean; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ name: t.name });
  const save = useAction(async (body: Partial<StaffTeam>) => {
    await patch(`/staff/teams/${t.id}`, body);
    return true;
  });
  const run = async (body: Partial<StaffTeam>) => {
    if (await save.run(body)) {
      setEditing(false);
      onSaved();
    }
  };

  return (
    <tr className={t.active ? undefined : styles.dim}>
      <td data-label="戰隊">
        {editing ? (
          <input className="input" value={form.name} maxLength={24} aria-label="戰隊名稱" onChange={(e) => setForm({ ...form, name: e.target.value })} />
        ) : (
          <span className="cluster">
            {/* 沒有圖像的戰隊也佔同樣的位置，戰隊名稱才會上下對齊 */}
            {t.logoUrl ? (
              <img src={thumbnailUrl(t.logoUrl)} alt="" width={28} height={28} className={styles.teamLogo} onError={imageFallback(thumbnailUrl(t.logoUrl), t.logoUrl)} />
            ) : (
              <span className={styles.teamLogo} aria-hidden="true">{[...t.name][0]}</span>
            )}
            <strong>{t.name}</strong>
            {!t.active && <span className="muted">已停用</span>}
          </span>
        )}
      </td>
      <td className="num" data-label="隊員">
        {t.members}
      </td>
      <td data-label="隊長">{t.captainName ?? <span className="muted">未指定</span>}</td>
      <td>
        <div className={styles.rowActions}>
          {editing ? (
            <>
              <button type="button" className="btn btn-small" disabled={save.pending || !form.name.trim()} onClick={() => run(form)}>
                儲存
              </button>
              <button type="button" className="btn btn-outline btn-small" onClick={() => setEditing(false)}>
                不儲存
              </button>
            </>
          ) : (
            <>
              {canRename && (
                <button type="button" className="btn btn-outline btn-small" onClick={() => setEditing(true)}>
                  編輯
                </button>
              )}
              <button type="button" className={t.active ? 'btn btn-outline btn-small btn-danger' : 'btn btn-outline btn-small'} disabled={save.pending} onClick={() => run({ active: !t.active })}>
                {t.active ? '停用' : '重新啟用'}
              </button>
            </>
          )}
        </div>
        {save.error && <p className="field-hint">{save.error}</p>}
      </td>
    </tr>
  );
}

export function Teams() {
  const { can } = useStaff();
  const canRename = can('admin');
  const teams = useResource<StaffTeam[]>('/staff/teams', { pollMs: 5000 });
  const [form, setForm] = useState({ name: '' });
  const create = useAction(() => post('/staff/teams', { name: form.name, venueId: null }));

  return (
    <div className="page-wide">
      <h1 className="page-title">戰隊</h1>
      <p className="page-lede">隊員在<Link to="/admin/members">會員</Link>頁分配，隊長也在那裡指定。隊長可以更換圖像和戰隊介紹、審核入隊申請、移出隊員、指定副隊長和交出隊長；副隊長可以審核申請、移出一般隊員、更換圖像和介紹；戰隊名稱只有管理員能改。停用戰隊會取消等待中的入隊申請。</p>
      <form
        className={styles.toolbar}
        onSubmit={async (e) => {
          e.preventDefault();
          if (await create.run()) {
            setForm({ name: '' });
            void teams.reload();
          }
        }}
      >
        <label className="field">
          <span className="field-label">新戰隊名稱</span>
          <input className="input" value={form.name} maxLength={24} required onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </label>
        <button type="submit" className="btn" disabled={create.pending}>
          建立戰隊
        </button>
      </form>
      {create.error && <ErrorNote message={create.error} />}

      {teams.loading && !teams.data && <Loading />}
      {teams.error && <ErrorNote message={teams.error} onRetry={teams.reload} />}
      {teams.data && (
        <div className="table-scroll table-stack">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">戰隊</th>
                <th scope="col">隊員</th>
                <th scope="col">隊長</th>
                <th scope="col">
                  <span className="visually-hidden">操作</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {teams.data.map((t) => (
                <TeamRow key={`${t.id}-${t.name}-${t.active}`} t={t} canRename={canRename} onSaved={() => void teams.reload()} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
