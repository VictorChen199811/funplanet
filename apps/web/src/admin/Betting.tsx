import { canViewDashboard, DASHBOARD_PERIOD_LABELS, DASHBOARD_PERIODS, type BetLimits, type BettingSummary, type DashboardPeriod } from '@funplanet/shared';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { ErrorNote, Loading } from '../components/marks';
import { patch } from '../lib/api';
import { useApp } from '../lib/app';
import { formatDate } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import { Stat, num } from './Dashboard';
import styles from './Dashboard.module.css';
import { MemberLedger } from './MemberLedger';
import { useStaff } from './staff';

/** 下注上限：調整後只影響之後的下注 */
function BetLimitsForm({ limits, onSaved }: { limits: BetLimits; onSaved: (next: BetLimits) => void }) {
  const [match, setMatch] = useState(String(limits.betMatchLimit));
  const [daily, setDaily] = useState(String(limits.betDailyLimit));
  const save = useAction(() => patch<BetLimits>('/staff/features/bet-limits', { betMatchLimit: Number(match), betDailyLimit: Number(daily) }));
  const changed = Number(match) !== limits.betMatchLimit || Number(daily) !== limits.betDailyLimit;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const next = await save.run();
    if (next) onSaved(next);
  };
  return (
    <form className="stack" onSubmit={submit}>
      <div className="form-grid">
        <label className="field">
          <span className="field-label">每人每場最多投入（點）</span>
          <input className="input num" type="number" min={1} max={10000} required value={match} onChange={(e) => setMatch(e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">每人每天最多投入（點）</span>
          <input className="input num" type="number" min={1} max={10000} required value={daily} onChange={(e) => setDaily(e.target.value)} />
        </label>
      </div>
      {save.error && <ErrorNote message={save.error} />}
      <div className="cluster">
        <button type="submit" className="btn btn-outline" disabled={save.pending || !changed}>
          {save.pending ? '儲存中…' : '儲存投入上限'}
        </button>
      </div>
    </form>
  );
}

const MEMBERS_SHOWN = 10;

const signed = (n: number) => (n > 0 ? `+${num(n)}` : num(n));

function MemberTable({ members }: { members: BettingSummary['members'] }) {
  const [all, setAll] = useState(false);
  const [picked, setPicked] = useState<{ id: number; name: string } | null>(null);
  return (
    <>
      <div className="table-scroll table-stack">
        <table className="table" id="betting-members">
          <thead>
            <tr>
              <th scope="col">會員</th>
              <th scope="col">投入</th>
              <th scope="col">猜中</th>
              <th scope="col">獲得點數</th>
              <th scope="col">淨輸贏</th>
            </tr>
          </thead>
          <tbody>
            {(all ? members : members.slice(0, MEMBERS_SHOWN)).map((m) => (
              <tr key={m.id}>
                <td data-label="會員">
                  <span>
                    <button type="button" className="btn btn-outline btn-small" aria-haspopup="dialog" aria-label={`查看 ${m.name} 的點數異動紀錄`} onClick={() => setPicked(m)}>
                      {m.name}
                    </button>{' '}
                    <span className="muted num">{m.memberNo}</span>
                  </span>
                </td>
                <td data-label="投入" className="num">
                  {num(m.staked)} 點
                </td>
                <td data-label="猜中" className="num">
                  {m.won}/{m.settled} 筆
                </td>
                <td data-label="獲得點數" className="num">
                  {num(m.payout)}
                </td>
                <td data-label="淨輸贏" className="num">
                  {signed(m.net)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {members.length > MEMBERS_SHOWN && (
        <button type="button" className={`btn btn-outline btn-small ${styles.more}`} aria-expanded={all} aria-controls="betting-members" onClick={() => setAll(!all)}>
          {all ? '收合' : `顯示全部 ${num(members.length)} 人`}
        </button>
      )}
      <p className={styles.incomeNote}>依淨輸贏排序。淨輸贏是獲得點數減去已結算的投入點數，等待結算的不算。點會員名稱可以查看點數異動紀錄。</p>
      <MemberLedger member={picked} onClose={() => setPicked(null)} />
    </>
  );
}

function EventTable({ events }: { events: BettingSummary['events'] }) {
  return (
    <div className="table-scroll table-stack">
      <table className="table">
        <thead>
          <tr>
            <th scope="col">賽事</th>
            <th scope="col">日期</th>
            <th scope="col">人數</th>
            <th scope="col">投入</th>
            <th scope="col">獲得點數</th>
            <th scope="col">等待結算</th>
          </tr>
        </thead>
        <tbody>
          {events.map((e) => (
            <tr key={e.id}>
              <td data-label="賽事">
                <Link to={`/admin/events/${e.id}`}>{e.name}</Link>
              </td>
              <td data-label="日期" className="num">
                {formatDate(e.startsAt)}
              </td>
              <td data-label="人數" className="num">
                {num(e.bettors)}
              </td>
              <td data-label="投入" className="num">
                {num(e.staked)} 點
              </td>
              <td data-label="獲得點數" className="num">
                {num(e.payout)}
              </td>
              <td data-label="等待結算" className="num">
                {num(e.open)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Summary() {
  const [period, setPeriod] = useState<DashboardPeriod>('month');
  const res = useResource<BettingSummary>(`/staff/bets/summary?period=${period}`);
  // 切換期間時先保留舊數字；標題跟著資料走
  const d = res.data;
  return (
    <section className="section" aria-labelledby="betting-summary">
      <div className={styles.statsHead}>
        <h2 id="betting-summary" className="section-title">
          猜誰贏統計
        </h2>
        <select className={`select ${styles.period}`} aria-label="統計期間" value={period} onChange={(e) => setPeriod(e.target.value as DashboardPeriod)}>
          {DASHBOARD_PERIODS.map((p) => (
            <option key={p} value={p}>
              {DASHBOARD_PERIOD_LABELS[p]}
            </option>
          ))}
        </select>
      </div>
      {res.loading && !d && <Loading label="正在載入猜誰贏統計" />}
      {res.error && <ErrorNote message={res.error} onRetry={res.reload} />}
      {d && (
        <>
          <p className="muted">
            {d.seasonName ?? DASHBOARD_PERIOD_LABELS[d.period]}：{formatDate(d.from)}
            {d.period !== 'today' && ` – ${formatDate(new Date(new Date(d.to).getTime() - 1).toISOString())}`}
            ，依送出時間計算
          </p>
          <ul className={styles.stats}>
            <Stat label="投入總額" value={num(d.staked)} note={`${num(d.count)} 筆，不含已退點`} />
            <Stat label="會員獲得點數" value={num(d.payout)} note="猜中拿回，含本金" />
            <Stat label="猜中淨賺" value={num(d.profit)} note="拿回扣掉本金" />
            <Stat label="等待結算" value={num(d.open)} note="完賽時結算" />
            <Stat label="已退點" value={num(d.refunded)} note="對戰變更、沒上場或取消" />
            <Stat label="參加人數" value={num(d.bettors)} note="每人只算一次" />
          </ul>
          <p className={styles.incomeNote}>
            店家淨輸贏 <strong className="num">{signed(d.staked - d.open - d.payout)}</strong> 點，是已結算的投入點數減去會員拿回的點數。
          </p>
          <h3 className={styles.groupTitle}>會員</h3>
          {d.members.length === 0 ? <p className="muted">這段期間還沒有人參加猜誰贏。</p> : <MemberTable members={d.members} />}
          <h3 className={styles.groupTitle}>賽事</h3>
          {d.events.length === 0 ? <p className="muted">這段期間沒有賽事有人參加猜誰贏。</p> : <EventTable events={d.events} />}
        </>
      )}
    </section>
  );
}

/** 商城的「下注」頁籤：下注上限與統計，所有管理員都看得到；總開關在儀表板，只有 admin 帳號能切換 */
export function Betting() {
  const { config } = useApp();
  const { me } = useStaff();
  const flags = useResource<BetLimits>('/staff/features/bet-limits');
  return (
    <>
      <section className="section" aria-labelledby="betting-limits">
        <h2 id="betting-limits" className="section-title">
          投入上限
        </h2>
        {!config.features.betting && (
          <p className="notice">
            {canViewDashboard(me) ? (
              <>
                猜誰贏目前沒有開放，請到<Link to="/admin/dashboard">儀表板</Link>開啟。
              </>
            ) : (
              '猜誰贏目前沒有開放，請洽站長開啟。'
            )}
          </p>
        )}
        {flags.loading && !flags.data && <Loading label="正在載入投入上限" />}
        {flags.error && !flags.data && <ErrorNote message={flags.error} onRetry={flags.reload} />}
        {flags.data && <BetLimitsForm limits={flags.data} onSaved={flags.setData} />}
      </section>
      <Summary />
    </>
  );
}
