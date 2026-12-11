import { DECORATION_KIND_LABELS, STAMP_ACTIVITIES, STAMP_ACTIVITY_LABELS, STAMP_CLAIM_GRACE_DAYS, STAMP_DAYS_MAX, type DecorationKind, type StaffStampCard, type StaffStampTier } from '@funplanet/shared';
import { useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ErrorNote, Loading } from '../components/marks';
import { del, patch, post, put } from '../lib/api';
import { useAction, useResource } from '../lib/hooks';
import { useRewardChoices, type DecorationChoice } from './Challenges';
import styles from './StampCard.module.css';

interface TierDraft {
  days: string;
  points: string;
  decoration: string;
  productId: string;
}

const tierDraft = (t?: StaffStampTier): TierDraft => ({
  days: t ? String(t.days) : '',
  points: t && t.points > 0 ? String(t.points) : '',
  decoration: t?.decoration ? `${t.decoration.kind}:${t.decoration.id}` : '',
  productId: t?.product ? String(t.product.id) : '',
});

function tierPayload(d: TierDraft, choices: DecorationChoice[]) {
  const deco = choices.find((c) => c.value === d.decoration);
  const [kind, ...rest] = d.decoration.split(':');
  return {
    days: Number(d.days),
    points: d.points.trim() === '' ? 0 : Number(d.points),
    decoration: deco ? { kind: deco.kind, id: deco.id } : d.decoration ? { kind: kind as DecorationKind, id: rest.join(':') } : null,
    productId: d.productId ? Number(d.productId) : null,
  };
}

function TierRow({ t, rewards, onSaved }: { t: StaffStampTier | null; rewards: ReturnType<typeof useRewardChoices>; onSaved: (card: StaffStampCard) => void }) {
  const [d, setD] = useState<TierDraft>(tierDraft(t ?? undefined));
  const locked = Boolean(t && t.holders > 0);
  const base = '/staff/stamp-card/tiers';
  const save = useAction(async () => (t ? patch<StaffStampCard>(`${base}/${t.id}`, tierPayload(d, rewards.decorations)) : post<StaffStampCard>(base, tierPayload(d, rewards.decorations))));
  const toggle = useAction(() => patch<StaffStampCard>(`${base}/${t!.id}`, { disabled: !t!.disabled }));
  const remove = useAction(() => del<StaffStampCard>(`${base}/${t!.id}`));
  const [confirming, setConfirming] = useState(false);
  const set = (p: Partial<TierDraft>) => setD((x) => ({ ...x, ...p }));
  const dirty = JSON.stringify(d) !== JSON.stringify(tierDraft(t ?? undefined));
  // 裝飾停用後不在選單裡；仍保留目前設定的那一個
  const currentDeco = t?.decoration && !rewards.decorations.some((c) => c.value === d.decoration) && d.decoration === `${t.decoration.kind}:${t.decoration.id}`;
  const error = save.error ?? toggle.error ?? remove.error;
  return (
    <tr data-disabled={t?.disabled ? '' : undefined}>
      <td data-label="累計天數">
        <input className="input num" inputMode="numeric" aria-label="累計天數" value={d.days} disabled={locked} required onChange={(e) => set({ days: e.target.value })} />
      </td>
      <td data-label="點數">
        <input className="input num" inputMode="numeric" aria-label="點數" value={d.points} disabled={locked} placeholder="0" onChange={(e) => set({ points: e.target.value })} />
      </td>
      <td data-label="裝飾">
        <select className="select" aria-label="裝飾" value={d.decoration} disabled={locked} onChange={(e) => set({ decoration: e.target.value })}>
          <option value="">不給</option>
          {currentDeco && <option value={d.decoration}>{`${DECORATION_KIND_LABELS[t!.decoration!.kind]}｜${t!.decoration!.name}（已停用）`}</option>}
          {rewards.decorations.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </td>
      <td data-label="實體兌換券">
        <select className="select" aria-label="實體兌換券" value={d.productId} disabled={locked} onChange={(e) => set({ productId: e.target.value })}>
          <option value="">不給</option>
          {rewards.products.map((p) => (
            <option key={p.id} value={String(p.id)}>
              {p.name}
              {p.stock !== null ? `（庫存 ${p.stock}）` : ''}
            </option>
          ))}
        </select>
      </td>
      <td data-label="本月達標" className="num">
        {t ? t.reached : '—'}
      </td>
      <td data-label="本月已領" className="num">
        {t ? t.claimed : '—'}
        {t?.disabled && <div className="muted">已停用</div>}
      </td>
      <td>
        <div className="cluster">
          {(dirty || !t) && !locked && (
            <button
              type="button"
              className="btn btn-small"
              disabled={save.pending}
              onClick={async () => {
                const card = await save.run();
                if (!card) return;
                if (!t) setD(tierDraft());
                onSaved(card);
              }}
            >
              {save.pending ? '儲存中…' : t ? '儲存' : '新增獎勵'}
            </button>
          )}
          {t && locked && (
            <button
              type="button"
              className="btn btn-outline btn-small"
              disabled={toggle.pending}
              onClick={async () => {
                const card = await toggle.run();
                if (card) onSaved(card);
              }}
            >
              {t.disabled ? '重新啟用' : '停用'}
            </button>
          )}
          {t && !locked && (
            <button type="button" className="btn btn-outline btn-small" disabled={remove.pending} onClick={() => setConfirming(true)}>
              移除
            </button>
          )}
        </div>
        {error && !confirming && <ErrorNote message={error} />}
        {t && (
          <ConfirmDialog
            open={confirming}
            title={`移除累計 ${t.days} 天的獎勵`}
            confirmLabel="移除這個獎勵"
            pendingLabel="移除中…"
            pending={remove.pending}
            error={remove.error}
            onClose={() => setConfirming(false)}
            onConfirm={async () => {
              const card = await remove.run();
              if (!card) return;
              setConfirming(false);
              onSaved(card);
            }}
          >
            還沒有人領過這個獎勵，移除後選手的簽到表不再顯示。
          </ConfirmDialog>
        )}
      </td>
    </tr>
  );
}

/** 「2027-01-01」→「2027 年 1 月 1 日」 */
function stampDateLabel(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return `${y} 年 ${m} 月 ${d} 日`;
}

/** 開始日期：之前的消費不算簽到；獎勵可以在開始前先設好 */
function StartDate({ data, onSaved }: { data: StaffStampCard; onSaved: (card: StaffStampCard) => void }) {
  const [value, setValue] = useState(data.startsOn ?? '');
  const save = useAction((startsOn: string | null) => put<StaffStampCard>('/staff/stamp-card/settings', { startsOn }));
  const submit = async (startsOn: string | null) => {
    const card = await save.run(startsOn);
    if (!card) return;
    setValue(card.startsOn ?? '');
    onSaved(card);
  };
  return (
    <section className="section">
      <h2 className="section-title">開始日期</h2>
      <p className="section-note">
        {data.startsOn
          ? data.started
            ? `簽到表從 ${stampDateLabel(data.startsOn)}開始計算，之前的消費不算簽到。`
            : `簽到表將在 ${stampDateLabel(data.startsOn)}開始，在那之前的消費不算簽到、也不能領獎；選手可以先看到下面設定的獎勵。`
          : '沒有設定開始日期，所有月份的消費都算簽到。想下個月才開始時，填下個月 1 日，先把獎勵設好。'}
      </p>
      <form
        className="cluster"
        onSubmit={(e) => {
          e.preventDefault();
          void submit(value || null);
        }}
      >
        <label className="visually-hidden" htmlFor="stamp-starts-on">
          開始日期
        </label>
        <input id="stamp-starts-on" className="input" type="date" value={value} onChange={(e) => setValue(e.target.value)} />
        <button type="submit" className="btn btn-small" disabled={save.pending || value === (data.startsOn ?? '')}>
          {save.pending ? '儲存中…' : '儲存日期'}
        </button>
        {data.startsOn && (
          <button type="button" className="btn btn-outline btn-small" disabled={save.pending} onClick={() => void submit(null)}>
            取消開始日期
          </button>
        )}
      </form>
      {save.error && <ErrorNote message={save.error} />}
    </section>
  );
}

/** 簽到表：設定每月累計簽到天數的獎勵，並看本月的簽到與領取狀況 */
export function StampCardAdmin() {
  const card = useResource<StaffStampCard>('/staff/stamp-card');
  const rewards = useRewardChoices();

  if (!card.data) return card.error ? <ErrorNote message={card.error} onRetry={card.reload} /> : <Loading label="正在載入簽到表" />;
  const data = card.data;
  const [year, month] = data.month.split('-').map(Number);

  return (
    <div className="page-wide">
      <h1 className="page-title">簽到表</h1>
      <p className="page-lede">
        選手當天到店有消費紀錄（{STAMP_ACTIVITIES.map((a) => STAMP_ACTIVITY_LABELS[a]).join('、')}）就算簽到一天，不用另外登記；每月 1 日重新累計，選手達標後自己到點數商城的「簽到」頁籤領獎。
      </p>

      <StartDate key={data.startsOn ?? ''} data={data} onSaved={card.setData} />

      <section className="section">
        <h2 className="section-title">
          <span className="num">{year}</span> 年 <span className="num">{month}</span> 月狀況
        </h2>
        {!data.started && <p className="section-note">簽到表還沒開始，本月不統計。</p>}
        <dl className={styles.stats}>
          <div className={styles.stat}>
            <dt>簽到人數</dt>
            <dd className="num">{data.participants}</dd>
          </div>
          <div className={styles.stat}>
            <dt>簽到天數合計</dt>
            <dd className="num">{data.stamps}</dd>
          </div>
        </dl>
      </section>

      <section className="section">
        <h2 className="section-title">獎勵</h2>
        <p className="section-note">
          當月累計簽到天數達到門檻就能領，每人每月每個門檻領一次。點數、裝飾、實體兌換券可以同時給，至少填一項。天數最多 {STAMP_DAYS_MAX}；選手多半只有假日來，最高門檻建議不要超過 8 天。
        </p>
        {rewards.error && <ErrorNote message={rewards.error} />}
        {data.tiers.length === 0 && <p className="notice">還沒有設定獎勵，選手的簽到表只會顯示簽到紀錄。在下面那一列填好天數和獎勵，按「新增獎勵」。</p>}
        <div className="table-scroll">
          <table className={`table table-stack ${styles.tierTable}`}>
            <thead>
              <tr>
                <th>累計天數</th>
                <th>點數</th>
                <th>裝飾</th>
                <th>實體兌換券</th>
                <th>本月達標</th>
                <th>本月已領</th>
                <th aria-label="操作" />
              </tr>
            </thead>
            <tbody>
              {data.tiers.map((t) => (
                <TierRow key={`${t.id}:${t.holders}:${t.disabled}:${t.days}`} t={t} rewards={rewards} onSaved={card.setData} />
              ))}
              <TierRow key={`new:${data.tiers.length}`} t={null} rewards={rewards} onSaved={card.setData} />
            </tbody>
          </table>
        </div>
        <p className="field-hint">
          已經有人領過的獎勵不能改天數與內容，只能停用；每個月想換獎勵時，停用舊的、再新增新的。上個月達標沒領的獎勵，在次月前 {STAMP_CLAIM_GRACE_DAYS} 天還能補領；月底後才新增的獎勵不能用上個月的天數領。
        </p>
      </section>
    </div>
  );
}
