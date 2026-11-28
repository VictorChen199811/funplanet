import { DECORATION_ORIGIN_KIND_LABELS, type DecorationOrigin, type DecorationOriginKind, type DecorationOrigins } from '@funplanet/shared';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useResource } from '../lib/hooks';
import { FormDialog } from './FormDialog';
import { Loading } from './marks';
import styles from './DecorationOrigin.module.css';

/** 一次查好頁面上所有裝飾的出處；鍵排序後當網址，順序不同也共用同一筆 */
export function useDecorationOrigins(keys: readonly string[]): DecorationOrigins {
  const unique = [...new Set(keys)].sort();
  const origins = useResource<DecorationOrigins>(unique.length ? `/dojo/decoration-origins?keys=${encodeURIComponent(unique.join(','))}` : null);
  return origins.data ?? {};
}

/** 出處對應的下一步 */
const ACTIONS: Record<DecorationOriginKind, string | null> = {
  shop: '到商城兌換',
  achievement: '看全部成就與解鎖條件',
  team: '看戰隊排名',
  season: '看戰隊排名',
  event: '查看這場賽事',
  limited: null,
};

export interface DecorationDetailTarget {
  /** 裝飾種類，例如頭像框 */
  slot: string;
  /** 查出處的鍵 */
  originKey: string;
  /** 出處還沒載入或找不到名稱時用的名字 */
  name: string;
  preview: ReactNode;
}

/**
 * 裝飾詳細資訊：點選裝飾後浮出，顯示大預覽、名稱與取得方式；
 * 商城買得到的直接開到商品，其他依出處連到賽事、稱號或戰隊排名。
 */
export function DecorationDetail({ target, origin, onClose }: { target: DecorationDetailTarget | null; origin: DecorationOrigin | undefined; onClose: () => void }) {
  const action = origin ? ACTIONS[origin.kind] : null;
  return (
    <FormDialog open={target !== null} title={origin?.name ?? target?.name ?? '裝飾'} onClose={onClose}>
      {target && (
        <div className={styles.detail}>
          <div className={styles.stage} aria-hidden="true">{target.preview}</div>
          <p className={styles.slot}>{target.slot}</p>
          <section className={styles.origin} aria-label="取得方式">
            {origin ? (
              <>
                <h3 className={styles.kind} data-kind={origin.kind}>{DECORATION_ORIGIN_KIND_LABELS[origin.kind]}</h3>
                <p className={styles.label}>{origin.label}</p>
              </>
            ) : <Loading label="正在查詢取得方式" />}
          </section>
          {origin?.href && action && (
            <Link className={origin.kind === 'shop' ? 'btn' : 'btn btn-outline'} to={origin.href} data-autofocus>
              {origin.kind === 'shop' ? `${action} · ${origin.label}` : action}
            </Link>
          )}
          <p className={styles.note}>依這個裝飾目前的取得方式顯示，不一定是持有者當初取得的方式。</p>
        </div>
      )}
    </FormDialog>
  );
}

/** 可點的列尾箭頭，提示點了會看到詳細資訊 */
export function DetailChevron() {
  return <span className={styles.chevron} aria-hidden="true" />;
}
