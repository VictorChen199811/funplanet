import {
  DECORATION_KIND_LABELS,
  POINT_SOURCE_LABELS,
  type DecorationKind,
  REDEMPTION_STATUS_LABELS,
  type PointLedgerEntry,
  type Redemption,
  type ShopOverview,
  type ShopProductView,
} from '@funplanet/shared';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { ErrorNote, Loading } from '../components/marks';
import { post } from '../lib/api';
import { useApp } from '../lib/app';
import { formatDateTime, formatPoints } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import { MissionList } from '../components/MissionList';
import styles from './Shop.module.css';

const PRODUCT_FILTERS = [
  { value: 'all', label: '全部' },
  { value: 'physical', label: '實體商品' },
  { value: 'decoration', label: '裝飾' },
] as const;
type ProductFilter = (typeof PRODUCT_FILTERS)[number]['value'];

function productType(product: ShopProductView): Exclude<ProductFilter, 'all'> {
  return decorationKind(product) ? 'decoration' : 'physical';
}

/** 裝飾再細分：頭像框、稱號、姓名條；實體商品回傳 null */
function decorationKind(product: ShopProductView): DecorationKind | null {
  if (product.avatarFrameId) return 'avatarFrame';
  if (product.customTitleId) return 'customTitle';
  if (product.rankingBarId) return 'rankingBar';
  return null;
}

const DECORATION_FILTERS: { value: DecorationKind | 'all'; label: string }[] = [
  { value: 'all', label: '全部' },
  ...(Object.keys(DECORATION_KIND_LABELS) as DecorationKind[]).map((value) => ({ value, label: DECORATION_KIND_LABELS[value] })),
];
type DecorationFilter = (typeof DECORATION_FILTERS)[number]['value'];

/** 商品卡上的分類標籤 */
function productTypeLabel(product: ShopProductView): string {
  const kind = decorationKind(product);
  return kind ? DECORATION_KIND_LABELS[kind] : '實體商品';
}

/** 為什麼不能兌換；null 表示可以 */
function blocked(p: ShopProductView, balance: number, signedIn: boolean): string | null {
  if (!signedIn) return null;
  if (p.stock !== null && p.stock <= 0) return '已兌換完';
  if (p.perUserLimit !== null && p.mine >= p.perUserLimit) return '已達每人上限';
  if (balance < p.cost) return `還差 ${(p.cost - balance).toLocaleString('zh-TW')} 點`;
  return null;
}

function ProductCard({
  product,
  balance,
  signedIn,
  busy,
  onRedeem,
}: {
  product: ShopProductView;
  balance: number;
  signedIn: boolean;
  busy: boolean;
  onRedeem: (id: number) => Promise<boolean>;
}) {
  const [confirming, setConfirming] = useState(false);
  const previewRef = useRef<HTMLDialogElement>(null);
  const reason = blocked(product, balance, signedIn);
  const decoration = productType(product) === 'decoration';
  return (
    <li className={styles.product}>
      <button type="button" className={`${styles.productImage} ${styles.productPreviewButton}${decoration ? ` ${styles.decorationImage}` : ''}`}
        aria-haspopup="dialog" aria-label={`預覽「${product.name}」`} onClick={() => previewRef.current?.showModal()}>
        {product.imageUrl ? <img src={product.imageUrl} alt="" loading="lazy" /> : <span className={styles.productBlank} aria-hidden="true" />}
        <span className={styles.previewHint}>點擊預覽</span>
      </button>
      <div className={styles.productBody}>
        <div className={styles.productHeading}>
          <span className={styles.productType}>{productTypeLabel(product)}</span>
          <h3 className={styles.productName}><button type="button" className={styles.productNameButton} aria-haspopup="dialog" onClick={() => previewRef.current?.showModal()}>{product.name}</button></h3>
        </div>
        <p className={styles.cost}>
          <span className="num">{product.cost.toLocaleString('zh-TW')}</span> 點
        </p>
        <p className={styles.productMeta}>{decoration ? '兌換後立即套用，無須到櫃台領取。' : '兌換後請持領取碼至櫃台領取。'}</p>
        {product.description && <p className={styles.productDesc}>{product.description}</p>}
        <p className={styles.productMeta}>
          {product.stock === null ? '不限量' : product.stock > 0 ? `剩 ${product.stock} 個` : '已兌換完'}
          {product.perUserLimit !== null && `　每人限 ${product.perUserLimit} 個${signedIn && product.mine ? `（已兌換 ${product.mine}）` : ''}`}
        </p>
        <div className={styles.productAction}>
          {!signedIn ? (
            <Link to="/account?next=/shop" className="btn btn-outline btn-small">
              登入後兌換
            </Link>
          ) : reason ? (
            <button type="button" className="btn btn-small" disabled>
              {reason}
            </button>
          ) : confirming ? (
            <span className={styles.confirm}>
              <span>
                用 <span className="num">{product.cost}</span> 點兌換？
              </span>
              <button
                type="button"
                className="btn btn-small"
                disabled={busy}
                onClick={async () => {
                  if (await onRedeem(product.id)) setConfirming(false);
                }}
              >
                確定兌換
              </button>
              <button type="button" className="btn-link" disabled={busy} onClick={() => setConfirming(false)}>
                取消
              </button>
            </span>
          ) : (
            <button type="button" className="btn btn-small" onClick={() => setConfirming(true)}>
              兌換
            </button>
          )}
        </div>
      </div>
      <dialog ref={previewRef} className={styles.viewer} aria-label={`商品預覽：${product.name}`} onClick={(event) => {
        if (event.target === event.currentTarget) {
          const rect = event.currentTarget.getBoundingClientRect();
          if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) previewRef.current?.close();
        }
      }}>
        <div className={styles.productPreviewContent}>
          <h2 className="section-title">{product.name}</h2>
          <p className={styles.productType}>{productTypeLabel(product)} · {product.cost.toLocaleString('zh-TW')} 點</p>
          {product.imageUrl ? <img className={styles.productPreviewImage} src={product.imageUrl} alt={product.name} /> : <p className="muted">此商品尚未提供圖片。</p>}
          {product.description && <p>{product.description}</p>}
          <p className="muted">{decoration ? '兌換後立即套用，無須到櫃台領取。' : '兌換後請持領取碼至櫃台領取。'}</p>
          <form method="dialog" className={styles.viewerBar}><button type="submit" className="btn btn-small">關閉預覽</button></form>
        </div>
      </dialog>
    </li>
  );
}

function PendingTicket({ redemption, busy, onCancel }: { redemption: Redemption; busy: boolean; onCancel: (id: number) => void }) {
  const [confirming, setConfirming] = useState(false);
  return (
    <li className={styles.ticket}>
      <img className={styles.ticketQr} src={`/api/members/redemptions/${redemption.id}/qr`} alt={`「${redemption.productName}」的領取碼`} />
      <div className={styles.ticketBody}>
        <h3 className={styles.ticketName}>{redemption.productName}</h3>
        <p className="muted">
          <span className="num">{redemption.cost}</span> 點　{formatDateTime(redemption.createdAt)} 兌換
        </p>
        <p>到櫃台出示這個領取碼，工作人員掃描後交付商品。</p>
        <div className={styles.ticketActions}>
          {confirming ? (
            <>
              <span>取消後點數會退回。</span>
              <button type="button" className="btn btn-outline btn-small" disabled={busy} onClick={() => onCancel(redemption.id)}>
                確定取消
              </button>
              <button type="button" className="btn-link" onClick={() => setConfirming(false)}>
                不要取消
              </button>
            </>
          ) : (
            <button type="button" className="btn-link" onClick={() => setConfirming(true)}>
              取消兌換
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

interface LedgerPage {
  items: PointLedgerEntry[];
  total: number;
  page: number;
  pageSize: number;
}

function Ledger() {
  const [page, setPage] = useState(1);
  const ledger = useResource<LedgerPage>(`/members/points/ledger?page=${page}`);
  if (ledger.loading && !ledger.data) return <Loading label="正在載入點數明細" />;
  if (ledger.error) return <ErrorNote message={ledger.error} onRetry={ledger.reload} />;
  const data = ledger.data;
  const rows = data?.items ?? [];
  if (!data || rows.length === 0) return <p className="muted">還沒有點數紀錄。完成下方任務就能拿到點數。</p>;
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const from = (data.page - 1) * data.pageSize + 1;
  const to = from + rows.length - 1;
  return (
    <>
      <ol className={styles.ledger}>
        {rows.map((r) => (
          <li key={r.id} className={styles.ledgerRow}>
            <span className={styles.ledgerWhat}>
              <span className={styles.ledgerSource}>{POINT_SOURCE_LABELS[r.source]}</span>
              {r.reason}
            </span>
            <span className={`num ${r.delta > 0 ? styles.plus : styles.minus}`}>{formatPoints(r.delta)}</span>
            <span className={`muted ${styles.ledgerWhen}`}>
              {formatDateTime(r.createdAt)}　餘額 <span className="num">{r.balanceAfter}</span>
            </span>
          </li>
        ))}
      </ol>
      {data.total > data.pageSize && (
        <div className={styles.pager}>
          <button type="button" className="btn btn-outline btn-small" disabled={page <= 1} onClick={() => setPage((n) => Math.max(1, n - 1))}>
            上一頁
          </button>
          <p className="muted">
            第 {from}–{to} 筆，共 {data.total.toLocaleString('zh-TW')} 筆
          </p>
          <button type="button" className="btn btn-outline btn-small" disabled={page >= pages} onClick={() => setPage((n) => n + 1)}>
            下一頁
          </button>
        </div>
      )}
    </>
  );
}

export function ShopPage() {
  const { member, memberLoading, reloadMember } = useApp();
  const shop = useResource<ShopOverview>(`/members/shop${member ? `?u=${member.id}` : ''}`);
  const redeem = useAction((productId: number) => post<Redemption>('/members/shop/redeem', { productId }));
  const cancel = useAction((id: number) => post<Redemption>(`/members/redemptions/${id}/cancel`));
  const [notice, setNotice] = useState<string | null>(null);
  const [ledgerKey, setLedgerKey] = useState(0);
  const [productFilter, setProductFilter] = useState<ProductFilter>('all');
  const [decorationFilter, setDecorationFilter] = useState<DecorationFilter>('all');
  const data = shop.data;
  const decorations = (data?.products ?? []).filter((p) => productType(p) === 'decoration');
  const visibleProducts = (data?.products ?? []).filter(
    (p) =>
      (productFilter === 'all' || productType(p) === productFilter) &&
      (productFilter !== 'decoration' || decorationFilter === 'all' || decorationKind(p) === decorationFilter),
  );
  const emptyLabel =
    productFilter === 'physical' ? '實體商品' : productFilter === 'decoration' && decorationFilter !== 'all' ? DECORATION_KIND_LABELS[decorationFilter] : '裝飾';
  const signedIn = Boolean(member && data?.signedIn);

  const refresh = async () => {
    await Promise.all([shop.reload(), reloadMember()]);
    setLedgerKey((k) => k + 1);
  };

  const onRedeem = async (productId: number) => {
    setNotice(null);
    const r = await redeem.run(productId);
    if (!r) return false;
    setNotice(r.status === 'fulfilled' ? `已兌換「${r.productName}」，裝飾已立即套用。` : `已兌換「${r.productName}」。請到櫃台出示下方的領取碼。`);
    await refresh();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return true;
  };

  const onCancel = async (id: number) => {
    setNotice(null);
    const r = await cancel.run(id);
    if (!r) return;
    setNotice(`已取消「${r.productName}」，退回 ${r.cost} 點。`);
    await refresh();
  };

  const pending = data?.redemptions.filter((r) => r.status === 'pending') ?? [];
  const past = data?.redemptions.filter((r) => r.status !== 'pending') ?? [];

  return (
    <div className="page">
      <h1 className="page-title">點數商城</h1>
      <p className="page-lede">參加比賽、完成任務就能累積點數，兌換實體商品或個人裝飾。點數和賽季排名積分分開計算。</p>

      {(shop.loading || memberLoading) && !data && <Loading label="正在載入商城" />}
      {shop.error && <ErrorNote message={shop.error} onRetry={shop.reload} />}

      {data && (
        <section className={styles.wallet} aria-label="我的點數">
          {signedIn ? (
            <>
              <p className={styles.balance}>
                <span className={styles.balanceLabel}>目前點數</span>
                <span className={`${styles.balanceValue} num`}>{data.balance.toLocaleString('zh-TW')}</span>
              </p>
              <Link to="/shop/claim" className="btn">
                掃描 QR code 領點數
              </Link>
            </>
          ) : (
            <p>
              <Link to="/account?next=/shop">登入</Link>後可以查看自己的點數、兌換商品與掃描任務 QR code。
            </p>
          )}
        </section>
      )}

      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {(redeem.error || cancel.error) && <ErrorNote message={(redeem.error ?? cancel.error)!} />}

      {pending.length > 0 && (
        <section className="section" aria-labelledby="shop-pending">
          <h2 id="shop-pending" className="section-title">
            待領取
          </h2>
          <ul className={styles.tickets}>
            {pending.map((r) => (
              <PendingTicket key={r.id} redemption={r} busy={cancel.pending} onCancel={onCancel} />
            ))}
          </ul>
        </section>
      )}

      {data && (
        <section className="section" aria-labelledby="shop-products">
          <h2 id="shop-products" className="section-title">
            可兌換商品
          </h2>
          <div className={styles.productFilters} role="group" aria-label="商品分類">
            {PRODUCT_FILTERS.map((filter) => (
              <button key={filter.value} type="button" className={styles.productOption}
                aria-pressed={productFilter === filter.value} aria-controls="shop-product-results" onClick={() => {
                  setProductFilter(filter.value);
                  setDecorationFilter('all');
                }}>
                <span>{filter.label}</span>
                <span className={`${styles.optionCount} num`}>{data.products.filter((p) => filter.value === 'all' || productType(p) === filter.value).length}</span>
              </button>
            ))}
          </div>
          {productFilter === 'decoration' && (
            <div className={styles.subFilters} role="group" aria-label="裝飾分類">
              {DECORATION_FILTERS.map((filter) => (
                <button key={filter.value} type="button" className={styles.subOption}
                  aria-pressed={decorationFilter === filter.value} aria-controls="shop-product-results" onClick={() => setDecorationFilter(filter.value)}>
                  <span>{filter.label}</span>
                  <span className={`${styles.optionCount} num`}>{decorations.filter((p) => filter.value === 'all' || decorationKind(p) === filter.value).length}</span>
                </button>
              ))}
            </div>
          )}
          <div id="shop-product-results">
            {visibleProducts.length === 0 ? (
              <p className="muted" role="status">{productFilter === 'all' ? '目前沒有上架的商品，之後再來看看。' : `目前沒有上架的${emptyLabel}，之後再來看看。`}</p>
            ) : (
              <ul className={styles.products}>
                {visibleProducts.map((p) => (
                  <ProductCard key={p.id} product={p} balance={data.balance} signedIn={signedIn} busy={redeem.pending} onRedeem={onRedeem} />
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      {data && data.missions.some((m) => !m.completed) && (
        <section className="section" aria-labelledby="shop-missions">
          <h2 id="shop-missions" className="section-title">
            賺點數
          </h2>
          <MissionList missions={data.missions.filter((m) => !m.completed)} />
        </section>
      )}

      {signedIn && (
        <section className="section" aria-labelledby="shop-ledger">
          <h2 id="shop-ledger" className="section-title">
            點數明細
          </h2>
          <Ledger key={ledgerKey} />
        </section>
      )}

      {past.length > 0 && (
        <section className="section" aria-labelledby="shop-history">
          <h2 id="shop-history" className="section-title">
            兌換紀錄
          </h2>
          <ol className={styles.ledger}>
            {past.map((r) => (
              <li key={r.id} className={styles.ledgerRow}>
                <span className={styles.ledgerWhat}>
                  <span className={styles.ledgerSource}>{REDEMPTION_STATUS_LABELS[r.status]}</span>
                  {r.productName}
                </span>
                <span className="num">{r.cost} 點</span>
                <span className={`muted ${styles.ledgerWhen}`}>
                  {formatDateTime(r.fulfilledAt ?? r.cancelledAt ?? r.createdAt)}
                  {r.status === 'cancelled' && r.cancelReason ? `　${r.cancelReason}` : ''}
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
