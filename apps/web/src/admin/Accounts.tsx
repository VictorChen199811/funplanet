import { canViewDashboard, isOwnerAccount, STAFF_ROLE_LABELS, STAFF_ROLES, type StaffRole } from '@funplanet/shared';
import { useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ErrorNote, Loading } from '../components/marks';
import { RowMenu } from '../components/RowMenu';
import { del, patch, post } from '../lib/api';
import { useAction, useResource } from '../lib/hooks';
import { useStaff } from './staff';
import styles from './admin.module.css';
import accountStyles from './Accounts.module.css';

interface Account {
  id: number;
  username: string;
  displayName: string;
  role: StaffRole;
  /** 裁判是否可以幫選手報到；工作人員以上不看這個欄位 */
  canCheckIn: boolean;
  active: boolean;
  mustChangePassword: boolean;
  /** 綁定的 Google 信箱 */
  googleEmail: string | null;
  /** false：只能用 Google 登入 */
  hasPassword: boolean;
}

interface Issued {
  account: Account;
  initialPassword: string;
}

function RoleSelect({ value, onChange, disabled, label }: { value: StaffRole; onChange: (r: StaffRole) => void; disabled?: boolean; label: string }) {
  return (
    <select className="select" value={value} disabled={disabled} aria-label={label} onChange={(e) => onChange(e.target.value as StaffRole)}>
      {STAFF_ROLES.map((r) => (
        <option key={r} value={r}>
          {STAFF_ROLE_LABELS[r]}
        </option>
      ))}
    </select>
  );
}

export function Accounts() {
  const { me, setMe } = useStaff();
  const list = useResource<Account[]>('/staff/accounts');
  const [form, setForm] = useState<{ username: string; displayName: string; role: StaffRole }>({ username: '', displayName: '', role: 'referee' });
  const [editingName, setEditingName] = useState<{ id: number; value: string } | null>(null);
  const [editingUsername, setEditingUsername] = useState<{ id: number; value: string } | null>(null);
  const [deleting, setDeleting] = useState<Account | null>(null);
  const [nameNotice, setNameNotice] = useState<string | null>(null);
  const [issued, setIssued] = useState<Issued | null>(null);
  // 下拉選單換權限不直接生效，按「儲存」才送出，避免捲動或誤觸時改到別人的權限
  const [roleDraft, setRoleDraft] = useState<{ id: number; role: StaffRole } | null>(null);
  const create = useAction(() => post<Issued>('/staff/accounts', form));
  const update = useAction((id: number, body: Partial<Account>) => patch<Account>(`/staff/accounts/${id}`, body));
  const reset = useAction((id: number) => post<Issued>(`/staff/accounts/${id}/reset-password`));
  const unlinkGoogle = useAction((id: number) => post<Account>(`/staff/accounts/${id}/unlink-google`));
  // 站長本人可以用其他帳號的身分唯讀檢視後台
  const canViewAs = canViewDashboard(me) && !me.viewAs;
  const viewAs = useAction(async (a: Account) => {
    await post(`/staff/accounts/${a.id}/view-as`);
    window.location.assign('/admin');
    return true;
  });
  const remove = useAction(async (a: Account) => {
    await del<void>(`/staff/accounts/${a.id}`);
    return a;
  });

  const apply = async (id: number, body: Partial<Account>) => {
    if (await update.run(id, body)) void list.reload();
  };

  return (
    <div className="page-wide">
      <h1 className="page-title">工作人員帳號</h1>
      <p className="page-lede">裁判可以判分、代報名、取消報名、保留席位、開始比賽與結算比賽，報到與取消報到要另外開放「可幫選手報到」；工作人員可以管理賽事、報到與選手；管理員另外可以管理帳號與賽季設定。</p>

      {issued && (
        <div className="notice" role="status">
          <p>
            {issued.account.displayName}（{issued.account.username}）的初始密碼：
          </p>
          <p className={styles.secret}>{issued.initialPassword}</p>
          <p className="field-hint">只會顯示這一次。請當面或私訊交給對方，第一次登入時會要求改成自己的密碼。</p>
          <button type="button" className="btn btn-outline btn-small" onClick={() => setIssued(null)}>
            我已交給對方
          </button>
        </div>
      )}

      <form
        className={styles.toolbar}
        onSubmit={async (e) => {
          e.preventDefault();
          const res = await create.run();
          if (res) {
            setIssued(res);
            setForm({ username: '', displayName: '', role: 'referee' });
            void list.reload();
          }
        }}
      >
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
          <RoleSelect label="新帳號權限" value={form.role} onChange={(role) => setForm({ ...form, role })} />
        </label>
        <button type="submit" className="btn" disabled={create.pending}>
          建立帳號
        </button>
      </form>
      {create.error && <ErrorNote message={create.error} />}
      {(update.error || reset.error || viewAs.error || unlinkGoogle.error) && <ErrorNote message={(update.error ?? reset.error ?? viewAs.error ?? unlinkGoogle.error)!} />}

      {nameNotice && <p className="notice" role="status">{nameNotice}</p>}
      {list.loading && !list.data && <Loading />}
      {list.data && (
        <div className="table-scroll table-stack">
          <table className={`table ${accountStyles.accountsTable}`}>
            <thead>
              <tr>
                <th scope="col">帳號</th>
                <th scope="col">名稱</th>
                <th scope="col">權限</th>
                <th scope="col">狀態</th>
                <th scope="col">
                  <span className="visually-hidden">操作</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.data.map((a) => {
                const self = a.id === me.id;
                return (
                  <tr key={a.id} className={a.active ? undefined : styles.dim}>
                    <td data-label="帳號">
                      {editingUsername?.id === a.id ? (
                        <form
                          className={accountStyles.nameForm}
                          onSubmit={async (event) => {
                            event.preventDefault();
                            const username = editingUsername.value.trim();
                            if (!username || update.pending) return;
                            if (username === a.username) {
                              setEditingUsername(null);
                              return;
                            }
                            const updated = await update.run(a.id, { username });
                            if (!updated) return;
                            list.setData(list.data!.map((account) => (account.id === updated.id ? updated : account)));
                            if (self) setMe({ ...me, username: updated.username });
                            setIssued((previous) => (previous?.account.id === updated.id ? { ...previous, account: updated } : previous));
                            setEditingUsername(null);
                            setNameNotice(`已把帳號「${a.username}」改成「${updated.username}」，下次登入請用新帳號。`);
                          }}
                        >
                          <label className="field">
                            <span className="visually-hidden">{a.displayName} 的帳號</span>
                            <input
                              className="input"
                              value={editingUsername.value}
                              required
                              minLength={3}
                              maxLength={30}
                              pattern="[a-z0-9._\-]+"
                              title="小寫英數、點、底線與連字號"
                              autoCapitalize="none"
                              autoFocus
                              disabled={update.pending}
                              onChange={(event) => setEditingUsername({ id: a.id, value: event.target.value.toLowerCase() })}
                            />
                          </label>
                          <div className={accountStyles.nameActions}>
                            <button type="submit" className="btn btn-small" disabled={update.pending || !editingUsername.value.trim()}>
                              {update.pending ? '儲存中…' : '儲存'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-outline btn-small"
                              disabled={update.pending}
                              onClick={() => {
                                setEditingUsername(null);
                                update.setError(null);
                              }}
                            >
                              取消
                            </button>
                          </div>
                        </form>
                      ) : (
                        <div className={accountStyles.nameActions}>
                          <span className={`num ${accountStyles.nameText}`}>{a.username}</span>
                          {!isOwnerAccount(a) && <button
                            type="button"
                            className="btn btn-outline btn-small"
                            aria-label={`變更 ${a.displayName} 的帳號`}
                            disabled={update.pending || editingUsername !== null || editingName !== null}
                            onClick={() => {
                              setEditingUsername({ id: a.id, value: a.username });
                              setNameNotice(null);
                              update.setError(null);
                            }}
                          >
                            變更
                          </button>}
                        </div>
                      )}
                    </td>
                    <td data-label="名稱">
                      {editingName?.id === a.id ? (
                        <form className={accountStyles.nameForm} onSubmit={async (event) => {
                          event.preventDefault();
                          const displayName = editingName.value.trim();
                          if (!displayName || update.pending) return;
                          const updated = await update.run(a.id, { displayName });
                          if (!updated) return;
                          list.setData(list.data!.map((account) => account.id === updated.id ? updated : account));
                          if (self) setMe({ ...me, displayName: updated.displayName });
                          setIssued((previous) => previous?.account.id === updated.id ? { ...previous, account: updated } : previous);
                          setEditingName(null);
                          setNameNotice(`已更新「${updated.displayName}」的名稱。`);
                        }}>
                          <label className="field">
                            <span className="visually-hidden">{a.username} 的顯示名稱</span>
                            <input className="input" value={editingName.value} required maxLength={24} autoFocus disabled={update.pending}
                              onChange={(event) => setEditingName({ id: a.id, value: event.target.value })} />
                          </label>
                          <div className={accountStyles.nameActions}>
                            <button type="submit" className="btn btn-small" disabled={update.pending || !editingName.value.trim()}>{update.pending ? '儲存中…' : '儲存'}</button>
                            <button type="button" className="btn btn-outline btn-small" disabled={update.pending} onClick={() => { setEditingName(null); update.setError(null); }}>取消</button>
                          </div>
                        </form>
                      ) : (
                        <div className={accountStyles.nameActions}>
                          <span className={accountStyles.nameText}>{a.displayName}</span>
                          {(self || !isOwnerAccount(a)) && <button type="button" className="btn btn-outline btn-small" aria-label={`編輯 ${a.username} 的名稱`}
                            disabled={update.pending || editingName !== null || editingUsername !== null}
                            onClick={() => { setEditingName({ id: a.id, value: a.displayName }); setNameNotice(null); update.setError(null); }}>
                            編輯
                          </button>}
                        </div>
                      )}
                    </td>
                    <td data-label="權限" className={accountStyles.roleCell}>
                      <RoleSelect
                        label={`${a.displayName} 的權限`}
                        value={roleDraft?.id === a.id ? roleDraft.role : a.role}
                        disabled={self || isOwnerAccount(a) || update.pending || (roleDraft !== null && roleDraft.id !== a.id)}
                        onChange={(role) => setRoleDraft(role === a.role ? null : { id: a.id, role })}
                      />
                      {a.role === 'referee' && roleDraft?.id !== a.id && (
                        <label className={accountStyles.checkInToggle}>
                          <input
                            type="checkbox"
                            checked={a.canCheckIn}
                            disabled={update.pending}
                            onChange={(event) => apply(a.id, { canCheckIn: event.target.checked })}
                          />
                          可幫選手報到
                        </label>
                      )}
                      {roleDraft?.id === a.id && (
                        <div className={accountStyles.roleConfirm}>
                          <span>
                            {STAFF_ROLE_LABELS[a.role]} → {STAFF_ROLE_LABELS[roleDraft.role]}
                          </span>
                          <button
                            type="button"
                            className="btn btn-small"
                            disabled={update.pending}
                            onClick={async () => {
                              await apply(a.id, { role: roleDraft.role });
                              setRoleDraft(null);
                            }}
                          >
                            {update.pending ? '儲存中…' : '儲存權限'}
                          </button>
                          <button type="button" className="btn btn-outline btn-small" disabled={update.pending} onClick={() => setRoleDraft(null)}>
                            取消
                          </button>
                        </div>
                      )}
                    </td>
                    <td data-label="狀態">
                      {!a.active ? '已停用' : a.mustChangePassword ? '尚未設定密碼' : '使用中'}
                      {a.googleEmail && <div className="muted">Google：{a.googleEmail}</div>}
                      {!a.hasPassword && <div className="muted">只用 Google 登入</div>}
                    </td>
                    <td>
                      {!self && !isOwnerAccount(a) && (
                        <div className={styles.rowActions}>
                          <button
                            type="button"
                            className="btn btn-outline btn-small"
                            aria-label={`重設 ${a.displayName} 的密碼`}
                            disabled={reset.pending}
                            onClick={async () => {
                              const res = await reset.run(a.id);
                              if (res) {
                                setIssued(res);
                                void list.reload();
                              }
                            }}
                          >
                            {reset.pending ? '重設中…' : '重設密碼'}
                          </button>
                          <RowMenu
                            label={`${a.displayName} 的更多操作`}
                            items={[
                              canViewAs &&
                                a.active &&
                                !a.mustChangePassword && {
                                  label: '以此身分檢視',
                                  hint: '唯讀檢視 30 分鐘，不能變更任何資料',
                                  disabled: viewAs.pending,
                                  onSelect: () => void viewAs.run(a),
                                },
                              a.googleEmail &&
                                a.hasPassword && {
                                  label: '解除 Google 綁定',
                                  hint: '解除後這個帳號不能再用 Google 登入，已登入的裝置也會登出',
                                  disabled: unlinkGoogle.pending,
                                  onSelect: async () => {
                                    const updated = await unlinkGoogle.run(a.id);
                                    if (updated) list.setData(list.data!.map((x) => (x.id === updated.id ? updated : x)));
                                  },
                                },
                              a.active
                                ? { label: '停用帳號', danger: true, disabled: update.pending, onSelect: () => void apply(a.id, { active: false }) }
                                : { label: '重新啟用帳號', disabled: update.pending, onSelect: () => void apply(a.id, { active: true }) },
                              {
                                label: '刪除帳號…',
                                danger: true,
                                disabled: remove.pending,
                                onSelect: () => {
                                  remove.setError(null);
                                  setNameNotice(null);
                                  setDeleting(a);
                                },
                              },
                            ]}
                          />
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmDialog
        open={deleting !== null}
        title="刪除工作人員帳號"
        confirmLabel={deleting ? `刪除「${deleting.displayName}」` : '刪除帳號'}
        pendingLabel="刪除中…"
        pending={remove.pending}
        error={remove.error}
        onClose={() => setDeleting(null)}
        onConfirm={async () => {
          const gone = await remove.run(deleting!);
          if (!gone) return;
          list.setData(list.data!.filter((account) => account.id !== gone.id));
          setIssued((previous) => (previous?.account.id === gone.id ? null : previous));
          setDeleting(null);
          setNameNotice(`已刪除「${gone.displayName}」（${gone.username}）的帳號。`);
        }}
      >
        {deleting && `「${deleting.displayName}」（${deleting.username}）刪除後無法登入，也不能復原。過去的判分與報到紀錄仍會顯示這個名字。如果只是暫時不讓這個帳號登入，請改用「停用帳號」。`}
      </ConfirmDialog>
    </div>
  );
}
