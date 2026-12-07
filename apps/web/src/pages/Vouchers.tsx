import { REDEMPTION_STATUS_LABELS, formatBundleItems, type Redemption } from '@funplanet/shared';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { FormDialog } from '../components/FormDialog';
import { ErrorNote, Loading } from '../components/marks';
import { useApp } from '../lib/app';
import { formatDateTime } from '../lib/format';
import { useResource } from '../lib/hooks';
import shop from './Shop.module.css';
import styles from './Vouchers.module.css';
import { PassHero, PassSectionHead, passLead, passTheme } from '../components/PlayerPass';

function origin(r: Redemption) {
  return r.issued ? '工作人員發送' : `${r.cost.toLocaleString('zh-TW')} 點兌換`;
}

/** 待領取的兌換券詳細資訊：出示領取碼給櫃台掃描 */
function VoucherDetail({ voucher, onClose }: { voucher: Redemption | null; onClose: () => void }) {
  const bundles = useApp().config.features.shopBundles;
  return (
    <FormDialog open={voucher !== null} title={voucher?.productName ?? '兌換券'} onClose={onClose}>
      {voucher && (
        <div className={styles.detail}>
          {voucher.status === 'pending' ? (
            <>
              <img className={styles.qr} src={`/api/members/redemptions/${voucher.id}/qr`} alt={`「${voucher.productName}」的領取碼`} />
              <p>到櫃台出示這個領取碼，工作人員掃描後交付商品。</p>
            </>
          ) : (
            <p className={voucher.status === 'fulfilled' ? styles.handed : styles.voided} role="status">
              {voucher.status === 'fulfilled'
                ? `已領取　${formatDateTime(voucher.fulfilledAt!)}`
                : `已取消${voucher.cancelReason ? `：${voucher.cancelReason}` : ''}`}
            </p>
          )}
          <dl className={styles.facts}>
            {bundles && voucher.bundleItems && (
              <>
                <dt>組合包內容</dt>
                <dd>{formatBundleItems(voucher.bundleItems)}</dd>
              </>
            )}
            <dt>來源</dt>
            <dd>{origin(voucher)}</dd>
            {voucher.issued && voucher.issueNote && (
              <>
                <dt>原因</dt>
                <dd>{voucher.issueNote}</dd>
              </>
            )}
            <dt>取得時間</dt>
            <dd className="num">{formatDateTime(voucher.createdAt)}</dd>
            <dt>單號</dt>
            <dd className="num">#{voucher.id}</dd>
          </dl>
          <button type="button" className="btn btn-outline" data-autofocus="" onClick={onClose}>
            關閉
          </button>
        </div>
      )}
    </FormDialog>
  );
}

export function VouchersPage() {
  const { config, member, memberLoading } = useApp();
  const [openId, setOpenId] = useState<number | null>(null);
  const [hasPending, setHasPending] = useState(false);
  // 打開領取碼時頻繁更新，櫃台掃描交付後畫面立刻變成「已領取」；其餘時間有待領取的券才慢慢更新
  const list = useResource<Redemption[]>(member ? `/members/vouchers?u=${member.id}` : null, {
    pollMs: openId !== null ? 3000 : hasPending ? 20000 : undefined,
  });
  const open = list.data?.find((r) => r.id === openId) ?? null;
  const pendingCount = list.data?.filter((r) => r.status === 'pending').length ?? 0;
  if (hasPending !== pendingCount > 0) setHasPending(pendingCount > 0);
  const openStatus = open?.status;
  const seen = useRef(openStatus);
  useEffect(() => {
    if (seen.current === 'pending' && openStatus === 'fulfilled') navigator.vibrate?.(80);
    seen.current = openStatus;
  }, [openStatus]);

  if (memberLoading) return <Loading label="正在載入" />;
  if (!member) {
    return (
      <div className={`page ${passTheme}`} data-m1="">
        <PassHero eyebrow="FUNPLANET · 兌換券" word="My" punch="Ticket." title="我的兌換券" />
        <p>
          <Link to="/account?next=/vouchers">登入</Link>後可以查看在商城兌換、或工作人員發送給你的兌換券。
        </p>
      </div>
    );
  }

  const all = list.data ?? [];
  const pending = all.filter((r) => r.status === 'pending');
  const past = all.filter((r) => r.status !== 'pending');

  return (
    <div className={`page ${passTheme}`} data-m1="">
      <PassHero eyebrow="FUNPLANET · 兌換券" word="My" punch="Ticket." title="我的兌換券" />
      <p className={passLead}>在點數商城兌換的實體商品，以及工作人員發送給你的兌換券，都放在這裡。到櫃台出示領取碼即可領取。</p>

      {list.loading && !list.data && <Loading label="正在載入兌換券" />}
      {list.error && <ErrorNote message={list.error} onRetry={list.reload} />}

      {list.data && (
        <section className="section" aria-labelledby="vouchers-pending">
          <PassSectionHead
            id="vouchers-pending"
            en="Ready"
            zh={<>待領取{pending.length > 0 && <span className="num">　{pending.length}</span>}</>}
          />
          {pending.length === 0 ? (
            <p className="muted">
              目前沒有待領取的兌換券。<Link to="/shop">去點數商城看看</Link>
            </p>
          ) : (
            <ul className={styles.list}>
              {pending.map((r) => (
                <li key={r.id}>
                  <button type="button" className={styles.row} aria-haspopup="dialog" onClick={() => setOpenId(r.id)}>
                    <span className={styles.rowName}>{r.productName}</span>
                    <span className={`muted ${styles.rowMeta}`}>
                      {config.features.shopBundles && r.bundleItems && <>{formatBundleItems(r.bundleItems)}<br /></>}
                      {origin(r)}　<span className="num">{formatDateTime(r.createdAt)}</span>
                    </span>
                    <span className={styles.rowOpen}>領取碼 ›</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {past.length > 0 && (
        <section className="section" aria-labelledby="vouchers-history">
          <PassSectionHead id="vouchers-history" en="History" zh="已使用與已取消" />
          <ol className={shop.ledger}>
            {past.map((r) => (
              <li key={r.id} className={shop.ledgerRow}>
                <span className={shop.ledgerWhat}>
                  <span className={shop.ledgerSource}>{REDEMPTION_STATUS_LABELS[r.status]}</span>
                  {r.productName}
                </span>
                <span className="muted">{origin(r)}</span>
                <span className={`muted ${shop.ledgerWhen}`}>
                  {formatDateTime(r.fulfilledAt ?? r.cancelledAt ?? r.createdAt)}
                  {r.status === 'cancelled' && r.cancelReason ? `　${r.cancelReason}` : ''}
                </span>
              </li>
            ))}
          </ol>
        </section>
      )}

      <VoucherDetail voucher={open} onClose={() => setOpenId(null)} />
    </div>
  );
}
