import {
  POINT_SOURCE_LABELS,
  REDEMPTION_STATUS_LABELS,
  type MissionView,
  type PointLedgerEntry,
  type Redemption,
  type ShopOverview,
  type ShopProductView,
} from '@funplanet/shared';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { ErrorNote, Loading } from '../components/marks';
import { post } from '../lib/api';
import { useApp } from '../lib/app';
import { formatDate, formatDateTime, formatPoints } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import styles from './Shop.module.css';

function missionRule(m: MissionView): string {
  if (m.kind === 'event_participation') {
    const cap = 'weeklyCap' in m.config ? m.config.weeklyCap : null;
    return `每完賽一場 +${m.points} 點${cap ? `，每週最多 ${cap} 點` : ''}`;
  }
  return `掃描現場的任務 QR code +${m.points} 點，每人一次`;
}

function missionWindow(m: MissionView): string | null {
  if (m.startsAt && m.endsAt) return `${formatDate(m.startsAt)} 至 ${formatDate(m.endsAt)}`;
  if (m.endsAt) return `至 ${formatDate(m.endsAt)} 截止`;
  if (m.startsAt) return `${formatDate(m.startsAt)} 起`;
  return null;
}

const PRODUCT_FILTERS = [
  { value: 'all', label: '全部' },
  { value: 'physical', label: '實體商品' },
  { value: 'decoration', label: '裝飾' },
] as const;
type ProductFilter = (typeof PRODUCT_FILTERS)[number]['value'];

function productType(product: ShopProductView): Exclude<ProductFilter, 'all'> {
  return product.avatarFrameId || product.customTitleId || product.rankingBarId ? 'decoration' : 'physical';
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
          <span className={styles.productType}>{decoration ? '裝飾' : '實體商品'}</span>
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
          <p className={styles.productType}>{decoration ? '裝飾' : '實體商品'} · {product.cost.toLocaleString('zh-TW')} 點</p>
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

function MissionList({ missions }: { missions: MissionView[] }) {
  const [zoomed, setZoomed] = useState<MissionView | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (zoomed && !dialog.open) dialog.showModal();
    if (!zoomed && dialog.open) dialog.close();
  }, [zoomed]);

  return (
    <>
      <ul className={styles.missions}>
        {missions.map((m) => (
          <li key={m.id} className={m.imageUrl ? `${styles.mission} ${styles.missionWithImage}` : styles.mission}>
            {m.imageUrl && (
              <button type="button" className={styles.missionImage} aria-haspopup="dialog" aria-label={`放大「${m.title}」的圖片`} onClick={() => setZoomed(m)}>
                <img src={m.imageUrl} alt="" loading="lazy" />
              </button>
            )}
            <div className={styles.missionCopy}>
              <div className={styles.missionHead}>
                <h3 className={styles.missionName}>{m.title}</h3>
                <span className={`${styles.missionPoints} num`}>+{m.points}</span>
              </div>
              <p className={styles.missionRule}>{missionRule(m)}</p>
              {m.description && <p className={styles.missionDesc}>{m.description}</p>}
              {missionWindow(m) && <p className="muted">{missionWindow(m)}</p>}
            </div>
          </li>
        ))}
      </ul>
      <dialog
        ref={dialogRef}
        className={styles.viewer}
        aria-label={zoomed ? `「${zoomed.title}」的圖片` : '任務圖片'}
        onClose={() => setZoomed(null)}
        onClick={(event) => {
          if (event.target === event.currentTarget) setZoomed(null);
        }}
      >
        {zoomed?.imageUrl && (
          <button type="button" className={styles.viewerImage} aria-label="關閉放大圖片" onClick={() => setZoomed(null)}>
            <img src={zoomed.imageUrl} alt="" />
          </button>
        )}
        <form method="dialog" className={styles.viewerBar}>
          <button type="submit" className="btn btn-small">
            關閉
          </button>
        </form>
      </dialog>
    </>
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
  const data = shop.data;
  const visibleProducts = (data?.products ?? []).filter((p) => productFilter === 'all' || productType(p) === productFilter);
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
      <h1 className="page-title">積分商城</h1>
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
              <button key={filter.value} type="button" className={`btn btn-small${productFilter === filter.value ? '' : ' btn-outline'}`}
                aria-pressed={productFilter === filter.value} aria-controls="shop-product-results" onClick={() => setProductFilter(filter.value)}>
                {filter.label}（{data.products.filter((p) => filter.value === 'all' || productType(p) === filter.value).length}）
              </button>
            ))}
          </div>
          <div id="shop-product-results">
            {visibleProducts.length === 0 ? (
              <p className="muted" role="status">{productFilter === 'all' ? '目前沒有上架的商品，之後再來看看。' : `目前沒有上架的${productFilter === 'physical' ? '實體商品' : '裝飾'}，之後再來看看。`}</p>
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

      {data && data.missions.length > 0 && (
        <section className="section" aria-labelledby="shop-missions">
          <h2 id="shop-missions" className="section-title">
            賺點數
          </h2>
          <MissionList missions={data.missions} />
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
