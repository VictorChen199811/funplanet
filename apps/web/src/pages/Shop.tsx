import {
  DECORATION_KIND_LABELS,
  POINT_SOURCE_LABELS,
  REDEMPTION_STATUS_LABELS,
  type PointLedgerEntry,
  type Redemption,
  type ShopOverview,
  type ShopProductView,
} from '@funplanet/shared';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { FormDialog } from '../components/FormDialog';
import { ErrorNote, Loading } from '../components/marks';
import { post } from '../lib/api';
import { useApp } from '../lib/app';
import { formatDateTime, formatPoints } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import { MissionsPanel } from './Missions';
import styles from './Shop.module.css';
import { PassHero, PassSectionHead, passLead, passTheme } from '../components/PlayerPass';

const isDecoration = (product: ShopProductView) => Boolean(product.avatarFrameId || product.customTitleId || product.rankingBarId);

/** 兌換後怎麼拿到：裝飾立即套用；組合包只有裝飾也一樣，有實體品項就到櫃台一次領取 */
function deliveryNote(product: ShopProductView): string {
  if (product.bundleItems) {
    const decorations = product.bundleItems.filter((i) => i.decoration).length;
    if (decorations === product.bundleItems.length) return '兌換後裡面的裝飾立即套用，無須到櫃台領取。';
    return decorations > 0 ? '兌換後裝飾立即套用，其他商品請持領取碼至櫃台一次領取。' : '兌換後請持領取碼至櫃台一次領取全部商品。';
  }
  return isDecoration(product) ? '兌換後立即套用，無須到櫃台領取。' : '兌換後請持領取碼至櫃台領取。';
}

function BundleContents({ product }: { product: ShopProductView }) {
  if (!product.bundleItems) return null;
  return (
    <ul className={styles.bundleItems} aria-label={`「${product.name}」內容`}>
      {product.bundleItems.map((i) => (
        <li key={i.productId}>
          {i.imageUrl ? <img src={i.imageUrl} alt="" loading="lazy" /> : <span className={styles.bundleBlank} aria-hidden="true" />}
          <span>{i.name}</span>
          <span className="num">×{i.quantity}</span>
        </li>
      ))}
    </ul>
  );
}

/** 商品卡上的分類標籤：後台設定的分類；萬一沒有就退回商品類型 */
function productTypeLabel(product: ShopProductView): string {
  if (product.categoryName) return product.categoryName;
  if (product.bundleItems) return '組合包';
  if (product.avatarFrameId) return DECORATION_KIND_LABELS.avatarFrame;
  if (product.customTitleId) return DECORATION_KIND_LABELS.customTitle;
  if (product.rankingBarId) return DECORATION_KIND_LABELS.rankingBar;
  return '實體商品';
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
  error,
  onRedeem,
  highlighted = false,
}: {
  product: ShopProductView;
  balance: number;
  signedIn: boolean;
  busy: boolean;
  error: string | null;
  onRedeem: (id: number) => Promise<boolean>;
  /** 從個人頁裝飾連過來的商品：捲到這裡並標示 */
  highlighted?: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const previewRef = useRef<HTMLDialogElement>(null);
  const reason = blocked(product, balance, signedIn);
  const decoration = isDecoration(product);
  return (
    <li id={`product-${product.id}`} className={styles.product} data-highlighted={highlighted ? '' : undefined}>
      <button type="button" className={`${styles.productImage} ${styles.productPreviewButton}${decoration ? ` ${styles.decorationImage}` : ''}`}
        aria-haspopup="dialog" aria-label={`預覽「${product.name}」`} onClick={() => previewRef.current?.showModal()}>
        {product.imageUrl ? <img src={product.imageUrl} alt="" loading="lazy" /> : <span className={styles.productBlank} aria-hidden="true" />}
        <span className={styles.previewHint}>點擊預覽</span>
      </button>
      <div className={styles.productBody}>
        <div className={styles.productHeading}>
          <span className={styles.productTags}>
            <span className={styles.productType}>{productTypeLabel(product)}</span>
            {product.bundleItems && product.categoryName && <span className={styles.productType}>組合包</span>}
          </span>
          <h3 className={styles.productName}><button type="button" className={styles.productNameButton} aria-haspopup="dialog" onClick={() => previewRef.current?.showModal()}>{product.name}</button></h3>
        </div>
        <p className={styles.cost}>
          <span className="num">{product.cost.toLocaleString('zh-TW')}</span> 點
        </p>
        <BundleContents product={product} />
        <p className={styles.productMeta}>{deliveryNote(product)}</p>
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
          ) : (
            <button type="button" className="btn btn-small" onClick={() => setConfirming(true)}>
              兌換
            </button>
          )}
        </div>
      </div>
      <FormDialog open={confirming} title="確認兌換" onClose={() => !busy && setConfirming(false)}>
        <form
          className="stack"
          onSubmit={async (event) => {
            event.preventDefault();
            if (await onRedeem(product.id)) setConfirming(false);
          }}
        >
          <p>
            要用 <span className="num">{product.cost.toLocaleString('zh-TW')}</span> 點兌換「{product.name}」嗎？
          </p>
          <p className="muted">
            兌換後剩 <span className="num">{(balance - product.cost).toLocaleString('zh-TW')}</span> 點。
            {product.bundleItems ? deliveryNote(product).replace(/^兌換後/, '') : decoration ? '裝飾會立即套用。' : '請持領取碼至櫃台領取。'}
          </p>
          <BundleContents product={product} />
          <p className={styles.irreversible} role="note">
            兌換送出後無法取消，點數也不會退回。
          </p>
          {error && <ErrorNote message={error} />}
          <div className="cluster">
            <button type="submit" className="btn" disabled={busy} data-autofocus="">
              {busy ? '兌換中…' : '確定兌換'}
            </button>
            <button type="button" className="btn btn-outline" disabled={busy} onClick={() => setConfirming(false)}>
              再想想
            </button>
          </div>
        </form>
      </FormDialog>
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
          <BundleContents product={product} />
          {product.description && <p>{product.description}</p>}
          <p className="muted">{deliveryNote(product)}</p>
          <form method="dialog" className={styles.viewerBar}><button type="submit" className="btn btn-small">關閉預覽</button></form>
        </div>
      </dialog>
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
  if (!data || rows.length === 0) return <p className="muted">還沒有點數紀錄。到「任務」頁籤看看怎麼賺點數。</p>;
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
  const [notice, setNotice] = useState<string | null>(null);
  const [ledgerKey, setLedgerKey] = useState(0);
  const [params, setParams] = useSearchParams();
  const data = shop.data;
  const requested = Number(params.get('category'));
  // 網址帶的分類不存在（例如已停用）就顯示全部
  const category = data?.categories.find((c) => c.id === requested) ?? null;
  const setCategory = (id: number | null) => {
    const next = new URLSearchParams(params);
    if (id === null) next.delete('category');
    else next.set('category', String(id));
    setParams(next, { replace: true });
  };
  const countOf = (id: number) => (data?.products ?? []).filter((p) => p.categoryId === id).length;
  const visibleProducts = (data?.products ?? []).filter((p) => category === null || p.categoryId === category.id);
  // ?product= 從個人頁的裝飾連過來：切到該商品的分類、捲過去並標示；商品已下架就照常顯示商城
  const linkedId = Number(params.get('product')) || null;
  const linked = data?.products.find((p) => p.id === linkedId) ?? null;
  useEffect(() => {
    if (!linked) return;
    if (linked.categoryId !== null && category?.id !== linked.categoryId) {
      const next = new URLSearchParams(params);
      next.set('category', String(linked.categoryId));
      setParams(next, { replace: true });
      return;
    }
    document.getElementById(`product-${linked.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [linked?.id, category?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const signedIn = Boolean(member && data?.signedIn);
  // 任務收在商城的「任務」頁籤；/missions 舊網址也會轉到這裡
  const asked = params.get('tab');
  const tab = asked === 'missions' || asked === 'history' ? asked : 'products';
  const openMissions = data?.missions.filter((m) => !m.completed).length ?? 0;

  const refresh = async () => {
    await Promise.all([shop.reload(), reloadMember()]);
    setLedgerKey((k) => k + 1);
  };

  const onRedeem = async (productId: number) => {
    setNotice(null);
    const r = await redeem.run(productId);
    if (!r) return false;
    setNotice(
      r.status === 'fulfilled'
        ? `已兌換「${r.productName}」，裝飾已立即套用。`
        : `已兌換「${r.productName}」。${r.bundleItems?.some((i) => i.decoration) ? '裡面的裝飾已立即套用；' : ''}領取碼放在「我的兌換券」，請到櫃台出示。`,
    );
    await refresh();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    return true;
  };

  const pending = data?.redemptions.filter((r) => r.status === 'pending') ?? [];
  const past = data?.redemptions.filter((r) => r.status !== 'pending') ?? [];

  return (
    <div className={`page ${passTheme}`} data-m1="">
      <PassHero eyebrow="FUNPLANET · 點數商城" word="Point" punch="Shop." label="點數商城" />
      <p className={passLead}>參加比賽、完成任務累積點數，兌換實體商品或個人裝飾。</p>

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
              <div className={styles.walletActions}>
                <Link to="/shop/claim" className="btn">
                  掃碼領點數
                </Link>
                <Link to="/vouchers" className="btn btn-outline">
                  我的兌換券
                  {pending.length > 0 && (
                    <span className={`${styles.voucherCount} num`} aria-label={`${pending.length} 張待領取`}>
                      {pending.length}
                    </span>
                  )}
                </Link>
              </div>
            </>
          ) : (
            <p>
              <Link to={`/account?next=${encodeURIComponent(tab === 'products' ? '/shop' : `/shop?tab=${tab}`)}`}>登入</Link>後可以查看自己的點數、兌換商品與掃描任務 QR code。
            </p>
          )}
        </section>
      )}

      <nav className={`tabs ${styles.shopTabs}`} aria-label="點數商城">
        <Link to="/shop" className="tab" aria-current={tab === 'products' ? 'page' : undefined}>
          商品
        </Link>
        <Link to="/shop?tab=missions" className="tab" aria-current={tab === 'missions' ? 'page' : undefined}>
          任務{openMissions > 0 && <span className="num">（{openMissions}）</span>}
        </Link>
        {signedIn && (
          <Link to="/shop?tab=history" className="tab" aria-current={tab === 'history' ? 'page' : undefined}>
            明細
          </Link>
        )}
      </nav>

      {tab === 'missions' && data && <MissionsPanel missions={data.missions} />}

      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {redeem.error && <ErrorNote message={redeem.error} />}

      {tab === 'products' && data && (
        <section className={`section ${styles.productsSection}`} aria-label="可兌換商品">
          {/* 上方「商品」頁籤已經說明這一區，不再重複一個大標題 */}
          {data.categories.length > 0 && (
            <div className={styles.productFilter}>
              <label className="field">
                <span className="field-label">商品分類</span>
                <select
                  className="select"
                  value={category ? String(category.id) : ''}
                  aria-controls="shop-product-results"
                  onChange={(e) => setCategory(e.target.value === '' ? null : Number(e.target.value))}
                >
                  <option value="">全部分類（{data.products.length}）</option>
                  {data.categories.map((c) => (
                    <option key={c.id} value={String(c.id)}>
                      {c.name}（{countOf(c.id)}）
                    </option>
                  ))}
                </select>
              </label>
              <p className={styles.productFilterCount} role="status" aria-live="polite">
                {category ? `「${category.name}」共 ${visibleProducts.length} 項` : `共 ${visibleProducts.length} 項商品`}
              </p>
            </div>
          )}
          <div id="shop-product-results">
            {visibleProducts.length === 0 ? (
              <p className="muted" role="status">{category === null ? '目前沒有上架的商品，之後再來看看。' : `「${category.name}」目前沒有上架的商品，之後再來看看。`}</p>
            ) : (
              <ul className={styles.products}>
                {visibleProducts.map((p) => (
                  <ProductCard key={p.id} product={p} balance={data.balance} signedIn={signedIn} busy={redeem.pending} error={redeem.error} onRedeem={onRedeem} highlighted={p.id === linked?.id} />
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      {tab === 'history' && data && !signedIn && (
        <p>
          <Link to="/account?next=%2Fshop%3Ftab%3Dhistory">登入</Link>後可以查看點數明細與兌換紀錄。
        </p>
      )}

      {tab === 'history' && signedIn && (
        <section className={`section ${styles.productsSection}`} aria-labelledby="shop-ledger">
          <PassSectionHead id="shop-ledger" en="Points" zh="點數明細" />
          <Ledger key={ledgerKey} />
        </section>
      )}

      {tab === 'history' && signedIn && past.length > 0 && (
        <section className="section" aria-labelledby="shop-history">
          <PassSectionHead id="shop-history" en="History" zh="兌換紀錄" />
          <ol className={styles.ledger}>
            {past.map((r) => (
              <li key={r.id} className={styles.ledgerRow}>
                <span className={styles.ledgerWhat}>
                  <span className={styles.ledgerSource}>{REDEMPTION_STATUS_LABELS[r.status]}</span>
                  {r.productName}
                </span>
                <span className="num">{r.issued ? '工作人員發送' : `${r.cost} 點`}</span>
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
