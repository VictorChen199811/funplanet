import type { AvatarFrameConfig, CustomTitleConfig, RankingBarConfig, StaffProduct } from '@funplanet/shared';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { ErrorNote, Loading } from '../components/marks';
import { api, patch, post } from '../lib/api';
import { useAction, useResource } from '../lib/hooks';
import styles from './rewards.module.css';

interface Draft {
  decoration: string;
  name: string;
  description: string;
  cost: string;
  stock: string;
  perUserLimit: string;
  sort: string;
  active: boolean;
}

const EMPTY: Draft = { decoration: '', name: '', description: '', cost: '10', stock: '', perUserLimit: '', sort: '0', active: true };

const toDraft = (p: StaffProduct): Draft => ({
  decoration: p.avatarFrameId ? `avatarFrameId:${p.avatarFrameId}` : p.customTitleId ? `customTitleId:${p.customTitleId}` : p.rankingBarId ? `rankingBarId:${p.rankingBarId}` : '',
  name: p.name,
  description: p.description,
  cost: String(p.cost),
  stock: p.stock === null ? '' : String(p.stock),
  perUserLimit: p.perUserLimit === null ? '' : String(p.perUserLimit),
  sort: String(p.sort),
  active: p.active,
});

const optional = (v: string) => (v.trim() === '' ? null : Number(v));

const payload = (d: Draft) => ({
  avatarFrameId: d.decoration.startsWith('avatarFrameId:') ? d.decoration.slice(14) : null,
  customTitleId: d.decoration.startsWith('customTitleId:') ? d.decoration.slice(14) : null,
  rankingBarId: d.decoration.startsWith('rankingBarId:') ? d.decoration.slice(13) : null,
  name: d.name,
  description: d.description,
  cost: Number(d.cost),
  stock: optional(d.stock),
  perUserLimit: optional(d.perUserLimit),
  sort: Number(d.sort) || 0,
  active: d.active,
});

function ProductForm({ editing, onSaved, onCancel }: { editing: StaffProduct | null; onSaved: (p: StaffProduct) => void; onCancel: () => void }) {
  const decorations = useResource<{ frames: AvatarFrameConfig[]; titles: CustomTitleConfig[]; bars: RankingBarConfig[] }>('/staff/product-decorations');
  const choices = [
    ...(decorations.data?.frames ?? []).filter((f) => f.kind === 'custom').map((f) => ({ value: `avatarFrameId:${f.id}`, label: `頭像框：${f.name}`, ...f })),
    ...(decorations.data?.titles ?? []).map((f, i) => ({ value: `customTitleId:${f.id}`, label: `稱號 ${i + 1}`, ...f })),
    ...(decorations.data?.bars ?? []).map((f, i) => ({ value: `rankingBarId:${f.id}`, label: `排名條 ${i + 1}`, ...f })),
  ];
  const [draft, setDraft] = useState<Draft>(editing ? toDraft(editing) : EMPTY);
  const [file, setFile] = useState<File | null>(null);
  const save = useAction(async () => {
    const saved = editing ? await patch<StaffProduct>(`/staff/products/${editing.id}`, payload(draft)) : await post<StaffProduct>('/staff/products', payload(draft));
    if (!file) return saved;
    const body = new FormData();
    body.append('image', file);
    return api<StaffProduct>(`/staff/products/${saved.id}/image`, { method: 'POST', body });
  });
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const p = await save.run();
    if (p) onSaved(p);
  };

  return (
    <form className={styles.panel} onSubmit={submit}>
      <h2 className="section-title">{editing ? `編輯「${editing.name}」` : '上架新商品'}</h2>
      {decorations.error && <ErrorNote message={decorations.error} onRetry={decorations.reload} />}
      <div className="form-grid">
        <label className="field">
          <span className="field-label">兌換內容</span>
          <select className="input" value={draft.decoration} onChange={(e) => set({ decoration: e.target.value, ...(!e.target.value && draft.decoration ? { active: false } : {}) })}>
            <option value="">一般商品（移除裝飾積分兌換）</option>
            {draft.decoration && !choices.some((c) => c.value === draft.decoration) && <option value={draft.decoration}>目前綁定的裝飾</option>}
            {choices.map((c) => <option key={c.value} value={c.value} disabled={!c.enabled}>{c.label}{!c.enabled ? '（已停用）' : ''}</option>)}
          </select>
          <span className="field-hint">裝飾兌換後立即取得並套用。刪除裝飾前，請先下架商品並移除此綁定，再儲存。</span>
          {choices.find((c) => c.value === draft.decoration)?.staticUrl && <img src={choices.find((c) => c.value === draft.decoration)!.staticUrl} alt="兌換裝飾預覽" style={{ maxWidth: 240, maxHeight: 100, objectFit: 'contain' }} />}
        </label>
        <label className="field">
          <span className="field-label">商品名稱</span>
          <input className="input" value={draft.name} maxLength={40} required onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className="field">
          <span className="field-label">所需點數</span>
          <input className="input num" type="number" min={1} value={draft.cost} required onChange={(e) => set({ cost: e.target.value })} />
        </label>
        <label className="field">
          <span className="field-label">庫存</span>
          <input className="input num" type="number" min={0} value={draft.stock} placeholder="不限量" onChange={(e) => set({ stock: e.target.value })} />
          <span className="field-hint">兌換時自動扣，取消時補回。留空表示不限量。</span>
        </label>
        <label className="field">
          <span className="field-label">每人上限</span>
          <input className="input num" type="number" min={1} value={draft.perUserLimit} placeholder="不限" onChange={(e) => set({ perUserLimit: e.target.value })} />
        </label>
        <label className="field">
          <span className="field-label">排序</span>
          <input className="input num" type="number" value={draft.sort} onChange={(e) => set({ sort: e.target.value })} />
          <span className="field-hint">數字小的排前面。</span>
        </label>
        <label className="field">
          <span className="field-label">商品圖</span>
          <input className="input" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          <span className="field-hint">PNG、JPG 或 WebP，2MB 以內。{editing?.imageUrl ? '選了新圖會取代舊圖。' : ''}</span>
        </label>
      </div>
      <label className="field" style={{ marginTop: 'var(--space-4)' }}>
        <span className="field-label">說明</span>
        <textarea className="textarea" value={draft.description} maxLength={500} onChange={(e) => set({ description: e.target.value })} />
      </label>
      <label className="check" style={{ marginTop: 'var(--space-4)' }}>
        <input type="checkbox" checked={draft.active} onChange={(e) => set({ active: e.target.checked })} />
        上架（選手看得到、可以兌換）
      </label>
      <div className="cluster" style={{ marginTop: 'var(--space-4)' }}>
        <button type="submit" className="btn" disabled={save.pending}>
          {editing ? '儲存' : '新增商品'}
        </button>
        <button type="button" className="btn-link" onClick={onCancel}>
          取消
        </button>
      </div>
      {save.error && <ErrorNote message={save.error} />}
    </form>
  );
}

export function Products() {
  const list = useResource<StaffProduct[]>('/staff/products');
  const [editing, setEditing] = useState<StaffProduct | 'new' | null>(null);
  const toggle = useAction((p: StaffProduct) => patch<StaffProduct>(`/staff/products/${p.id}`, { active: !p.active }));

  const replace = (p: StaffProduct) => {
    const rows = list.data ?? [];
    list.setData(rows.some((r) => r.id === p.id) ? rows.map((r) => (r.id === p.id ? p : r)) : [p, ...rows]);
  };

  return (
    <>
      <p className="page-lede">
        上架的商品會出現在選手的積分商城。裝飾兌換後立即套用；一般商品兌換後到櫃台出示領取碼，在<Link to="/admin/shop/redemptions">兌換</Link>掃碼交付。
      </p>

      {editing === null && (
        <button type="button" className="btn" onClick={() => setEditing('new')}>
          上架新商品
        </button>
      )}
      {editing !== null && (
        <ProductForm
          key={editing === 'new' ? 'new' : editing.id}
          editing={editing === 'new' ? null : editing}
          onSaved={(p) => {
            replace(p);
            setEditing(null);
          }}
          onCancel={() => setEditing(null)}
        />
      )}

      {list.loading && !list.data && <Loading label="正在載入商品" />}
      {list.error && <ErrorNote message={list.error} onRetry={list.reload} />}
      {toggle.error && <ErrorNote message={toggle.error} />}
      {list.data && list.data.length === 0 && <p className="muted section">還沒有商品。</p>}
      {list.data && list.data.length > 0 && (
        <div className="table-scroll table-stack section">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">商品</th>
                <th scope="col">點數</th>
                <th scope="col">庫存</th>
                <th scope="col">每人上限</th>
                <th scope="col">已兌換</th>
                <th scope="col">狀態</th>
                <th scope="col">
                  <span className="visually-hidden">操作</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.data.map((p) => (
                <tr key={p.id} className={p.active ? undefined : styles.off}>
                  <td data-label="商品">
                    <span className={styles.productCell}>
                      {p.imageUrl ? <img className={styles.thumb} src={p.imageUrl} alt="" /> : <span className={styles.thumb} aria-hidden="true" />}
                      <strong>{p.name}</strong>
                    </span>
                  </td>
                  <td data-label="點數" className="num">
                    {p.cost}
                  </td>
                  <td data-label="庫存" className="num">
                    {p.stock ?? '不限'}
                  </td>
                  <td data-label="每人上限" className="num">
                    {p.perUserLimit ?? '不限'}
                  </td>
                  <td data-label="已兌換" className="num">
                    {p.redeemed}
                    {p.pending > 0 && <span className="muted">（待領 {p.pending}）</span>}
                  </td>
                  <td data-label="狀態">{p.active ? '上架中' : '未上架'}</td>
                  <td>
                    <div className={styles.rowActions}>
                      <button type="button" className="btn-link" onClick={() => setEditing(p)}>
                        編輯
                      </button>
                      <button
                        type="button"
                        className="btn-link"
                        disabled={toggle.pending}
                        onClick={async () => {
                          const next = await toggle.run(p);
                          if (next) replace(next);
                        }}
                      >
                        {p.active ? '下架' : '上架'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
