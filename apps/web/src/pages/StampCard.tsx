import { DECORATION_KIND_LABELS, STAMP_ACTIVITIES, STAMP_ACTIVITY_LABELS, type StampCard, type StampClaimResult, type StampTierView } from '@funplanet/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { ErrorNote, Loading } from '../components/marks';
import { PassHero, passLead, passTheme } from '../components/PlayerPass';
import { STAMP_CARD_CHANGED } from '../components/StampLink';
import { post } from '../lib/api';
import { useApp } from '../lib/app';
import { useAction, useResource } from '../lib/hooks';
import styles from './StampCard.module.css';

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const pad = (n: number) => String(n).padStart(2, '0');

function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;
}

/** 領取期限的最後一天（台北時間），例如「12/7」 */
function lastClaimDay(until: string): string {
  const d = new Date(Date.parse(until) - 1 + 8 * 60 * 60 * 1000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
}

/** 「2027-01-01」→「1/1」 */
const shortDate = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

/** 月曆：有消費紀錄的日子蓋章，今天框起來；開始日期之前的日子和還沒到的日子一樣淡掉 */
function Calendar({ card }: { card: StampCard }) {
  const [y, m] = card.month.split('-').map(Number) as [number, number];
  const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const length = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const stamped = new Map(card.days.map((d) => [d.date, d.activities] as const));
  return (
    <div className={styles.calendar} role="group" aria-label={`${y} 年 ${m} 月簽到表`}>
      <ol className={styles.weekdays} aria-hidden="true">
        {WEEKDAYS.map((w) => (
          <li key={w}>{w}</li>
        ))}
      </ol>
      <ol className={styles.grid}>
        {Array.from({ length: lead }, (_, i) => (
          <li key={`lead-${i}`} className={styles.blank} aria-hidden="true" />
        ))}
        {Array.from({ length }, (_, i) => {
          const date = `${card.month}-${pad(i + 1)}`;
          const activities = stamped.get(date);
          const what = activities?.map((a) => STAMP_ACTIVITY_LABELS[a]).join('、');
          const state = activities ? 'stamped' : date > card.today || (card.startsOn !== null && date < card.startsOn) ? 'ahead' : 'empty';
          return (
            <li key={date} className={styles.day} data-state={state} data-today={date === card.today ? '' : undefined} title={what}>
              <span className="num">{i + 1}</span>
              {activities && <span className={styles.stamp} aria-hidden="true" />}
              <span className="visually-hidden">{activities ? `已簽到：${what}` : date === card.today ? '今天，還沒簽到' : ''}</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function TierRewards({ t }: { t: StampTierView }) {
  return (
    <span className={styles.rewards}>
      {t.points > 0 && (
        <span className={styles.reward}>
          <span className={`${styles.pts} num`}>{t.points}</span> 點
        </span>
      )}
      {t.decoration && (
        <span className={styles.reward}>
          {t.decoration.staticUrl && <img className={styles.rewardThumb} src={t.decoration.staticUrl} alt="" loading="lazy" />}
          {DECORATION_KIND_LABELS[t.decoration.kind]}「{t.decoration.name}」
        </span>
      )}
      {t.product && <span className={styles.reward}>兌換券「{t.product.name}」</span>}
    </span>
  );
}

const HERO = <PassHero eyebrow="FUNPLANET · 簽到表" word="Check" punch="In." title="簽到表" />;

/** 簽到表：當月簽到表、累計天數與可領的獎勵 */
export function StampCardPage() {
  const { member, memberLoading, reloadMember } = useApp();
  const signedIn = Boolean(member);
  /** null 表示本月，由伺服器決定是哪一個月 */
  const [asked, setAsked] = useState<string | null>(null);
  const card = useResource<StampCard>(signedIn ? `/members/me/stamp-card${asked ? `?month=${asked}` : ''}` : null);
  const [notice, setNotice] = useState<string | null>(null);
  const claim = useAction((month: string, tierId: number) => post<StampClaimResult>('/members/me/stamp-card/claim', { month, tierId }));
  const [claiming, setClaiming] = useState<number | null>(null);

  if (memberLoading) return <Loading label="正在載入" />;
  if (!signedIn) {
    return (
      <div className={`page ${passTheme}`} data-m1="">
        {HERO}
        <p>
          到店參加比賽、抽一番賞、夾娃娃機或挑戰館主，當天就算簽到；每月累計天數可以換獎勵。
          <Link to="/account?next=/stamps">登入</Link>後可以查看自己的簽到表。
        </p>
      </div>
    );
  }

  const data = card.data;
  const go = (month: string | null) => {
    setNotice(null);
    claim.setError(null);
    setAsked(month);
  };
  const onClaim = async (t: StampTierView) => {
    if (!data) return;
    setNotice(null);
    setClaiming(t.id);
    const r = await claim.run(data.month, t.id);
    setClaiming(null);
    if (!r) return;
    card.setData(r.card);
    setNotice(`已領取：${r.label}。${r.voucher ? '兌換券放在「我的兌換券」，請到櫃台出示領取碼。' : ''}${r.decoration ? '裝飾可以到「稱號」頁套用。' : ''}`);
    window.dispatchEvent(new Event(STAMP_CARD_CHANGED));
    await reloadMember();
  };
  const [year, month] = (data?.month ?? '').split('-').map(Number);
  const next = data?.tiers.find((t) => !t.claimed && t.days > data.count);
  /** 這個月整個在開始日期之前 */
  const beforeStart = Boolean(data?.startsOn && `${data.month}-31` < data.startsOn);
  const claimable = data?.tiers.filter((t) => t.claimable).length ?? 0;

  return (
    <div className={`page ${passTheme}`} data-m1="">
      {HERO}
      <p className={passLead}>
        到店{STAMP_ACTIVITIES.map((a) => (a === 'event' ? '參加比賽' : a === 'ichiban' ? '抽一番賞' : a === 'claw' ? '夾娃娃機' : '挑戰館主')).join('、')}
        ，工作人員登記後當天就算簽到，一天算一次。每月 1 日重新累計。
      </p>

      {card.loading && !data && <Loading label="正在載入簽到表" />}
      {card.error && <ErrorNote message={card.error} onRetry={card.reload} />}

      {data && (
        <>
          {data.previousUnclaimed > 0 && (
            <p className="notice" role="status">
              上個月還有 <span className="num">{data.previousUnclaimed}</span> 個獎勵沒領，過期就不能領了。{' '}
              <button type="button" className="btn btn-outline btn-small" onClick={() => go(shiftMonth(data.month, -1))}>
                查看上個月
              </button>
            </p>
          )}

          {!data.started && data.startsOn && (
            <p className="notice" role="status">
              簽到表從 <span className="num">{Number(data.startsOn.slice(0, 4))}</span> 年 <span className="num">{Number(data.startsOn.slice(5, 7))}</span> 月{' '}
              <span className="num">{Number(data.startsOn.slice(8, 10))}</span> 日開始，在那之前的消費不會蓋章。下面先公布開始後每月可以領的獎勵。
            </p>
          )}

          <div className={styles.monthBar}>
            <button type="button" className="btn btn-outline btn-small" aria-label="上個月" disabled={card.loading || beforeStart} onClick={() => go(shiftMonth(data.month, -1))}>
              ‹
            </button>
            <h3 className={styles.month} aria-live="polite">
              <span className="num">{year}</span> 年 <span className="num">{month}</span> 月
            </h3>
            <button type="button" className="btn btn-outline btn-small" aria-label="下個月" disabled={data.current || card.loading} onClick={() => go(shiftMonth(data.month, 1))}>
              ›
            </button>
            {!data.current && (
              <button type="button" className="btn btn-outline btn-small" onClick={() => go(null)}>
                回到本月
              </button>
            )}
          </div>

          <p className={styles.count}>
            <span className={styles.countLabel}>{data.current ? '本月累計簽到' : '當月累計簽到'}</span>
            <span className={`${styles.countValue} num`}>{data.count}</span>
            <span className={styles.countUnit}>天</span>
          </p>
          {data.current && data.started && (
            <p className={styles.hint} role="status">
              {claimable > 0
                ? `有 ${claimable} 個獎勵可以領取。`
                : next
                  ? `再簽到 ${next.days - data.count} 天就能領累計 ${next.days} 天的獎勵。`
                  : data.tiers.length > 0
                    ? '這個月的獎勵都領完了，下個月再來。'
                    : data.count === 0
                      ? '這個月還沒有簽到紀錄，到店消費後就會出現在這裡。'
                      : ''}
            </p>
          )}

          <Calendar card={data} />

          {data.days.length > 0 && (
            <details className={styles.log}>
              <summary>
                簽到紀錄<span className="num">（{data.days.length} 天）</span>
              </summary>
              <ol className={styles.logList}>
                {data.days.map((d) => (
                  <li key={d.date}>
                    <span className="num">{shortDate(d.date)}</span>
                    <span>{d.activities.map((a) => STAMP_ACTIVITY_LABELS[a]).join('、')}</span>
                  </li>
                ))}
              </ol>
            </details>
          )}

          <h3 className={styles.subTitle}>累計獎勵</h3>
          {notice && (
            <p className="notice" role="status">
              {notice}
            </p>
          )}
          {claim.error && <ErrorNote message={claim.error} />}
          {data.tiers.length === 0 ? (
            <p className="muted">{data.current || beforeStart ? '目前還沒有開放簽到獎勵，之後再來看看。' : '這個月沒有簽到獎勵。'}</p>
          ) : (
            <>
              {data.claimUntil && !data.current && <p className={styles.hint}>這個月的獎勵可以補領到 {lastClaimDay(data.claimUntil)}。</p>}
              <ol className={styles.tiers}>
                {data.tiers.map((t) => (
                  <li key={t.id} className={styles.tier} data-state={t.claimed ? 'done' : t.claimable ? 'ready' : 'locked'}>
                    <span className={styles.tierAt}>
                      <span className="num">{t.days}</span> 天
                    </span>
                    <TierRewards t={t} />
                    {t.claimed ? (
                      <span className={styles.state}>已領取</span>
                    ) : t.claimable ? (
                      <button type="button" className="btn btn-small" disabled={claim.pending} onClick={() => onClaim(t)}>
                        {claiming === t.id ? '領取中…' : '領取獎勵'}
                      </button>
                    ) : (
                      <span className={styles.state}>
                        {beforeStart && data.startsOn ? `${shortDate(data.startsOn)} 開始` : t.days > data.count ? (data.claimUntil ? `還差 ${t.days - data.count} 天` : '未達標') : '已過期'}
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            </>
          )}
        </>
      )}
    </div>
  );
}
