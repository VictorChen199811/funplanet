import type { Activity } from '@funplanet/shared';
import { useState } from 'react';
import { ErrorNote, Loading } from '../components/marks';
import { SeasonSelect } from '../components/SeasonSelect';
import { useApp } from '../lib/app';
import { formatDate } from '../lib/format';
import { useResource } from '../lib/hooks';
import styles from './Activities.module.css';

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
        <header className={styles.season}>
          <h2 className={styles.seasonName}>{a.season.name}</h2>
          <p className="num">
            {formatDate(a.season.startsAt)} 至 {formatDate(a.season.endsAt)}
          </p>
          {a.season.posterUrl ? (
            <img className={styles.poster} src={a.season.posterUrl} alt={`${a.season.name}的活動圖`} />
          ) : (
            <p className="muted">這個賽季還沒有活動圖。</p>
          )}
        </header>
      )}
    </div>
  );
}
