import type { StaffEventDetail } from '@funplanet/shared';
import { useEffect, useRef, useState } from 'react';
import styles from './admin.module.css';

interface Candidate {
  userId: number;
  name: string;
  memberNo: string;
  teamName: string | null;
}

/** 本次參賽人員：開賽前是已報到或保留席位的正取，開賽後是排入賽程的正取；買命多次報名只算一次 */
function candidatesOf(e: StaffEventDetail): Candidate[] {
  const started = e.state === 'running' || e.state === 'finished';
  const seen = new Map<number, Candidate>();
  for (const x of e.entries) {
    if (x.status !== 'confirmed') continue;
    if (!started && !x.checkedInAt && !x.reserved) continue;
    if (!seen.has(x.userId)) seen.set(x.userId, { userId: x.userId, name: x.name, memberNo: x.memberNo, teamName: x.teamName });
  }
  return [...seen.values()];
}

function randomIndex(n: number): number {
  const buf = new Uint32Array(1);
  // 拒絕取樣，避免取餘數造成的偏差
  const limit = Math.floor(0x100000000 / n) * n;
  do crypto.getRandomValues(buf);
  while (buf[0]! >= limit);
  return buf[0]! % n;
}

const ROLL_MS = 1600;

/** 對本次參賽人員抽獎；結果只留在這個畫面，重新整理就會清空 */
export function EventDraw({ e }: { e: StaffEventDetail }) {
  const pool = candidatesOf(e);
  const [count, setCount] = useState(1);
  const [excludeWon, setExcludeWon] = useState(true);
  const [winners, setWinners] = useState<Candidate[][]>([]);
  const [rolling, setRolling] = useState<string | null>(null);
  const timer = useRef<number | null>(null);

  useEffect(() => () => {
    if (timer.current !== null) window.clearInterval(timer.current);
  }, []);

  const won = new Set(winners.flat().map((w) => w.userId));
  const available = excludeWon ? pool.filter((c) => !won.has(c.userId)) : pool;
  const n = Math.min(Math.max(1, count), available.length);

  const draw = () => {
    if (available.length === 0) return;
    const rest = [...available];
    const picked: Candidate[] = [];
    for (let i = 0; i < n; i++) picked.push(rest.splice(randomIndex(rest.length), 1)[0]!);
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || available.length === 1) {
      setWinners((w) => [picked, ...w]);
      return;
    }
    const started = Date.now();
    timer.current = window.setInterval(() => {
      if (Date.now() - started >= ROLL_MS) {
        window.clearInterval(timer.current!);
        timer.current = null;
        setRolling(null);
        setWinners((w) => [picked, ...w]);
        return;
      }
      setRolling(available[randomIndex(available.length)]!.name);
    }, 70);
  };

  return (
    <section className="section" aria-labelledby="event-draw">
      <h2 id="event-draw" className="section-title">
        抽獎
      </h2>
      <div className="stack">
        <p className="field-hint">
          從本次參賽人員中隨機抽出，目前 <span className="num">{pool.length}</span> 人可抽
          {e.state === 'running' || e.state === 'finished' ? '（排入賽程的選手）' : '（已報到或保留席位的正取）'}。同一人報名多次只算一次。結果不會存檔，重新整理頁面就會清空。
        </p>
        {pool.length === 0 ? (
          <p className="muted">還沒有可以抽的參賽人員。</p>
        ) : (
          <>
            <div className={styles.toolbar}>
              <label className="field">
                <span className="field-label">抽出人數</span>
                <input
                  className="input num"
                  type="number"
                  min={1}
                  max={Math.max(1, available.length)}
                  value={count}
                  style={{ width: '6rem' }}
                  onChange={(ev) => setCount(Math.max(1, Math.floor(Number(ev.target.value) || 1)))}
                />
              </label>
              <label className="check">
                <input type="checkbox" checked={excludeWon} onChange={(ev) => setExcludeWon(ev.target.checked)} />
                已中獎的人不再抽
              </label>
              <button type="button" className="btn" disabled={rolling !== null || available.length === 0} onClick={draw}>
                {rolling !== null ? '抽獎中…' : `抽出 ${n} 位`}
              </button>
              {winners.length > 0 && rolling === null && (
                <button type="button" className="btn-link" onClick={() => setWinners([])}>
                  清除結果
                </button>
              )}
            </div>
            {available.length === 0 && <p className="muted">所有參賽人員都已中獎。取消勾選「已中獎的人不再抽」可以重複抽。</p>}
            <div aria-live="polite">
              {rolling !== null && <p className={styles.drawRolling}>{rolling}</p>}
              {winners.length > 0 && (
                <ol className={styles.drawRounds} reversed>
                  {winners.map((round, i) => (
                    <li key={winners.length - i} className={i === 0 && rolling === null ? styles.drawLatest : undefined}>
                      <span className="muted">第 {winners.length - i} 次</span>
                      <ul className={styles.drawNames}>
                        {round.map((c) => (
                          <li key={c.userId}>
                            <strong>{c.name}</strong> <span className="muted num">{c.memberNo}</span>
                            {c.teamName && <span className="muted">　{c.teamName}</span>}
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
