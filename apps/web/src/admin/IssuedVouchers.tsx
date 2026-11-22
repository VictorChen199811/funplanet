import { REDEMPTION_STATUS_LABELS, REDEMPTION_STATUSES, type Redemption, type RedemptionStatus, type StaffProduct, type StaffRedemption } from '@funplanet/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { FormDialog } from '../components/FormDialog';
import { ErrorNote, Loading } from '../components/marks';
import { post } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import { CancelButton } from './Redemptions';
import styles from './rewards.module.css';

interface StaffPlayer {
  id: number;
  memberNo: string;
  displayName: string;
  teamName: string | null;
}

/** 發送兌換券：不扣點，從實體商品清單選，發送時扣庫存 */
function IssueVoucher({ onDone }: { onDone: () => void }) {
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<StaffPlayer | null>(null);
  const [item, setItem] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [note, setNote] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const players = useResource<StaffPlayer[]>(query ? `/staff/players?q=${encodeURIComponent(query)}` : null);
  const products = useResource<StaffProduct[]>(picked ? '/staff/products' : null);
  const physical = (products.data ?? []).filter((p) => !p.avatarFrameId && !p.customTitleId && !p.rankingBarId);
  const groups = [
    { label: '只供發券', items: physical.filter((p) => p.voucherOnly) },
    { label: '商城上架中', items: physical.filter((p) => !p.voucherOnly && p.active) },
    { label: '商城未上架', items: physical.filter((p) => !p.voucherOnly && !p.active) },
  ].filter((g) => g.items.length > 0);
  const chosen = physical.find((p) => String(p.id) === item) ?? null;
  const outOfStock = chosen !== null && chosen.stock !== null && chosen.stock < Number(quantity);
  const count = Number(quantity);
  const issue = useAction(() =>
    post<Redemption[]>('/staff/redemptions/issue', {
      userId: picked!.id,
      productId: chosen!.id,
      quantity: count,
      note,
    }),
  );
  const valid = Number.isInteger(count) && count >= 1 && count <= 20 && note.trim() !== '' && chosen !== null && !outOfStock;

  return (
    <section className={styles.panel} aria-labelledby="issue-voucher">
      <h2 id="issue-voucher" className="section-title">
        發送兌換券
      </h2>
      <p>
        直接發給選手，不扣點數，從<Link to="/admin/shop/products">商品</Link>清單選品項並扣庫存。只發券、不上架商城的品項，請在商品新增時把用途設為「只供發券」。選手會收到通知，在「我的兌換券」出示領取碼領取。
      </p>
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
                  setItem('');
                  setQuantity('1');
                  setNote('');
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
      <FormDialog open={picked !== null} title={picked ? `發送兌換券給 ${picked.displayName}` : '發送兌換券'} onClose={() => setPicked(null)}>
        {picked && (
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              const r = await issue.run();
              if (r) {
                setDone(`已發送「${r[0]!.productName}」兌換券 ${r.length} 張給 ${picked.displayName}。`);
                setPicked(null);
                onDone();
              }
            }}
          >
            <p className="muted">
              <span className="num">{picked.memberNo}</span>
              {picked.teamName ? `　${picked.teamName}` : ''}
            </p>
            <label className="field">
              <span className="field-label">品項</span>
              <select className="select" value={item} required data-autofocus="" onChange={(e) => setItem(e.target.value)}>
                <option value="" disabled>
                  {products.loading ? '正在載入商品…' : '請選擇品項'}
                </option>
                {groups.map((g) => (
                  <optgroup key={g.label} label={g.label}>
                    {g.items.map((p) => (
                      <option key={p.id} value={String(p.id)} disabled={p.stock === 0}>
                        {p.name}
                        {p.stock !== null ? `　剩 ${p.stock}` : '　不限量'}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              {products.data && physical.length === 0 && (
                <span className="field-hint">
                  還沒有實體商品，請先到<Link to="/admin/shop/products">商品</Link>新增。
                </span>
              )}
            </label>
            <div className="cluster">
              <label className="field">
                <span className="field-label">張數</span>
                <input className="input num" inputMode="numeric" value={quantity} required onChange={(e) => setQuantity(e.target.value)} />
              </label>
              <label className="field" style={{ flex: '1 1 16rem' }}>
                <span className="field-label">發送原因</span>
                <input className="input" value={note} maxLength={200} required placeholder="例如 冠軍獎品" onChange={(e) => setNote(e.target.value)} />
              </label>
            </div>
            <p className="field-hint">每張兌換券各有一個領取碼，一次最多 20 張。選手會看到發送原因。</p>
            {outOfStock && <p className="field-hint">「{chosen!.name}」庫存只剩 {chosen!.stock} 個。</p>}
            <button type="submit" className="btn" disabled={issue.pending || !valid}>
              {issue.pending ? '發送中…' : '發送'}
            </button>
            {issue.error && <ErrorNote message={issue.error} />}
          </form>
        )}
      </FormDialog>
    </section>
  );
}

interface Filter {
  status: RedemptionStatus | '';
  q: string;
}

function vouchersPath(f: Filter, version: number) {
  const params = new URLSearchParams();
  if (f.status) params.set('status', f.status);
  if (f.q.trim()) params.set('q', f.q.trim());
  params.set('v', String(version));
  return `/staff/vouchers?${params}`;
}

/** 後台發送的兌換券清單 */
export function IssuedVouchers() {
  const [draft, setDraft] = useState<Filter>({ status: '', q: '' });
  const [filter, setFilter] = useState<Filter>(draft);
  const [version, setVersion] = useState(0);
  const list = useResource<StaffRedemption[]>(vouchersPath(filter, version));
  const reload = () => setVersion((v) => v + 1);

  return (
    <>
      <p className="page-lede">直接發給選手、不扣點數的兌換券。選手在「我的兌換券」出示領取碼，櫃台在「兌換」掃描交付。</p>

      <IssueVoucher onDone={reload} />

      <section className="section" aria-labelledby="issued-list">
        <h2 id="issued-list" className="section-title">
          已發送的兌換券
        </h2>
        <form
          className={styles.filters}
          onSubmit={(e) => {
            e.preventDefault();
            setFilter(draft);
            reload();
          }}
        >
          <label className="field">
            <span className="field-label">選手或品項</span>
            <input className="input" value={draft.q} placeholder="名稱、選手編號或品項" onChange={(e) => setDraft({ ...draft, q: e.target.value })} />
          </label>
          <label className="field">
            <span className="field-label">狀態</span>
            <select className="select" value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value as RedemptionStatus | '' })}>
              <option value="">全部</option>
              {REDEMPTION_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {REDEMPTION_STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="btn btn-outline">
            篩選
          </button>
        </form>

        {list.loading && !list.data && <Loading label="正在載入兌換券" />}
        {list.error && <ErrorNote message={list.error} onRetry={list.reload} />}
        {list.data && list.data.length === 0 && <p className="muted">沒有符合的兌換券。</p>}
        {list.data && list.data.length > 0 && (
          <>
            <p className="muted">
              共 <span className="num">{list.data.length}</span> 張{list.data.length >= 200 ? '（只顯示最新 200 張，請用篩選縮小範圍）' : ''}
            </p>
            <div className="table-scroll table-stack">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">單號</th>
                    <th scope="col">發送時間</th>
                    <th scope="col">選手</th>
                    <th scope="col">品項</th>
                    <th scope="col">原因</th>
                    <th scope="col">發送人</th>
                    <th scope="col">狀態</th>
                  </tr>
                </thead>
                <tbody>
                  {list.data.map((r) => (
                    <tr key={r.id}>
                      <td data-label="單號" className="num">
                        #{r.id}
                      </td>
                      <td data-label="發送時間" className="num">
                        {formatDateTime(r.createdAt)}
                      </td>
                      <td data-label="選手">
                        {r.userName} <span className="muted num">{r.memberNo}</span>
                      </td>
                      <td data-label="品項">
                        {r.productName}
                      </td>
                      <td data-label="原因">{r.issueNote}</td>
                      <td data-label="發送人">{r.issuedByName}</td>
                      <td data-label="狀態">
                        {r.status === 'pending' ? (
                          <div className={styles.rowActions}>
                            <span>{REDEMPTION_STATUS_LABELS.pending}</span>
                            <CancelButton redemption={r} onDone={reload} />
                          </div>
                        ) : r.status === 'fulfilled' ? (
                          <span>
                            已領取<span className="muted">　{r.fulfilledByName}　{formatDateTime(r.fulfilledAt!)}</span>
                          </span>
                        ) : (
                          <span>
                            已作廢<span className="muted">　{r.cancelledByName}：{r.cancelReason}</span>
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </>
  );
}
