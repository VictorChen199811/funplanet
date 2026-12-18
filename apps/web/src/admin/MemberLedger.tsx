import { POINT_SOURCE_LABELS } from '@funplanet/shared';
import { useRef, useState } from 'react';
import { FormDialog } from '../components/FormDialog';
import { ErrorNote, Loading } from '../components/marks';
import { formatDateTime, formatPoints } from '../lib/format';
import { useResource } from '../lib/hooks';
import { describeLedger, type LedgerPage } from './PointLedger';
import styles from './rewards.module.css';

function Entries({ userId }: { userId: number }) {
  const [page, setPage] = useState(1);
  const top = useRef<HTMLDivElement>(null);
  const list = useResource<LedgerPage>(`/staff/points/ledger?userId=${userId}&page=${page}`);
  const data = list.data;
  const turn = (next: number) => {
    setPage(next);
    top.current?.closest('dialog')?.scrollTo({ top: 0 });
  };

  return (
    <div ref={top}>
      {list.loading && !data && <Loading label="正在載入點數異動紀錄" />}
      {list.error && <ErrorNote message={list.error} onRetry={list.reload} />}
      {data && data.items.length === 0 && <p className="muted">這位會員還沒有點數異動。</p>}
      {data && data.items.length > 0 && (
        <div className="table-scroll table-stack">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">時間</th>
                <th scope="col">來源</th>
                <th scope="col">內容</th>
                <th scope="col">異動</th>
                <th scope="col">餘額</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((r) => (
                <tr key={r.id}>
                  <td data-label="時間" className="num">
                    {formatDateTime(r.createdAt)}
                  </td>
                  <td data-label="來源">
                    {POINT_SOURCE_LABELS[r.source]}
                    {r.wallet === 'bonus' && <div className="muted">獎勵點數</div>}
                  </td>
                  <td data-label="內容">
                    <div>{describeLedger(r)}</div>
                  </td>
                  <td data-label="異動" className={`num ${r.delta > 0 ? styles.plus : styles.minus}`}>
                    {formatPoints(r.delta)}
                  </td>
                  <td data-label="餘額" className="num">
                    {r.balanceAfter}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && data.total > data.pageSize && (
        <div className={styles.pager}>
          <button type="button" className="btn btn-outline btn-small" disabled={page <= 1 || list.loading} onClick={() => turn(page - 1)}>
            上一頁
          </button>
          <p className="muted num">
            第 {data.page}／{Math.ceil(data.total / data.pageSize)} 頁，共 {data.total.toLocaleString('zh-TW')} 筆
          </p>
          <button type="button" className="btn btn-outline btn-small" disabled={page * data.pageSize >= data.total || list.loading} onClick={() => turn(page + 1)}>
            下一頁
          </button>
        </div>
      )}
    </div>
  );
}

/** 一位會員的全部點數異動，由新到舊；member 是 null 時關閉 */
export function MemberLedger({ member, onClose }: { member: { id: number; name: string } | null; onClose: () => void }) {
  return (
    <FormDialog open={member !== null} wide title={member ? `${member.name} 的點數異動紀錄` : '點數異動紀錄'} onClose={onClose}>
      {member && <Entries key={member.id} userId={member.id} />}
    </FormDialog>
  );
}
