import type { StaffProductCategory } from '@funplanet/shared';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { ErrorNote, Loading } from '../components/marks';
import { del, patch, post } from '../lib/api';
import { useAction, useResource } from '../lib/hooks';
import styles from './rewards.module.css';
import { useConfirm } from '../components/ConfirmDialog';

interface Draft {
  name: string;
  sort: string;
  enabled: boolean;
}

const EMPTY: Draft = { name: '', sort: '0', enabled: true };

function CategoryForm({ editing, onSaved, onCancel }: { editing: StaffProductCategory | null; onSaved: (c: StaffProductCategory) => void; onCancel: () => void }) {
  const [draft, setDraft] = useState<Draft>(editing ? { name: editing.name, sort: String(editing.sort), enabled: editing.enabled } : EMPTY);
  const set = (next: Partial<Draft>) => setDraft((d) => ({ ...d, ...next }));
  const save = useAction(() => {
    const body = { name: draft.name, sort: Number(draft.sort) || 0, enabled: draft.enabled };
    return editing ? patch<StaffProductCategory>(`/staff/product-categories/${editing.id}`, body) : post<StaffProductCategory>('/staff/product-categories', body);
  });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const saved = await save.run();
    if (saved) onSaved(saved);
  };
  return (
    <form className={styles.panel} onSubmit={submit}>
      <h2 className="section-title">{editing ? `編輯分類「${editing.name}」` : '新增分類'}</h2>
      <div className="form-grid">
        <label className="field">
          <span className="field-label">分類名稱</span>
          <input className="input" value={draft.name} maxLength={20} required autoFocus onChange={(e) => set({ name: e.target.value })} />
          <span className="field-hint">會出現在點數商城的分類選單，最多 20 字。</span>
        </label>
        <label className="field">
          <span className="field-label">排序</span>
          <input className="input num" type="number" value={draft.sort} onChange={(e) => set({ sort: e.target.value })} />
          <span className="field-hint">數字小的排前面。</span>
        </label>
      </div>
      <label className="check" style={{ marginTop: 'var(--space-4)' }}>
        <input type="checkbox" checked={draft.enabled} onChange={(e) => set({ enabled: e.target.checked })} />
        啟用（停用後，這個分類和裡面的商品都不會出現在商城，也不能再選給商品）
      </label>
      <div className="cluster" style={{ marginTop: 'var(--space-4)' }}>
        <button type="submit" className="btn" disabled={save.pending}>
          {editing ? '儲存' : '新增分類'}
        </button>
        <button type="button" className="btn btn-outline btn-small" onClick={onCancel}>
          取消
        </button>
      </div>
      {save.error && <ErrorNote message={save.error} />}
    </form>
  );
}

export function ProductCategories() {
  const { confirm, dialog } = useConfirm();
  const list = useResource<StaffProductCategory[]>('/staff/product-categories');
  const [editing, setEditing] = useState<StaffProductCategory | 'new' | null>(null);
  const toggle = useAction((c: StaffProductCategory) => patch<StaffProductCategory>(`/staff/product-categories/${c.id}`, { enabled: !c.enabled }));
  const remove = useAction(async (c: StaffProductCategory) => {
    await del<unknown>(`/staff/product-categories/${c.id}`);
    return true;
  });
  const rows = list.data ?? [];

  const replace = (c: StaffProductCategory) => {
    const next = rows.some((r) => r.id === c.id) ? rows.map((r) => (r.id === c.id ? c : r)) : [...rows, c];
    // 和後台 API 一樣：啟用的在前，再依排序、建立順序
    list.setData(next.sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.sort - b.sort || a.id - b.id));
  };

  return (
    <>
      <p className="page-lede">
        商品上架前必須設定分類，選手在點數商城用分類選單篩選商品。只有沒有商品使用的分類可以刪除；還有商品的分類請先在<Link to="/admin/shop/products">商品</Link>改到其他分類，或改成停用。
      </p>

      {editing === null && (
        <button type="button" className="btn" onClick={() => setEditing('new')}>
          新增分類
        </button>
      )}
      {editing !== null && (
        <CategoryForm
          key={editing === 'new' ? 'new' : editing.id}
          editing={editing === 'new' ? null : editing}
          onSaved={(c) => {
            replace(c);
            setEditing(null);
          }}
          onCancel={() => setEditing(null)}
        />
      )}

      {list.loading && !list.data && <Loading label="正在載入分類" />}
      {list.error && <ErrorNote message={list.error} onRetry={list.reload} />}
      {toggle.error && <ErrorNote message={toggle.error} />}
      {remove.error && <ErrorNote message={remove.error} />}
      {list.data && rows.length === 0 && <p className="muted section">還沒有分類。先新增分類，商品才能上架。</p>}
      {rows.length > 0 && (
        <div className="table-scroll table-stack section">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">分類</th>
                <th scope="col">排序</th>
                <th scope="col">商品數</th>
                <th scope="col">上架中</th>
                <th scope="col">狀態</th>
                <th scope="col">
                  <span className="visually-hidden">操作</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id} className={c.enabled ? undefined : styles.off}>
                  <td data-label="分類">
                    <strong>{c.name}</strong>
                  </td>
                  <td data-label="排序" className="num">
                    {c.sort}
                  </td>
                  <td data-label="商品數" className="num">
                    {c.products}
                  </td>
                  <td data-label="上架中" className="num">
                    {c.listed}
                  </td>
                  <td data-label="狀態">{c.enabled ? '啟用' : '已停用'}</td>
                  <td>
                    <div className={styles.rowActions}>
                      <button type="button" className="btn btn-outline btn-small" onClick={() => setEditing(c)}>
                        編輯
                      </button>
                      <button
                        type="button"
                        className={c.enabled ? 'btn btn-outline btn-small btn-danger' : 'btn btn-outline btn-small'}
                        disabled={toggle.pending}
                        onClick={async () => {
                          if (c.enabled && c.listed > 0 && !(await confirm({ title: '停用分類', confirmLabel: '停用這個分類', body: `停用後，「${c.name}」裡上架中的 ${c.listed} 個商品不會出現在商城。之後重新啟用就會恢復。` }))) return;
                          const next = await toggle.run(c);
                          if (next) replace(next);
                        }}
                      >
                        {c.enabled ? '停用' : '啟用'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-outline btn-small btn-danger"
                        disabled={remove.pending || c.products > 0}
                        title={c.products > 0 ? '還有商品使用這個分類，不能刪除' : undefined}
                        onClick={async () => {
                          if (!(await confirm({ title: '刪除分類', confirmLabel: '刪除這個分類', body: `「${c.name}」刪除後無法復原。` }))) return;
                          if (await remove.run(c)) list.setData(rows.filter((r) => r.id !== c.id));
                        }}
                      >
                        刪除
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {dialog}
    </>
  );
}
