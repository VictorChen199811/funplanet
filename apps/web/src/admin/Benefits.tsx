import {
  BENEFIT_ACTIVITIES,
  BENEFIT_ACTIVITY_LABELS,
  BENEFIT_RANGE_LABELS,
  BENEFIT_RANGES,
  DECORATION_KIND_LABELS,
  type AvatarFrameConfig,
  type BenefitActivity,
  type BenefitDecorationRef,
  type BenefitFilter,
  type BenefitGrant,
  type BenefitPreview,
  type BenefitRange,
  type CustomTitleConfig,
  type DecorationKind,
  type RankingBarConfig,
} from '@funplanet/shared';
import { useState } from 'react';
import { ErrorNote, Loading } from '../components/marks';
import { post } from '../lib/api';
import { dateKey, formatDateTime } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import styles from './rewards.module.css';

const RANGE_HINTS: Record<BenefitRange, string> = {
  all: '所有填完選手資料的會員（含小孩帳號），不看有沒有參與。',
  last_month: '從上個月的今天這個時間到現在。',
  last_7_days: '從 7 天前的這個時間到現在。',
  this_week: '從這週一 00:00 到現在。',
  day: '選定那一天 00:00 到 24:00。',
};

/** 發送後回傳的紀錄 */
interface SavedGrant {
  points: number;
  decorationKind: DecorationKind | null;
  decorationName: string | null;
  recipients: number;
  decorationRecipients: number;
}

interface DecorationChoice {
  value: string;
  ref: BenefitDecorationRef;
  label: string;
  staticUrl: string;
}

function describeFilter(f: BenefitFilter): string {
  if (f.range === 'all') return BENEFIT_RANGE_LABELS.all;
  const when = f.range === 'day' ? f.date : BENEFIT_RANGE_LABELS[f.range];
  return `${when}有參與${f.activities.map((a) => BENEFIT_ACTIVITY_LABELS[a]).join('、')}`;
}

function describeItems(points: number, decoration: { kind: DecorationKind; name: string } | null): string {
  return [...(points > 0 ? [`${points.toLocaleString('zh-TW')} 點`] : []), ...(decoration ? [`${DECORATION_KIND_LABELS[decoration.kind]}「${decoration.name}」`] : [])].join('＋');
}

function period(p: { from: string | null; to: string | null }): string | null {
  if (!p.from || !p.to) return null;
  return `${formatDateTime(p.from)} – ${formatDateTime(p.to)}`;
}

export function Benefits() {
  const [range, setRange] = useState<BenefitRange>('last_7_days');
  const [date, setDate] = useState(dateKey());
  const [activities, setActivities] = useState<BenefitActivity[]>([...BENEFIT_ACTIVITIES]);
  const [points, setPoints] = useState('');
  const [decorationValue, setDecorationValue] = useState('');
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<BenefitPreview | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const history = useResource<BenefitGrant[]>('/staff/benefits');
  const decorations = useResource<{ frames: AvatarFrameConfig[]; titles: CustomTitleConfig[]; bars: RankingBarConfig[] }>('/staff/product-decorations');

  const choices: DecorationChoice[] = [
    ...(decorations.data?.frames ?? []).filter((f) => f.enabled).map((f) => ({ kind: 'avatarFrame' as const, id: f.id, name: f.name, staticUrl: f.staticUrl })),
    ...(decorations.data?.titles ?? []).filter((f) => f.enabled).map((f) => ({ kind: 'customTitle' as const, id: f.id, name: f.name, staticUrl: f.staticUrl })),
    ...(decorations.data?.bars ?? []).filter((f) => f.enabled).map((f) => ({ kind: 'rankingBar' as const, id: f.id, name: f.name, staticUrl: f.staticUrl })),
  ].map((d) => ({ value: `${d.kind}:${d.id}`, ref: { kind: d.kind, id: d.id }, label: `${DECORATION_KIND_LABELS[d.kind]}：${d.name}`, staticUrl: d.staticUrl }));
  const chosen = choices.find((c) => c.value === decorationValue) ?? null;
  const chosenName = chosen ? chosen.label.slice(chosen.label.indexOf('：') + 1) : '';

  const filter: BenefitFilter = { range, date: range === 'day' ? date : null, activities: range === 'all' ? [] : activities };
  const check = useAction(() => post<BenefitPreview>('/staff/benefits/preview', { filter, decoration: chosen?.ref ?? null }));
  const amount = points.trim() ? Number(points) : 0;
  const send = useAction(() => post<SavedGrant>('/staff/benefits', { filter, points: amount, decoration: chosen?.ref ?? null, reason }));

  // 對象或裝飾一改，之前看的名單就不算數，要重新查看
  const reset = (apply: () => void) => {
    apply();
    setPreview(null);
    setDone(null);
  };
  const validPoints = Number.isInteger(amount) && amount >= 0 && amount <= 10000;
  const hasSomething = validPoints && (amount > 0 || chosen !== null);
  const count = preview?.recipients.length ?? 0;
  const owners = preview?.recipients.filter((r) => r.ownsDecoration).length ?? 0;
  // 只發裝飾時，已經有的人什麼都拿不到
  const receiving = amount > 0 ? count : count - owners;
  const items = describeItems(amount, chosen ? { kind: chosen.ref.kind, name: chosenName } : null);

  return (
    <>
      <section className={styles.panel} aria-labelledby="benefit-title">
        <h2 id="benefit-title" className="section-title">
          福利
        </h2>
        <p>一次發點數或裝飾給一群會員。先查看名單確認人數，再發送；拿到的人都會收到通知與推播，發出後不能撤回。</p>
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
              {BENEFIT_RANGES.map((r) => (
                <label key={r} className="check">
                  <input type="radio" name="benefit-range" value={r} checked={range === r} onChange={() => reset(() => setRange(r))} />
                  {r === 'all' ? BENEFIT_RANGE_LABELS[r] : `${BENEFIT_RANGE_LABELS[r]}有參與`}
                </label>
              ))}
            </div>
            <span className="field-hint">{RANGE_HINTS[range]}以台北時間計。</span>
          </fieldset>
          {range === 'day' && (
            <label className="field">
              <span className="field-label">日期</span>
              <input className="input" type="date" value={date} max={dateKey()} required onChange={(e) => reset(() => setDate(e.target.value))} />
            </label>
          )}
          {range !== 'all' && (
            <fieldset className={styles.choiceGroup}>
              <legend className="field-label">參與的活動</legend>
              <div className={styles.choices}>
                {BENEFIT_ACTIVITIES.map((a) => (
                  <label key={a} className="check">
                    <input
                      type="checkbox"
                      checked={activities.includes(a)}
                      onChange={(e) => reset(() => setActivities((list) => (e.target.checked ? [...list, a] : list.filter((x) => x !== a))))}
                    />
                    {BENEFIT_ACTIVITY_LABELS[a]}
                  </label>
                ))}
              </div>
              <span className="field-hint">有參與任一項就算。比賽要有報到，依賽事日期；一番賞、夾娃娃機依工作人員登記的時間（夾娃娃機的扣分紀錄不算）。</span>
            </fieldset>
          )}

          <fieldset className={styles.choiceGroup}>
            <legend className="field-label">發什麼</legend>
            <span className="field-hint">點數和裝飾可以只發一種，也可以一起發。</span>
            {/* 裝飾欄下面有預覽圖，頂端對齊兩個欄位才會在同一條線上 */}
            <div className="cluster" style={{ alignItems: 'flex-start' }}>
              <label className="field">
                <span className="field-label">每人點數</span>
                <input className="input num" type="number" min={0} max={10000} value={points} placeholder="不發點數" onChange={(e) => setPoints(e.target.value)} />
              </label>
              <div className="field" style={{ flex: '1 1 16rem' }}>
                <label className="field-label" htmlFor="benefit-decoration">
                  裝飾
                </label>
                {decorations.error && <ErrorNote message={decorations.error} onRetry={decorations.reload} />}
                <select
                  id="benefit-decoration"
                  className="select"
                  value={decorationValue}
                  disabled={decorations.loading || Boolean(decorations.error)}
                  onChange={(e) => reset(() => setDecorationValue(e.target.value))}
                >
                  <option value="">不發裝飾</option>
                  {choices.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <span className="field-hint">只列出已啟用的自訂裝飾。已經有的人不會重複拿到；拿到後由選手自己到「稱號」頁套用。</span>
                {chosen && <img src={chosen.staticUrl} alt={`${chosen.label} 預覽`} className={styles.decorationPreview} />}
              </div>
            </div>
          </fieldset>

          <label className="field">
            <span className="field-label">原因</span>
            <input className="input" value={reason} maxLength={100} required placeholder="例如：週年慶感謝參與" onChange={(e) => setReason(e.target.value)} />
            <span className="field-hint">會出現在選手的通知{amount > 0 ? '與點數明細' : ''}。</span>
          </label>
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
            {chosen && owners > 0 && (
              <p className="muted">
                其中 {owners} 人已經有{chosen.label.replace('：', '「')}」，不會重複發{amount > 0 ? '，只拿到點數' : '，也不會收到通知'}。
              </p>
            )}
            {count > 0 && (
              <details>
                <summary>看名單</summary>
                <ul className={styles.pickList}>
                  {preview.recipients.map((r) => (
                    <li key={r.userId}>
                      {r.displayName}
                      <span className="muted num"> {r.memberNo}</span>
                      {chosen && r.ownsDecoration && <span className="muted">　已有裝飾</span>}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {receiving > 0 && (
              <div className="cluster">
                <button
                  type="button"
                  className="btn"
                  disabled={send.pending || !hasSomething || !reason.trim()}
                  onClick={async () => {
                    const g = await send.run();
                    if (g) {
                      const what = describeItems(g.points, g.decorationKind && g.decorationName ? { kind: g.decorationKind, name: g.decorationName } : null);
                      setDone(`已發送給 ${g.recipients} 人：${what}${g.decorationName && g.decorationRecipients < g.recipients ? `（裝飾 ${g.decorationRecipients} 人）` : ''}。`);
                      setPreview(null);
                      void history.reload();
                    }
                  }}
                >
                  {hasSomething ? `確認發送：${receiving} 人各 ${items}` : '請先填寫點數或選擇裝飾'}
                </button>
              </div>
            )}
            {count > 0 && receiving === 0 && <p>名單上的人都已經有這個裝飾，沒有人會拿到東西。</p>}
            {send.error && <ErrorNote message={send.error} />}
          </div>
        )}
        {done && (
          <p className="notice" role="status" style={{ marginTop: 'var(--space-4)' }}>
            {done}
          </p>
        )}
      </section>

      <section className={styles.panel} aria-labelledby="benefit-history">
        <h2 id="benefit-history" className="section-title">
          發放紀錄
        </h2>
        {history.loading && !history.data && <Loading />}
        {history.error && <ErrorNote message={history.error} />}
        {history.data && history.data.length === 0 && <p className="muted">還沒有發過福利。</p>}
        {history.data && history.data.length > 0 && (
          <div className="table-scroll table-stack">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">時間</th>
                  <th scope="col">對象</th>
                  <th scope="col">內容</th>
                  <th scope="col">原因</th>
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
                    <td data-label="內容">每人 {describeItems(g.points, g.decoration)}</td>
                    <td data-label="原因">{g.reason}</td>
                    <td data-label="人數" className="num">
                      {g.recipients}
                      {g.decoration && g.decorationRecipients < g.recipients && <div className="muted">裝飾 {g.decorationRecipients} 人</div>}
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
