import { BET_STATUS_LABELS, type StaffEventBets, type StaffEventDetail } from '@funplanet/shared';
import { ErrorNote } from '../components/marks';
import { put } from '../lib/api';
import { useApp } from '../lib/app';
import { formatTime } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';

/** 只有管理員：開關這場的單場下注，並查看每一筆下注 */
export function EventBetting({ e }: { e: StaffEventDetail }) {
  const { config } = useApp();
  const res = useResource<StaffEventBets>(`/staff/events/${e.id}/bets`, { pollMs: e.state === 'running' ? 10000 : undefined });
  const save = useAction((enabled: boolean) => put<StaffEventBets>(`/staff/events/${e.id}/betting`, { enabled }));
  const data = res.data;
  if (!data) return res.error ? <ErrorNote message={res.error} onRetry={res.reload} /> : null;
  const ended = e.state === 'finished' || e.state === 'cancelled';
  if (data.bets.length === 0 && (ended || (!data.supported && !data.enabled))) return null;
  const staked = data.bets.reduce((sum, b) => sum + (b.status === 'refunded' ? 0 : b.amount), 0);

  return (
    <section className="section" aria-labelledby="event-betting">
      <h2 id="event-betting" className="section-title">
        單場下注
      </h2>
      <div className="stack">
        {!ended && (
          <div className="field">
            <label className="check">
              <input
                type="checkbox"
                checked={data.enabled}
                disabled={save.pending}
                onChange={async (ev) => {
                  const next = await save.run(ev.target.checked);
                  if (next) res.setData(next);
                }}
              />
              開放這場下注
            </label>
            <span className="field-hint">
              會員用商城點數猜單場勝方，裁判接手後截止，完賽時結算。關閉後不能再下注，已下注的照常結算。
              {!config.features.betting && '目前功能總開關關閉，會員看不到；請先到儀表板開啟「賽事下注」。'}
            </span>
          </div>
        )}
        {save.error && <ErrorNote message={save.error} />}
        {data.bets.length === 0 ? (
          <p className="muted">還沒有人下注。對戰組合確定後，會員才能在賽事頁下注。</p>
        ) : (
          <details>
            <summary>
              下注紀錄 <span className="num">{data.bets.length}</span> 筆，共 <span className="num">{staked.toLocaleString('zh-TW')}</span> 點（不含已退點）
            </summary>
            <div className="table-scroll table-stack">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">會員</th>
                    <th scope="col">對戰</th>
                    <th scope="col">押誰</th>
                    <th scope="col">點數</th>
                    <th scope="col">結果</th>
                    <th scope="col">時間</th>
                  </tr>
                </thead>
                <tbody>
                  {data.bets.map((b) => (
                    <tr key={b.id}>
                      <td data-label="會員">
                        {b.userName} <span className="muted num">{b.memberNo}</span>
                      </td>
                      <td data-label="對戰">
                        {b.player1} 對 {b.player2}
                      </td>
                      <td data-label="押誰">{b.pick}</td>
                      <td data-label="點數" className="num">
                        {b.amount}
                      </td>
                      <td data-label="結果">
                        {BET_STATUS_LABELS[b.status]}
                        {b.payout > 0 && <span className="num">，拿回 {b.payout} 點</span>}
                      </td>
                      <td data-label="時間" className="num">
                        {formatTime(b.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
      </div>
    </section>
  );
}
