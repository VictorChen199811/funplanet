import {
  POINT_GRANT_ACTIVITIES,
  POINT_GRANT_ACTIVITY_LABELS,
  POINT_GRANT_RANGE_LABELS,
  POINT_GRANT_RANGES,
  type PointGrantActivity,
  type PointGrantBatch,
  type PointGrantFilter,
  type PointGrantPreview,
  type PointGrantRange,
} from '@funplanet/shared';
import { useState } from 'react';
import { ErrorNote, Loading } from '../components/marks';
import { post } from '../lib/api';
import { dateKey, formatDateTime } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import styles from './rewards.module.css';

const RANGE_HINTS: Record<PointGrantRange, string> = {
  all: '所有填完選手資料的會員（含小孩帳號），不看有沒有參與。',
  last_month: '從上個月的今天這個時間到現在。',
  last_7_days: '從 7 天前的這個時間到現在。',
  this_week: '從這週一 00:00 到現在。',
  day: '選定那一天 00:00 到 24:00。',
};

function describeFilter(f: PointGrantFilter): string {
  if (f.range === 'all') return POINT_GRANT_RANGE_LABELS.all;
  const when = f.range === 'day' ? f.date : POINT_GRANT_RANGE_LABELS[f.range];
  return `${when}有參與${f.activities.map((a) => POINT_GRANT_ACTIVITY_LABELS[a]).join('、')}`;
}

function period(p: { from: string | null; to: string | null }): string | null {
  if (!p.from || !p.to) return null;
  return `${formatDateTime(p.from)} – ${formatDateTime(p.to)}`;
}

export function PointGrants() {
  const [range, setRange] = useState<PointGrantRange>('last_7_days');
  const [date, setDate] = useState(dateKey());
  const [activities, setActivities] = useState<PointGrantActivity[]>([...POINT_GRANT_ACTIVITIES]);
  const [points, setPoints] = useState('');
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<PointGrantPreview | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const history = useResource<PointGrantBatch[]>('/staff/points/grants');

  const filter: PointGrantFilter = { range, date: range === 'day' ? date : null, activities: range === 'all' ? [] : activities };
  const check = useAction(() => post<PointGrantPreview>('/staff/points/grants/preview', filter));
  const send = useAction(() => post<PointGrantBatch>('/staff/points/grants', { filter, points: Number(points), reason }));

  // 條件一改，之前看的名單就不算數，要重新查看
  const changeFilter = (apply: () => void) => {
    apply();
    setPreview(null);
    setDone(null);
  };
  const amount = Number(points);
  const validPoints = Number.isInteger(amount) && amount > 0 && amount <= 10000;
  const count = preview?.recipients.length ?? 0;

  return (
    <>
      <section className={styles.panel} aria-labelledby="grant-title">
        <h2 id="grant-title" className="section-title">
          普發點數
        </h2>
        <p>一次發點數給一群會員。先查看名單確認人數，再發送；每位會員都會收到通知與推播，發出後不能撤回。</p>
        <form
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault();
            setDone(null);
            const p = await check.run();
            if (p) setPreview(p);
          }}
        >
          <fieldset className={styles.choiceGroup}>
            <legend className="field-label">發給誰</legend>
            <div className={styles.choices}>
              {POINT_GRANT_RANGES.map((r) => (
                <label key={r} className="check">
                  <input type="radio" name="grant-range" value={r} checked={range === r} onChange={() => changeFilter(() => setRange(r))} />
                  {r === 'all' ? POINT_GRANT_RANGE_LABELS[r] : `${POINT_GRANT_RANGE_LABELS[r]}有參與`}
                </label>
              ))}
            </div>
            <span className="field-hint">{RANGE_HINTS[range]}以台北時間計。</span>
          </fieldset>
          {range === 'day' && (
            <label className="field">
              <span className="field-label">日期</span>
              <input className="input" type="date" value={date} max={dateKey()} required onChange={(e) => changeFilter(() => setDate(e.target.value))} />
            </label>
          )}
          {range !== 'all' && (
            <fieldset className={styles.choiceGroup}>
              <legend className="field-label">參與的活動</legend>
              <div className={styles.choices}>
                {POINT_GRANT_ACTIVITIES.map((a) => (
                  <label key={a} className="check">
                    <input
                      type="checkbox"
                      checked={activities.includes(a)}
                      onChange={(e) => changeFilter(() => setActivities((list) => (e.target.checked ? [...list, a] : list.filter((x) => x !== a))))}
                    />
                    {POINT_GRANT_ACTIVITY_LABELS[a]}
                  </label>
                ))}
              </div>
              <span className="field-hint">有參與任一項就算。比賽要有報到，依賽事日期；一番賞、夾娃娃機依工作人員登記的時間（夾娃娃機的扣分紀錄不算）。</span>
            </fieldset>
          )}
          {/* 原因下面有說明文字，頂端對齊兩個欄位才會在同一條線上 */}
          <div className="cluster" style={{ alignItems: 'flex-start' }}>
            <label className="field">
              <span className="field-label">每人發幾點</span>
              <input className="input num" type="number" min={1} max={10000} value={points} required onChange={(e) => setPoints(e.target.value)} />
            </label>
            <label className="field" style={{ flex: '1 1 16rem' }}>
              <span className="field-label">原因</span>
              <input className="input" value={reason} maxLength={100} required placeholder="例如：週年慶感謝參與" onChange={(e) => setReason(e.target.value)} />
              <span className="field-hint">會出現在選手的通知與點數明細。</span>
            </label>
          </div>
          <div className="cluster">
            <button type="submit" className="btn btn-outline" disabled={check.pending || (range !== 'all' && activities.length === 0)}>
              查看名單
            </button>
          </div>
          {check.error && <ErrorNote message={check.error} />}
        </form>

        {preview && (
          <div className="stack" style={{ marginTop: 'var(--space-5)' }}>
            <p>
              <strong>{describeFilter(filter)}</strong>：共 <strong className="num">{count}</strong> 人
              {period(preview) && <span className="muted">（{period(preview)}）</span>}
            </p>
            {count > 0 && (
              <details>
                <summary>看名單</summary>
                <ul className={styles.pickList}>
                  {preview.recipients.map((r) => (
                    <li key={r.userId}>
                      {r.displayName}
                      <span className="muted num"> {r.memberNo}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {count > 0 && (
              <div className="cluster">
                <button
                  type="button"
                  className="btn"
                  disabled={send.pending || !validPoints || !reason.trim()}
                  onClick={async () => {
                    const batch = await send.run();
                    if (batch) {
                      setDone(`已發送：${batch.recipients} 人各 ${batch.points} 點，共 ${(batch.recipients * batch.points).toLocaleString('zh-TW')} 點。`);
                      setPreview(null);
                      void history.reload();
                    }
                  }}
                >
                  {validPoints ? `確認發送：${count} 人各 ${amount} 點，共 ${(count * amount).toLocaleString('zh-TW')} 點` : '請先填寫每人發幾點'}
                </button>
              </div>
            )}
            {send.error && <ErrorNote message={send.error} />}
          </div>
        )}
        {done && (
          <p className="notice" role="status" style={{ marginTop: 'var(--space-4)' }}>
            {done}
          </p>
        )}
      </section>

      <section className={styles.panel} aria-labelledby="grant-history">
        <h2 id="grant-history" className="section-title">
          普發紀錄
        </h2>
        {history.loading && !history.data && <Loading />}
        {history.error && <ErrorNote message={history.error} />}
        {history.data && history.data.length === 0 && <p className="muted">還沒有普發過點數。</p>}
        {history.data && history.data.length > 0 && (
          <div className="table-scroll table-stack">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">時間</th>
                  <th scope="col">對象</th>
                  <th scope="col">原因</th>
                  <th scope="col">每人</th>
                  <th scope="col">人數</th>
                  <th scope="col">操作</th>
                </tr>
              </thead>
              <tbody>
                {history.data.map((g) => (
                  <tr key={g.id}>
                    <td data-label="時間">{formatDateTime(g.createdAt)}</td>
                    <td data-label="對象">
                      {describeFilter(g.filter)}
                      {period(g) && <div className="muted">{period(g)}</div>}
                    </td>
                    <td data-label="原因">{g.reason}</td>
                    <td data-label="每人" className="num">
                      {g.points}
                    </td>
                    <td data-label="人數" className="num">
                      {g.recipients}
                    </td>
                    <td data-label="操作">{g.staffName}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
