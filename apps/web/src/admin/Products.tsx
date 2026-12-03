import type { AvatarFrameConfig, CustomTitleConfig, RankingBarConfig, StaffProduct, StaffProductCategory } from '@funplanet/shared';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { FormDialog } from '../components/FormDialog';
import { ErrorNote, Loading } from '../components/marks';
import { api, patch, post } from '../lib/api';
import { useAction, useResource } from '../lib/hooks';
import styles from './rewards.module.css';

interface Draft {
  decoration: string;
  categoryId: string;
  name: string;
  description: string;
  cost: string;
  stock: string;
  perUserLimit: string;
  sort: string;
  active: boolean;
  voucherOnly: boolean;
}

const EMPTY: Draft = { decoration: '', categoryId: '', name: '', description: '', cost: '10', stock: '', perUserLimit: '', sort: '0', active: true, voucherOnly: false };

const toDraft = (p: StaffProduct): Draft => ({
  decoration: p.avatarFrameId ? `avatarFrameId:${p.avatarFrameId}` : p.customTitleId ? `customTitleId:${p.customTitleId}` : p.rankingBarId ? `rankingBarId:${p.rankingBarId}` : '',
  categoryId: p.categoryId === null ? '' : String(p.categoryId),
  name: p.name,
  description: p.description,
  cost: String(p.cost),
  stock: p.stock === null ? '' : String(p.stock),
  perUserLimit: p.perUserLimit === null ? '' : String(p.perUserLimit),
  sort: String(p.sort),
  active: p.active,
  voucherOnly: p.voucherOnly,
});

const optional = (v: string) => (v.trim() === '' ? null : Number(v));

const payload = (d: Draft) => ({
  avatarFrameId: d.decoration.startsWith('avatarFrameId:') ? d.decoration.slice(14) : null,
  customTitleId: d.decoration.startsWith('customTitleId:') ? d.decoration.slice(14) : null,
  rankingBarId: d.decoration.startsWith('rankingBarId:') ? d.decoration.slice(13) : null,
  categoryId: d.categoryId === '' ? null : Number(d.categoryId),
  name: d.name,
  description: d.description,
  cost: d.voucherOnly ? 0 : Number(d.cost),
  stock: optional(d.stock),
  perUserLimit: d.voucherOnly ? null : optional(d.perUserLimit),
  sort: Number(d.sort) || 0,
  active: d.voucherOnly ? false : d.active,
  voucherOnly: d.voucherOnly,
});

function ProductForm({
  editing,
  categories,
  onSaved,
  onCancel,
}: {
  editing: StaffProduct | null;
  categories: StaffProductCategory[] | null;
  onSaved: (p: StaffProduct) => void;
  onCancel: () => void;
}) {
  const decorations = useResource<{ frames: AvatarFrameConfig[]; titles: CustomTitleConfig[]; bars: RankingBarConfig[] }>('/staff/product-decorations');
  const choices = [
    ...(decorations.data?.frames ?? []).filter((f) => f.kind === 'custom').map((f) => ({ value: `avatarFrameId:${f.id}`, label: `頭像框：${f.name}`, ...f })),
    ...(decorations.data?.titles ?? []).map((f) => ({ value: `customTitleId:${f.id}`, label: `稱號：${f.name}`, ...f })),
    ...(decorations.data?.bars ?? []).map((f) => ({ value: `rankingBarId:${f.id}`, label: `姓名條：${f.name}`, ...f })),
  ];
  const [draft, setDraft] = useState<Draft>(editing ? toDraft(editing) : EMPTY);
  const [productType, setProductType] = useState<'physical' | 'decoration'>(draft.decoration ? 'decoration' : 'physical');
  const selectedDecoration = choices.find((choice) => choice.value === draft.decoration);
  const decorationReady = productType === 'physical' || Boolean(selectedDecoration?.enabled);
  const [file, setFile] = useState<File | null>(null);
  const save = useAction(async () => {
    const saved = editing ? await patch<StaffProduct>(`/staff/products/${editing.id}`, payload(draft)) : await post<StaffProduct>('/staff/products', payload(draft));
    if (productType === 'decoration' || !file) return saved;
    const body = new FormData();
    body.append('image', file);
    return api<StaffProduct>(`/staff/products/${saved.id}/image`, { method: 'POST', body });
  });
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!decorationReady) return;
    const p = await save.run();
    if (p) onSaved(p);
  };

  return (
    <form onSubmit={submit}>
      <div className="form-grid">
        <label className="field">
          <span className="field-label">商品類型</span>
          <select className="input" value={productType} onChange={(e) => {
            const next = e.target.value as 'physical' | 'decoration';
            setProductType(next);
            setFile(null);
            if (next === 'physical') set({ decoration: '', ...(editing && draft.decoration ? { active: false } : {}) });
            else set({ voucherOnly: false });
          }}>
            <option value="physical">實體商品</option>
            <option value="decoration">裝飾</option>
          </select>
          <span className="field-hint">{productType === 'physical' ? '兌換後到櫃台出示領取碼，由工作人員交付商品。' : '兌換後立即取得並套用裝飾，無須到櫃台領取。'}</span>
          {editing && (editing.avatarFrameId || editing.customTitleId || editing.rankingBarId) && (
            <span className="field-hint">改為實體商品並儲存，會移除裝飾兌換綁定並下架商品。</span>
          )}
        </label>
        {productType === 'physical' && (
          <label className="field">
            <span className="field-label">用途</span>
            <select className="input" value={draft.voucherOnly ? 'voucher' : 'shop'} onChange={(e) => set({ voucherOnly: e.target.value === 'voucher' })}>
              <option value="shop">點數商城兌換</option>
              <option value="voucher">只供發券</option>
            </select>
            <span className="field-hint">
              {draft.voucherOnly ? '不會出現在點數商城，只能在「兌換券」發送給選手，發送時扣庫存。' : '上架後選手可以用點數兌換，也可以在「兌換券」發送。'}
            </span>
          </label>
        )}
        {productType === 'decoration' && (
          <div className="field">
            <label className="field-label" htmlFor="product-decoration">兌換裝飾</label>
            {decorations.loading && <Loading label="正在載入裝飾" />}
            {decorations.error && <ErrorNote message={decorations.error} onRetry={decorations.reload} />}
            <select id="product-decoration" className="input" value={draft.decoration} required disabled={decorations.loading || Boolean(decorations.error)} onChange={(e) => set({ decoration: e.target.value })}>
              <option value="">請選擇裝飾</option>
              {draft.decoration && !selectedDecoration && <option value={draft.decoration} disabled>目前綁定的裝飾（無法使用）</option>}
              {choices.map((c) => <option key={c.value} value={c.value} disabled={!c.enabled}>{c.label}{!c.enabled ? '（已停用）' : ''}</option>)}
            </select>
            {!decorations.loading && !decorations.error && !choices.some((c) => c.enabled) && (
              <span className="field-hint">目前沒有可兌換的裝飾，請先到「裝飾」新增或啟用自訂頭像框、稱號或排名條，再<button type="button" className="btn-link" onClick={() => void decorations.reload()}>重新載入</button>。</span>
            )}
            <span className="field-hint">商品圖直接使用所選裝飾，無須另外上傳。</span>
            {selectedDecoration?.staticUrl && <img src={selectedDecoration.staticUrl} alt="兌換裝飾預覽" style={{ maxWidth: 240, maxHeight: 100, objectFit: 'contain' }} />}
          </div>
        )}
        <div className="field">
          <label className="field-label" htmlFor="product-category">
            分類{draft.voucherOnly ? '（選填）' : ''}
          </label>
          <select
            id="product-category"
            className="input"
            value={draft.categoryId}
            required={!draft.voucherOnly}
            disabled={categories === null}
            onChange={(e) => set({ categoryId: e.target.value })}
          >
            <option value="">{draft.voucherOnly ? '不設定分類' : '請選擇分類'}</option>
            {(categories ?? [])
              .filter((c) => c.enabled || String(c.id) === draft.categoryId)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.enabled ? '' : '（已停用）'}
                </option>
              ))}
          </select>
          {categories !== null && !categories.some((c) => c.enabled) ? (
            <span className="field-hint">
              還沒有可用的分類，請先到<Link to="/admin/shop/categories">分類</Link>新增。
            </span>
          ) : (
            <span className="field-hint">{draft.voucherOnly ? '只供發券的商品不會上架，可以不設定分類。' : '商品必須設定分類才能儲存與上架，選手在商城依分類篩選。'}</span>
          )}
        </div>
        <label className="field">
          <span className="field-label">商品名稱</span>
          <input className="input" value={draft.name} maxLength={40} required onChange={(e) => set({ name: e.target.value })} />
        </label>
        {!draft.voucherOnly && (
          <label className="field">
            <span className="field-label">所需點數</span>
            <input className="input num" type="number" min={1} value={draft.cost} required onChange={(e) => set({ cost: e.target.value })} />
          </label>
        )}
        <label className="field">
          <span className="field-label">庫存</span>
          <input className="input num" type="number" min={0} value={draft.stock} placeholder="不限量" onChange={(e) => set({ stock: e.target.value })} />
          <span className="field-hint">{draft.voucherOnly ? '發券時自動扣，作廢時補回。' : '兌換或發券時自動扣，取消時補回。'}留空表示不限量。</span>
        </label>
        {!draft.voucherOnly && (
          <label className="field">
            <span className="field-label">每人上限</span>
            <input className="input num" type="number" min={1} value={draft.perUserLimit} placeholder="不限" onChange={(e) => set({ perUserLimit: e.target.value })} />
          </label>
        )}
        <label className="field">
          <span className="field-label">排序</span>
          <input className="input num" type="number" value={draft.sort} onChange={(e) => set({ sort: e.target.value })} />
          <span className="field-hint">數字小的排前面。</span>
        </label>
        {productType === 'physical' && (
          <label className="field">
            <span className="field-label">商品圖</span>
            <input className="input" type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <span className="field-hint">PNG、JPG 或 WebP，2MB 以內。{editing?.imageUrl ? '選了新圖會取代舊圖。' : ''}</span>
          </label>
        )}
      </div>
      <label className="field" style={{ marginTop: 'var(--space-4)' }}>
        <span className="field-label">說明</span>
        <textarea className="textarea" value={draft.description} maxLength={500} onChange={(e) => set({ description: e.target.value })} />
      </label>
      {!draft.voucherOnly && (
        <label className="check" style={{ marginTop: 'var(--space-4)' }}>
          <input type="checkbox" checked={draft.active} onChange={(e) => set({ active: e.target.checked })} />
          上架（選手看得到、可以兌換）
        </label>
      )}
      <div className="cluster" style={{ marginTop: 'var(--space-4)' }}>
        <button type="submit" className="btn" disabled={save.pending || !decorationReady}>
          {editing ? '儲存' : '新增商品'}
        </button>
        <button type="button" className="btn btn-outline btn-small" onClick={onCancel}>
          取消
        </button>
      </div>
      {save.error && <ErrorNote message={save.error} />}
    </form>
  );
}

type ProductKind = 'all' | 'listed' | 'unlisted' | 'voucher' | 'decoration';

const KIND_LABELS: Record<ProductKind, string> = {
  all: '全部',
  listed: '商城上架中',
  unlisted: '商城未上架',
  voucher: '只供發券',
  decoration: '裝飾',
};

const isDecoration = (p: StaffProduct) => Boolean(p.avatarFrameId || p.customTitleId || p.rankingBarId);

function statusLabel(p: StaffProduct) {
  if (p.voucherOnly) return '只供發券';
  if (!p.active) return p.categoryId === null ? '未上架（未設定分類）' : '未上架';
  return p.categoryEnabled ? '上架中' : '上架中（分類已停用，商城看不到）';
}

function matchesKind(p: StaffProduct, kind: ProductKind) {
  switch (kind) {
    case 'all':
      return true;
    case 'listed':
      return !p.voucherOnly && p.active;
    case 'unlisted':
      return !p.voucherOnly && !p.active;
    case 'voucher':
      return p.voucherOnly;
    case 'decoration':
      return isDecoration(p);
  }
}

export function Products() {
  const list = useResource<StaffProduct[]>('/staff/products');
  const categories = useResource<StaffProductCategory[]>('/staff/product-categories');
  const [q, setQ] = useState('');
  const [category, setCategory] = useState<string>('all');
  const [kind, setKind] = useState<ProductKind>('all');
  const [stock, setStock] = useState<'all' | 'low' | 'out'>('all');
  const keyword = q.trim().toLowerCase();
  const all = list.data ?? [];
  const shown = all.filter(
    (p) =>
      (!keyword || p.name.toLowerCase().includes(keyword) || p.description.toLowerCase().includes(keyword)) &&
      matchesKind(p, kind) &&
      (category === 'all' || (category === 'none' ? p.categoryId === null : String(p.categoryId) === category)) &&
      (stock === 'all' || (p.stock !== null && (stock === 'out' ? p.stock === 0 : p.stock <= 5))),
  );
  const filtering = keyword !== '' || kind !== 'all' || category !== 'all' || stock !== 'all';
  const [editing, setEditing] = useState<StaffProduct | 'new' | null>(null);
  const toggle = useAction((p: StaffProduct) => patch<StaffProduct>(`/staff/products/${p.id}`, { active: !p.active }));

  const replace = (p: StaffProduct) => {
    const rows = list.data ?? [];
    list.setData(rows.some((r) => r.id === p.id) ? rows.map((r) => (r.id === p.id ? p : r)) : [p, ...rows]);
  };

  return (
    <>
      <form className={styles.filters} role="search" aria-label="查詢商品" onSubmit={(e) => e.preventDefault()}>
        <label className="field" style={{ flex: '2 1 14rem' }}>
          <span className="field-label">查詢商品</span>
          <input className="input" type="search" value={q} placeholder="商品名稱或說明" onChange={(e) => setQ(e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">類型</span>
          <select className="select" value={kind} onChange={(e) => setKind(e.target.value as ProductKind)}>
            {(Object.keys(KIND_LABELS) as ProductKind[]).map((k) => (
              <option key={k} value={k}>
                {KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field-label">分類</span>
          <select className="select" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="all">全部</option>
            {(categories.data ?? []).map((c) => (
              <option key={c.id} value={String(c.id)}>
                {c.name}
                {c.enabled ? '' : '（已停用）'}
              </option>
            ))}
            <option value="none">未設定分類</option>
          </select>
        </label>
        <label className="field">
          <span className="field-label">庫存</span>
          <select className="select" value={stock} onChange={(e) => setStock(e.target.value as 'all' | 'low' | 'out')}>
            <option value="all">全部</option>
            <option value="low">剩 5 個以下</option>
            <option value="out">已售完</option>
          </select>
        </label>
        {filtering && (
          <button
            type="button"
            className="btn btn-outline"
            onClick={() => {
              setQ('');
              setKind('all');
              setCategory('all');
              setStock('all');
            }}
          >
            清除
          </button>
        )}
      </form>

      <p className="page-lede">
        上架的商品會出現在選手的點數商城。裝飾兌換後立即套用；實體商品兌換後到櫃台出示領取碼，在<Link to="/admin/shop/redemptions">兌換</Link>掃碼交付。
        「只供發券」的商品不會出現在商城，用來管理在<Link to="/admin/shop/vouchers">兌換券</Link>發送的品項與庫存。
      </p>

      <button type="button" className="btn" onClick={() => setEditing('new')}>
        新增商品
      </button>
      <FormDialog open={editing !== null} wide title={editing === null || editing === 'new' ? '新增商品' : `編輯「${editing.name}」`} onClose={() => setEditing(null)}>
        {editing !== null && (
          <ProductForm
            key={editing === 'new' ? 'new' : editing.id}
            editing={editing === 'new' ? null : editing}
            categories={categories.data ?? (categories.error ? [] : null)}
            onSaved={(p) => {
              replace(p);
              setEditing(null);
              void categories.reload();
            }}
            onCancel={() => setEditing(null)}
          />
        )}
      </FormDialog>

      {list.loading && !list.data && <Loading label="正在載入商品" />}
      {list.error && <ErrorNote message={list.error} onRetry={list.reload} />}
      {toggle.error && <ErrorNote message={toggle.error} />}
      {list.data && list.data.length === 0 && <p className="muted section">還沒有商品。</p>}
      {list.data && list.data.length > 0 && filtering && (
        <p className="muted section" role="status">
          {shown.length === 0 ? '沒有符合條件的商品。' : `找到 ${shown.length} 項商品（共 ${all.length} 項）`}
        </p>
      )}
      {list.data && shown.length > 0 && (
        <div className={`table-scroll table-stack${filtering ? '' : ' section'}`}>
          <table className="table">
            <thead>
              <tr>
                <th scope="col">商品</th>
                <th scope="col">分類</th>
                <th scope="col">點數</th>
                <th scope="col">庫存</th>
                <th scope="col">每人上限</th>
                <th scope="col">已兌換／發送</th>
                <th scope="col">狀態</th>
                <th scope="col">
                  <span className="visually-hidden">操作</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => (
                <tr key={p.id} className={p.active || p.voucherOnly ? undefined : styles.off}>
                  <td data-label="商品">
                    <span className={styles.productCell}>
                      {p.imageUrl ? <img className={styles.thumb} src={p.imageUrl} alt="" /> : <span className={styles.thumb} aria-hidden="true" />}
                      <strong>{p.name}</strong>
                    </span>
                  </td>
                  <td data-label="分類">{p.categoryName ?? <span className="muted">未設定</span>}</td>
                  <td data-label="點數" className="num">
                    {p.voucherOnly ? '—' : p.cost}
                  </td>
                  <td data-label="庫存" className="num">
                    {p.stock ?? '不限'}
                  </td>
                  <td data-label="每人上限" className="num">
                    {p.voucherOnly ? '—' : (p.perUserLimit ?? '不限')}
                  </td>
                  <td data-label="已兌換／發送" className="num">
                    {p.redeemed}
                    {p.pending > 0 && <span className="muted">（待領 {p.pending}）</span>}
                  </td>
                  <td data-label="狀態">{statusLabel(p)}</td>
                  <td>
                    <div className={styles.rowActions}>
                      <button type="button" className="btn btn-outline btn-small" onClick={() => setEditing(p)}>
                        編輯
                      </button>
                      {!p.voucherOnly && !p.active && p.categoryId === null && (
                        <button type="button" className="btn btn-outline btn-small" onClick={() => setEditing(p)}>
                          設定分類後上架
                        </button>
                      )}
                      {!p.voucherOnly && (p.active || p.categoryId !== null) && (
                        <button
                          type="button"
                          className={p.active ? 'btn btn-outline btn-small btn-danger' : 'btn btn-outline btn-small'}
                          disabled={toggle.pending}
                          onClick={async () => {
                            const next = await toggle.run(p);
                            if (next) {
                              replace(next);
                              void categories.reload();
                            }
                          }}
                        >
                          {p.active ? '下架' : '上架'}
                        </button>
                      )}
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
