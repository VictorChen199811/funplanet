import { GAME_LABELS, GAMES, type Game, type PlayerSeasonRecord, type RankingRecord } from '@funplanet/shared';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { formatDate, formatPoints } from '../lib/format';
import styles from './Player.module.css';

function Medals({ champions, runnersUp, thirds }: { champions: number; runnersUp: number; thirds: number }) {
  const medals = [
    { label: '冠軍', emoji: '🥇', count: champions },
    { label: '亞軍', emoji: '🥈', count: runnersUp },
    { label: '季軍', emoji: '🥉', count: thirds },
  ];
  return (
    <span className={styles.medals}>
      {medals.map((m) => (
        <span key={m.label} aria-label={`${m.label} ${m.count} 次`} className={m.count === 0 ? styles.medalNone : undefined}>
          <span aria-hidden="true">{m.emoji}</span> <span className="num" aria-hidden="true">{m.count}</span>
        </span>
      ))}
    </span>
  );
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.stat}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

const MEDALS = ['🥇', '🥈', '🥉'];

/** 這場的加分明細：每條命的名次積分各一行，參賽積分合併一行（買命時標出次數） */
function breakdownOf(r: RankingRecord) {
  // 舊版快取的回應可能沒有 placings 或沒有拆分欄位
  const placings = (r.placings ?? []).filter((p) => p.rankPoints !== undefined);
  if (r.eventId === null || placings.length === 0) return [];
  const items: { key: string; label: ReactNode; points: number }[] = placings
    .filter((p) => p.rank > 0 && p.rankPoints !== 0)
    .map((p, i) => ({
      key: `rank-${i}`,
      label: (
        <>
          {p.rank <= 3 && <span aria-hidden="true">{MEDALS[p.rank - 1]} </span>}第 <span className="num">{p.rank}</span> 名積分
        </>
      ),
      points: p.rankPoints,
    }));
  const lives = placings.filter((p) => p.attendancePoints > 0);
  if (lives.length > 0) {
    items.push({
      key: 'attendance',
      label: (
        <>
          參賽積分
          {lives.length > 1 && (
            <span className={styles.eventOf}>
              {' '}× <span className="num">{lives.length}</span>
            </span>
          )}
        </>
      ),
      points: lives.reduce((n, p) => n + p.attendancePoints, 0),
    });
  }
  return items;
}

function EventList({ records }: { records: RankingRecord[] }) {
  if (records.length === 0) return null;
  return (
    <ol className={styles.eventList}>
      {records.map((r, i) => {
        const breakdown = breakdownOf(r);
        return (
          <li key={r.eventId ?? `adj-${i}`} className={styles.eventRow}>
            <span className={styles.eventDate}>{formatDate(r.date)}</span>
            <span className={styles.eventName}>{r.eventId !== null ? <Link to={`/events/${r.eventId}`}>{r.eventName}</Link> : r.eventName}</span>
            <span className={styles.eventPlace}>
              {r.eventId !== null &&
                (r.rank === 0 ? (
                  '參賽'
                ) : (
                  <>
                    {r.rank <= 3 && <span aria-hidden="true">{MEDALS[r.rank - 1]} </span>}第 <span className="num">{r.rank}</span> 名
                    <span className={styles.eventOf}> / {r.participants} 人</span>
                  </>
                ))}
            </span>
            <span className={`${styles.eventPoints} num`}>{formatPoints(r.points)} 分</span>
            {breakdown.length > 0 && (
              <details className={styles.eventDetail}>
                <summary className={styles.eventDetailToggle}>加分明細</summary>
                <ul className={styles.eventBreakdown}>
                  {breakdown.map((b) => (
                    <li key={b.key}>
                      <span>{b.label}</span>
                      <span className="num">{formatPoints(b.points)}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </li>
        );
      })}
    </ol>
  );
}

const rankText = (rank: number) => (rank === 0 ? '特別展示' : `第 ${rank} 名`);

/** 本賽季：每種遊戲一張成績卡，下面列出各場名次與得分 */
function CurrentSeasonRecords({ rows }: { rows: PlayerSeasonRecord[] }) {
  return (
    <>
      {rows[0] && <p className={styles.sectionNote}>{rows[0].seasonName}</p>}
      {rows.length === 0 ? (
        <p className="muted">本賽季還沒有戰績。</p>
      ) : (
        rows.map((r) => (
          <div key={r.game} className={styles.recordCard}>
            {rows.length > 1 && <h3 className={styles.gameLabel}>{GAME_LABELS[r.game]}</h3>}
            <dl className={styles.stats}>
              <Stat label="排名">{rankText(r.rank)}</Stat>
              <Stat label="積分">
                <span className="num">{r.points}</span>
              </Stat>
              <Stat label="參賽">
                <span className="num">{r.events}</span> 場
              </Stat>
            </dl>
            <Medals champions={r.champions} runnersUp={r.runnersUp} thirds={r.thirds} />
            <EventList records={r.records} />
          </div>
        ))
      )}
    </>
  );
}

function careerOf(rows: PlayerSeasonRecord[]) {
  const events = rows.flatMap((r) => r.records.filter((e) => e.eventId !== null));
  return {
    events: events.length,
    champions: rows.reduce((n, r) => n + r.champions, 0),
    runnersUp: rows.reduce((n, r) => n + r.runnersUp, 0),
    thirds: rows.reduce((n, r) => n + r.thirds, 0),
    best: events.some((e) => e.rank > 0) ? Math.min(...events.filter((e) => e.rank > 0).map((e) => e.rank)) : null,
  };
}

/** 歷史戰績：所有賽季加總（分遊戲），再逐季列出名次，點開看各場 */
function CareerRecords({ rows }: { rows: PlayerSeasonRecord[] }) {
  const games = GAMES.filter((g) => rows.some((r) => r.game === g));
  return (
    <>
      {rows.length === 0 ? (
        <p className="muted">還沒有比賽紀錄。</p>
      ) : (
        <>
          {games.map((game: Game) => {
            const c = careerOf(rows.filter((r) => r.game === game));
            return (
              <div key={game} className={styles.recordCard}>
                {games.length > 1 && <h3 className={styles.gameLabel}>{GAME_LABELS[game]}</h3>}
                <dl className={styles.stats}>
                  <Stat label="參賽">
                    <span className="num">{c.events}</span> 場
                  </Stat>
                  <Stat label="最佳名次">{c.best === null ? '—' : `第 ${c.best} 名`}</Stat>
                  <Stat label="賽季">
                    <span className="num">{rows.filter((r) => r.game === game).length}</span> 季
                  </Stat>
                </dl>
                <Medals champions={c.champions} runnersUp={c.runnersUp} thirds={c.thirds} />
              </div>
            );
          })}
          <ul className={styles.seasonList}>
            {rows.map((r) => (
              <li key={`${r.seasonId}:${r.game}`}>
                <details className={styles.season}>
                  <summary className={styles.seasonHead}>
                    <span className={styles.seasonName}>
                      {r.seasonName}
                      {games.length > 1 && <span className={styles.seasonGame}>{GAME_LABELS[r.game]}</span>}
                    </span>
                    <span>{rankText(r.rank)}</span>
                    <span className="num">{r.points} 分</span>
                    <span className={styles.eventOf}>
                      <span className="num">{r.events}</span> 場
                    </span>
                  </summary>
                  <EventList records={r.records} />
                </details>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

const RECORD_TABS = [
  { key: 'season', label: '本賽季戰績' },
  { key: 'career', label: '歷史戰績' },
] as const;

/** 本賽季與歷史戰績做成兩個頁籤，預設看本賽季 */
export function PlayerRecordTabs({ rows, currentSeasonId }: { rows: PlayerSeasonRecord[]; currentSeasonId: number | null }) {
  const [tab, setTab] = useState<(typeof RECORD_TABS)[number]['key']>('season');
  return (
    <section className={styles.records} aria-label="戰績">
      <div className="tabs" role="tablist" aria-label="戰績">
        {RECORD_TABS.map((t) => (
          <button
            key={t.key}
            id={`record-tab-${t.key}`}
            type="button"
            role="tab"
            className="tab"
            aria-selected={tab === t.key}
            aria-controls="record-panel"
            onClick={() => setTab(t.key)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div id="record-panel" role="tabpanel" aria-labelledby={`record-tab-${tab}`} className={styles.recordPanel}>
        {tab === 'season' ? <CurrentSeasonRecords rows={rows.filter((r) => r.seasonId === currentSeasonId)} /> : <CareerRecords rows={rows} />}
      </div>
    </section>
  );
}
