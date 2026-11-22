import { DASHBOARD_PERIOD_LABELS, DASHBOARD_PERIODS, type Dashboard as DashboardData, type DashboardPeriod } from '@funplanet/shared';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ErrorNote, Loading } from '../components/marks';
import { formatDate, formatDateTime, formatDay, formatTime } from '../lib/format';
import { useResource } from '../lib/hooks';
import styles from './Dashboard.module.css';

const num = (n: number) => n.toLocaleString('zh-TW');

function percent(part: number, whole: number) {
  return whole === 0 ? '—' : `${Math.round((part / whole) * 100)}%`;
}

function daysSince(iso: string) {
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400000));
}

function Stat({ label, value, note, to }: { label: string; value: string; note?: string; to?: string }) {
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
          <Link to={to} className="btn-link">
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

export function Dashboard() {
  const [period, setPeriod] = useState<DashboardPeriod>('month');
  const res = useResource<DashboardData>(`/staff/dashboard?period=${period}`);
  // 切換期間時先保留舊數字，避免整頁閃一下
  const d = res.data;
  const label = d?.seasonName ?? DASHBOARD_PERIOD_LABELS[period];

  return (
    <div className="page-wide">
      <h1 className="page-title">儀表板</h1>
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
              <div className="tabs" role="tablist" aria-label="統計期間">
                {DASHBOARD_PERIODS.map((p) => (
                  <button key={p} type="button" role="tab" className="tab" aria-selected={period === p} onClick={() => setPeriod(p)}>
                    {DASHBOARD_PERIOD_LABELS[p]}
                  </button>
                ))}
              </div>
            </div>
            <p className="muted">
              {label}：{formatDate(d.from)} – {formatDate(new Date(new Date(d.to).getTime() - 1).toISOString())}
            </p>

            <h3 className={styles.groupTitle}>賽事</h3>
            <ul className={styles.stats}>
              <Stat label="完賽場次" value={num(d.events.held)} />
              <Stat label="報名人次" value={num(d.events.registered)} note="正取＋未到" />
              <Stat label="報到人次" value={num(d.events.checkedIn)} />
              <Stat
                label="報到率"
                value={percent(d.events.checkedIn, d.events.registered)}
                note={d.events.registered > 0 ? `${num(d.events.registered - d.events.checkedIn)} 人未到` : undefined}
              />
            </ul>

            <h3 className={styles.groupTitle}>會員</h3>
            <ul className={styles.stats}>
              <Stat label="會員總數" value={num(d.members.total)} to="/admin/members" />
              <Stat label={`${label}新增`} value={num(d.members.joined)} />
              <Stat label="活躍會員" value={num(d.members.active30)} note="近 30 天有報到" />
            </ul>

            <h3 className={styles.groupTitle}>點數</h3>
            <ul className={styles.stats}>
              <Stat label="流通中點數" value={num(d.points.outstanding)} note="選手目前餘額加總" to="/admin/shop/ledger" />
              <Stat label={`${label}發出`} value={num(d.points.issued)} />
              <Stat label={`${label}兌換`} value={num(d.points.redeemed)} note="已扣除退回" />
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
