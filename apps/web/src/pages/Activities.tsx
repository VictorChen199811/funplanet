import type { Activity } from '@funplanet/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { ErrorNote, Loading } from '../components/marks';
import { SeasonSelect } from '../components/SeasonSelect';
import { useApp } from '../lib/app';
import { formatDate } from '../lib/format';
import { useResource } from '../lib/hooks';
import styles from './Activities.module.css';

interface Line {
  key: number;
  rank: number;
  name: string;
  sub: string | null;
  points: number;
}

function Qualifiers({ title, slots, lines, empty }: { title: string; slots: number; lines: Line[]; empty: string }) {
  const open = Math.max(0, slots - lines.length);
  return (
    <section className={styles.block}>
      <h3 className={styles.blockTitle}>
        {title}
        <span className={styles.slots}>晉級 {slots} 名</span>
      </h3>
      {lines.length === 0 ? (
        <p className="muted">{empty}</p>
      ) : (
        <ol className={styles.list}>
          {lines.map((l) => (
            <li key={l.key}>
              <span className={`${styles.rank} num`}>{l.rank}</span>
              <span className={styles.who}>
                <strong>{l.name}</strong>
                {l.sub && <span className="muted">{l.sub}</span>}
              </span>
              <span className="num">{l.points} 分</span>
            </li>
          ))}
        </ol>
      )}
      {open > 0 && lines.length > 0 && <p className={styles.open}>還有 {open} 個名額</p>}
    </section>
  );
}

export function ActivitiesPage() {
  const { config } = useApp();
  const [seasonId, setSeasonId] = useState(config.currentSeasonId);
  const activity = useResource<Activity>(seasonId ? `/dojo/activities?season=${seasonId}` : null);

  if (!seasonId) {
    return (
      <div className="page">
        <h1 className="page-title">活動</h1>
        <p className="muted">賽季還沒開始，公布後會出現在這裡。</p>
      </div>
    );
  }

  const a = activity.data;
  return (
    <div className="page">
      <h1 className="page-title">活動</h1>
      <SeasonSelect seasons={config.seasons} value={seasonId} onChange={setSeasonId} />
      {activity.loading && !a && <Loading />}
      {activity.error && <ErrorNote message={activity.error} onRetry={activity.reload} />}
      {a && (
        <>
          <header className={styles.season}>
            <h2 className={styles.seasonName}>{a.season.name}</h2>
            <p className="num">
              {formatDate(a.season.startsAt)} 至 {formatDate(a.season.endsAt)}
            </p>
            {a.season.announcement && <p className={styles.announcement}>{a.season.announcement}</p>}
          </header>

          <p className={styles.explain}>
            每場賽事依完賽人數套用對應檔的名次積分，戰隊積分是隊員得分總和。賽季結束時，排名在晉級名額內的選手與戰隊取得季後賽資格。完整積分見<Link to="/rankings">排名</Link>。
          </p>

          {a.individual.slots > 0 && (
            <Qualifiers
              title="個人晉級"
              slots={a.individual.slots}
              empty="還沒有選手取得積分。"
              lines={a.individual.qualified.map((p) => ({ key: p.userId, rank: p.rank, name: p.name, sub: p.teamName, points: p.points }))}
            />
          )}

          {a.team.slots > 0 && (
            <Qualifiers
              title="戰隊晉級"
              slots={a.team.slots}
              empty="還沒有戰隊取得積分。"
              lines={a.team.qualified.map((t) => ({ key: t.teamId, rank: t.rank, name: t.name, sub: `${t.members.length} 人`, points: t.points }))}
            />
          )}

          {a.individual.slots === 0 && a.team.slots === 0 && <p className="muted">這個賽季沒有設定季後賽名額。</p>}
        </>
      )}
    </div>
  );
}
