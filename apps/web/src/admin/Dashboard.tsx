import { DASHBOARD_PERIOD_LABELS, DASHBOARD_PERIODS, type Dashboard as DashboardData, type DashboardPeriod } from '@funplanet/shared';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ErrorNote, Loading } from '../components/marks';
import { formatDate, formatDateTime, formatDay, formatTime } from '../lib/format';
import { useResource } from '../lib/hooks';
import styles from './Dashboard.module.css';
import { TrendChart } from './TrendChart';
import { FeatureSettings } from './Features';

export const num = (n: number) => n.toLocaleString('zh-TW');

function percent(part: number, whole: number) {
  return whole === 0 ? '—' : `${Math.round((part / whole) * 100)}%`;
}

function daysSince(iso: string) {
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400000));
}

export function Stat({ label, value, note, to }: { label: string; value: string; note?: string; to?: string }) {
  const body = (
    <>
      <span className={styles.statLabel}>{label}</span>
      <span className={styles.statValue}>{value}</span>
      {note && <span className={styles.statNote}>{note}</span>}
    </>
  );
  return (
    <li className={styles.stat}>
      {to ? (
        <Link to={to} className={`${styles.statBody} ${styles.statLink}`}>
          {body}
        </Link>
      ) : (
        <div className={styles.statBody}>{body}</div>
      )}
    </li>
  );
}

function TodoGroup({ title, to, children }: { title: string; to?: string; children: ReactNode }) {
  return (
    <li className={styles.todo}>
      <div className={styles.todoHead}>
        <span className={styles.todoTitle}>{title}</span>
        {to && (
          <Link to={to} className="btn btn-outline btn-small">
            前往處理
          </Link>
        )}
      </div>
      {children}
    </li>
  );
}

function Todo({ todo }: { todo: DashboardData['todo'] }) {
  const items: ReactNode[] = [];
  if (todo.pendingRedemptions > 0) {
    const oldest = todo.oldestPendingRedemptionAt;
    items.push(
      <TodoGroup key="redemptions" title={`${todo.pendingRedemptions} 筆兌換待領取`} to="/admin/shop/redemptions">
        {oldest && <p className={styles.todoNote}>最早一筆是 {formatDate(oldest)}，已等 {daysSince(oldest)} 天</p>}
      </TodoGroup>,
    );
  }
  if (todo.unfinalized.length > 0) {
    items.push(
      <TodoGroup key="unfinalized" title={`${todo.unfinalized.length} 場完賽還沒結算`}>
        <p className={styles.todoNote}>結算後才會發積分與點數</p>
        <ul className={styles.todoList}>
          {todo.unfinalized.map((e) => (
            <li key={e.id}>
              <Link to={`/admin/events/${e.id}`}>{e.name}</Link>
              <span className="muted">{formatDate(e.startsAt)}</span>
            </li>
          ))}
        </ul>
      </TodoGroup>,
    );
  }
  if (todo.draftsSoon.length > 0) {
    items.push(
      <TodoGroup key="drafts" title={`${todo.draftsSoon.length} 場快開賽但還是草稿`}>
        <ul className={styles.todoList}>
          {todo.draftsSoon.map((e) => (
            <li key={e.id}>
              <Link to={`/admin/events/${e.id}`}>{e.name}</Link>
              <span className="muted">
                {formatDay(e.startsAt)} {formatTime(e.startsAt)}
              </span>
            </li>
          ))}
        </ul>
      </TodoGroup>,
    );
  }
  if (todo.registration.length > 0) {
    items.push(
      <TodoGroup key="registration" title={`${todo.registration.length} 場報名快額滿或快截止`}>
        <ul className={styles.todoList}>
          {todo.registration.map((e) => (
            <li key={e.id}>
              <Link to={`/admin/events/${e.id}`}>{e.name}</Link>
              <span className="muted">
                {e.confirmed}/{e.capacity} 人{e.registrationClosesAt && `，${formatDateTime(e.registrationClosesAt)} 截止`}
              </span>
            </li>
          ))}
        </ul>
      </TodoGroup>,
    );
  }
  if (todo.lowStock.length > 0) {
    items.push(
      <TodoGroup key="stock" title={`${todo.lowStock.length} 項商品庫存偏低`} to="/admin/shop/products">
        <ul className={styles.todoList}>
          {todo.lowStock.map((p) => (
            <li key={p.id}>
              <span>{p.name}</span>
              <span className={p.stock === 0 ? styles.alert : 'muted'}>{p.stock === 0 ? '已售完' : `剩 ${p.stock} 件`}</span>
            </li>
          ))}
        </ul>
      </TodoGroup>,
    );
  }

  return (
    <section className="section" aria-labelledby="dash-todo">
      <h2 id="dash-todo" className="section-title">
        待處理
      </h2>
      {items.length === 0 ? <p className="muted">目前沒有需要處理的事。</p> : <ul className={styles.todos}>{items}</ul>}
    </section>
  );
}

const SPENDERS_SHOWN = 10;

function Spenders({ spenders }: { spenders: DashboardData['points']['spenders'] }) {
  const [all, setAll] = useState(false);
  if (spenders.length === 0) return <p className="muted">這段期間沒有會員花費點數。</p>;
  return (
    <>
      <ol id="dash-spenders" className={styles.ranked}>
        {(all ? spenders : spenders.slice(0, SPENDERS_SHOWN)).map((m) => (
          <li key={m.id}>
            <span className={styles.rankedName}>
              {m.name} <span className={styles.rankedMemberNo}>{m.memberNo}</span>
            </span>
            <span className={styles.rankedCount}>{num(m.points)} 點</span>
          </li>
        ))}
      </ol>
      {spenders.length > SPENDERS_SHOWN && (
        <button type="button" className={`btn btn-outline btn-small ${styles.more}`} aria-expanded={all} aria-controls="dash-spenders" onClick={() => setAll(!all)}>
          {all ? '收合' : `顯示全部 ${num(spenders.length)} 人`}
        </button>
      )}
      {spenders.some((m) => m.points < 0) && <p className={styles.incomeNote}>負數代表這段期間退回的點數比兌換的多。</p>}
    </>
  );
}

export function Dashboard() {
  const [period, setPeriod] = useState<DashboardPeriod>('month');
  const res = useResource<DashboardData>(`/staff/dashboard?period=${period}`);
  // 切換期間時先保留舊數字，避免整頁閃一下
  const d = res.data;
  // 跟著資料走，載入新期間時才不會拿舊數字配新標題
  const label = d?.seasonName ?? DASHBOARD_PERIOD_LABELS[d?.period ?? period];

  return (
    <div className="page-wide">
      <h1 className="page-title">儀表板</h1>
      <FeatureSettings />
      {res.loading && !d && <Loading label="正在載入儀表板" />}
      {res.error && <ErrorNote message={res.error} onRetry={res.reload} />}

      {d && (
        <>
          {!d.ledger.ok && (
            <p className={styles.ledgerBad} role="alert">
              點數帳本驗證發現 {d.ledger.problems} 個問題。<Link to="/admin/shop/ledger">查看帳本</Link>
            </p>
          )}

          <Todo todo={d.todo} />

          <section className="section" aria-labelledby="dash-stats">
            <div className={styles.statsHead}>
              <h2 id="dash-stats" className="section-title">
                經營概況
              </h2>
              <select
                className={`select ${styles.period}`}
                aria-label="統計期間"
                value={period}
                onChange={(e) => setPeriod(e.target.value as DashboardPeriod)}
              >
                {DASHBOARD_PERIODS.map((p) => (
                  <option key={p} value={p}>
                    {DASHBOARD_PERIOD_LABELS[p]}
                  </option>
                ))}
              </select>
            </div>
            <p className="muted">
              {label}：{formatDate(d.from)}
              {d.period !== 'today' && ` – ${formatDate(new Date(new Date(d.to).getTime() - 1).toISOString())}`}
            </p>

            <h3 className={styles.groupTitle}>趨勢</h3>
            <TrendChart trend={d.trend} />

            <h3 className={styles.groupTitle}>賽事</h3>
            <ul className={styles.stats}>
              <Stat label="完賽場次" value={num(d.events.held)} />
              <Stat label="報名人數" value={num(d.events.registeredPeople)} note="同場買命只算一次" />
              <Stat label="報名人次" value={num(d.events.registered)} note={`含買命 ${num(d.events.registered - d.events.registeredPeople)} 次`} />
              <Stat
                label="報到率"
                value={percent(d.events.checkedInPeople, d.events.registeredPeople)}
                note={d.events.registeredPeople > 0 ? `${num(d.events.registeredPeople - d.events.checkedInPeople)} 人未到` : undefined}
              />
              <Stat label="報到人數" value={num(d.events.checkedInPeople)} note="同場買命只算一次" />
              <Stat
                label="報到人次"
                value={num(d.events.checkedIn)}
                note={`含買命 ${num(d.events.checkedIn - d.events.checkedInPeople)} 次`}
              />
            </ul>

            <h3 className={styles.groupTitle}>收入（元）</h3>
            <ul className={styles.stats}>
              <Stat label={`${label}收入`} value={num(d.income.entryFees + d.income.ichiban)} note="報名費＋一番賞" />
              <Stat label="報名費" value={num(d.income.entryFees)} note={`完賽場次報到 ${num(d.income.paidEntries)} 筆`} />
              <Stat label="一番賞" value={num(d.income.ichiban)} note={`${num(d.income.ichibanDraws)} 抽`} />
            </ul>
            <p className={styles.incomeNote}>依報到與一番賞登記推算，不是實際收款紀錄。</p>

            <h3 className={styles.groupTitle}>會員</h3>
            <ul className={styles.stats}>
              <Stat label="會員總數" value={num(d.members.total)} to="/admin/members" />
              <Stat label={`${label}新增`} value={num(d.members.joined)} />
              <Stat label={`${label}參賽`} value={num(d.members.participants)} note="完賽場次，每人只算一次" />
              <Stat label="活躍會員" value={num(d.members.active30)} note="近 30 天有報到" />
            </ul>

            <h3 className={styles.groupTitle}>點數</h3>
            <ul className={styles.stats}>
              <Stat label="流通中點數" value={num(d.points.outstanding)} note="選手目前餘額加總" to="/admin/shop/ledger" />
              <Stat label={`${label}發出`} value={num(d.points.issued)} />
              <Stat label={`${label}兌換`} value={num(d.points.redeemed)} note="已扣除退回" />
            </ul>
            <h4 className={styles.listTitle}>熱門商品</h4>
            {d.points.topProducts.length === 0 ? (
              <p className="muted">這段期間還沒有人兌換商品。</p>
            ) : (
              <ol className={styles.ranked}>
                {d.points.topProducts.map((p) => (
                  <li key={p.id}>
                    <span className={styles.rankedName}>{p.name}</span>
                    <span className={styles.rankedCount}>{num(p.count)} 次</span>
                    <span className={styles.rankedNote}>共 {num(p.points)} 點</span>
                  </li>
                ))}
              </ol>
            )}
            <h4 className={styles.listTitle}>{label}會員花費點數（已扣除退回）</h4>
            <Spenders key={d.period} spenders={d.points.spenders} />
          </section>
        </>
      )}
    </div>
  );
}
