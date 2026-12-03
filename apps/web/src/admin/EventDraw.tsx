import type { StaffEventDetail, StaffEventDraw } from '@funplanet/shared';
import { useEffect, useRef, useState } from 'react';
import { ErrorNote } from '../components/marks';
import { del, post } from '../lib/api';
import { formatTime } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import styles from './admin.module.css';
import { useStaff } from './staff';

const MAX_DRAW_COUNT = 50;
const ROLL_MS = 1600;

/** 本次參賽人員：開賽前是已報到或保留席位的正取，開賽後是排入賽程的正取；買命多次報名併成一人並記下筆數（與伺服器同規則） */
function candidatesOf(e: StaffEventDetail) {
  const started = e.state === 'running' || e.state === 'finished';
  const seen = new Map<number, { name: string; entries: number }>();
  for (const x of e.entries) {
    if (x.status !== 'confirmed') continue;
    if (!started && !x.checkedInAt && !x.reserved) continue;
    const found = seen.get(x.userId);
    if (found) found.entries += 1;
    else seen.set(x.userId, { name: x.name, entries: 1 });
  }
  return seen;
}

/** 對本次參賽人員抽獎：由伺服器抽出並存檔，前台賽事頁會同步播放抽獎動畫 */
export function EventDraw({ e }: { e: StaffEventDetail }) {
  const { can } = useStaff();
  const pool = candidatesOf(e);
  const draws = useResource<StaffEventDraw[]>(`/staff/events/${e.id}/draws`);
  const [count, setCount] = useState(1);
  const [excludeWon, setExcludeWon] = useState(true);
  const [perEntry, setPerEntry] = useState(false);
  const [rolling, setRolling] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const timer = useRef<number | null>(null);
  const history = draws.data ?? [];

  useEffect(() => () => {
    if (timer.current !== null) window.clearInterval(timer.current);
  }, []);

  const won = new Set(history.flatMap((d) => d.winners.map((w) => w.userId)));
  const available = excludeWon ? [...pool].filter(([userId]) => !won.has(userId)) : [...pool];
  // 這場可以買命，或名單上有人報名不只一次，才需要問買命是否加權
  const rebuys = e.formatOptions.maxEntries > 1 || [...pool.values()].some((p) => p.entries > 1);
  const tickets = available.reduce((sum, [, p]) => sum + p.entries, 0);
  const n = Math.min(Math.max(1, count), Math.max(1, available.length), MAX_DRAW_COUNT);

  const draw = useAction(() => post<StaffEventDraw[]>(`/staff/events/${e.id}/draws`, { count: n, excludeWon, perEntry }));
  const clear = useAction(() => del<StaffEventDraw[]>(`/staff/events/${e.id}/draws`));

  const run = async () => {
    const names = available.map(([, p]) => p.name);
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // 和伺服器請求同時開始輪播，結果回來且輪播滿時間後才揭曉
    const started = Date.now();
    if (!reduce && names.length > 1) {
      setRolling(names[0]!);
      timer.current = window.setInterval(() => setRolling(names[Math.floor(Math.random() * names.length)]!), 70);
    }
    const next = await draw.run();
    const wait = reduce ? 0 : Math.max(0, ROLL_MS - (Date.now() - started));
    window.setTimeout(() => {
      if (timer.current !== null) window.clearInterval(timer.current);
      timer.current = null;
      setRolling(null);
      if (next) draws.setData(next);
    }, next ? wait : 0);
  };

  return (
    <section className="section" aria-labelledby="event-draw">
      <h2 id="event-draw" className="section-title">
        抽獎
      </h2>
      <div className="stack">
        <p className="field-hint">
          從本次參賽人員中隨機抽出，目前 <span className="num">{pool.size}</span> 人可抽
          {e.state === 'running' || e.state === 'finished' ? '（排入賽程的選手）' : '（已報到或保留席位的正取）'}。{perEntry ? '買命的人每多報名一次就多一次中獎機會，但一次抽獎最多中一次。' : '同一人報名多次只算一次。'}按下抽獎時，選手看到的賽事頁也會同步播放抽獎動畫並公布結果。
        </p>
        {pool.size === 0 ? (
          <p className="muted">還沒有可以抽的參賽人員。</p>
        ) : (
          <div className={styles.toolbar}>
            <label className="field">
              <span className="field-label">抽出人數</span>
              <input
                className="input num"
                type="number"
                min={1}
                max={Math.min(MAX_DRAW_COUNT, Math.max(1, available.length))}
                value={count}
                style={{ width: '6rem' }}
                onChange={(ev) => setCount(Math.max(1, Math.floor(Number(ev.target.value) || 1)))}
              />
            </label>
            <label className={`check ${styles.drawCheck}`}>
              <input type="checkbox" checked={excludeWon} onChange={(ev) => setExcludeWon(ev.target.checked)} />
              已中獎的人不再抽
            </label>
            {rebuys && (
              <label className={`check ${styles.drawCheck}`}>
                <input type="checkbox" checked={perEntry} onChange={(ev) => setPerEntry(ev.target.checked)} />
                買命增加中獎機會
                {perEntry && tickets > available.length && (
                  <span className="muted num">（{available.length} 人共 {tickets} 次機會）</span>
                )}
              </label>
            )}
            <button type="button" className="btn" disabled={rolling !== null || draw.pending || available.length === 0 || !draws.data} onClick={() => void run()}>
              {rolling !== null || draw.pending ? '抽獎中…' : `抽出 ${n} 位`}
            </button>
          </div>
        )}
        {pool.size > 0 && available.length === 0 && <p className="muted">所有參賽人員都已中獎。取消勾選「已中獎的人不再抽」可以重複抽。</p>}
        {draw.error && <ErrorNote message={draw.error} />}
        {draws.error && <ErrorNote message={draws.error} onRetry={draws.reload} />}
        <div aria-live="polite">
          {rolling !== null && <p className={styles.drawRolling}>{rolling}</p>}
          {history.length > 0 && (
            <ol className={styles.drawRounds} reversed>
              {history.map((d, i) => (
                <li key={d.id} className={i === 0 && rolling === null ? styles.drawLatest : undefined}>
                  <span className="muted">
                    第 {history.length - i} 次　<span className="num">{formatTime(d.createdAt)}</span>　{d.poolSize} 人中抽 {d.winners.length} 位{d.staffName && `．${d.staffName}`}
                  </span>
                  <ul className={styles.drawNames}>
                    {d.winners.map((w) => (
                      <li key={w.userId}>
                        <strong>{w.name}</strong> <span className="muted num">{w.memberNo}</span>
                        {w.teamName && <span className="muted">　{w.teamName}</span>}
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
          )}
        </div>
        {can('admin') && history.length > 0 && rolling === null && (
          <div className="cluster">
            {confirmClear ? (
              <>
                <span className="field-hint">會刪除這場全部的抽獎結果，選手頁也不再顯示。</span>
                <button
                  type="button"
                  className="btn btn-outline btn-small"
                  disabled={clear.pending}
                  onClick={async () => {
                    const next = await clear.run();
                    if (next) draws.setData(next);
                    setConfirmClear(false);
                  }}
                >
                  確定清除
                </button>
                <button type="button" className="btn btn-outline btn-small" onClick={() => setConfirmClear(false)}>
                  保留
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-outline btn-small" onClick={() => setConfirmClear(true)}>
                清除抽獎結果
              </button>
            )}
          </div>
        )}
        {clear.error && <ErrorNote message={clear.error} />}
      </div>
    </section>
  );
}
