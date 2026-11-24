import type { PlayerProfile } from '@funplanet/shared';
import { Link, useParams } from 'react-router';
import { Avatar } from '../components/Avatar';
import { InstagramMark } from '../components/InstagramMark';
import { teamRankFrame } from '../components/teamFrames';
import { Nickname } from '../components/Nickname';
import { RankingBarEffect } from '../components/RankingBarEffect';
import { TitleBadge } from '../components/TitleBadge';
import { ErrorNote, Loading } from '../components/marks';
import { useResource } from '../lib/hooks';
import { NotFoundPage } from './NotFound';
import { PlayerRecordTabs } from './PlayerRecords';
import styles from './Player.module.css';

export function PlayerPage() {
  const { id } = useParams();
  const player = useResource<PlayerProfile>(id ? `/dojo/players/${id}` : null);
  if (player.status === 404) return <NotFoundPage />;
  if (!player.data) {
    return <div className="page">{player.error ? <ErrorNote message={player.error} onRetry={player.reload} /> : <Loading label="正在載入簡介" />}</div>;
  }
  const p = player.data;
  return (
    <div className="page">
      <Link to="/rankings" className={styles.back}>
        回到排名
      </Link>
      {p.rankingBar && <RankingBarEffect bar={p.rankingBar} className={styles.banner} />}
      <header className={styles.identity}>
        <Avatar src={p.avatarUrl} name={p.name} size={96} titleFrameId={p.titleFrameId} customFrameId={p.equippedFrameId} frame={teamRankFrame(p.teamFrameRank)} />
        <div>
          <h1 className="page-title">
            <Nickname name={p.name} title={p.title} />
          </h1>
          {p.title && <TitleBadge title={p.title} />}
          {p.decorationTitle && <p className={styles.decoration}><TitleBadge title={p.decorationTitle} /></p>}
          {p.teamName && <p className={styles.team}>{p.teamName}</p>}
        </div>
      </header>
      {p.instagram && (
        <a className={styles.instagram} href={`https://www.instagram.com/${p.instagram}/`} target="_blank" rel="noopener noreferrer">
          <InstagramMark className={styles.igIcon} />
          <span className={styles.igLabel}>Instagram</span>
          <span className={styles.handle}>@{p.instagram}</span>
        </a>
      )}
      {p.lineCommunity && <p className={styles.lineCommunity}>LINE 社群　{p.lineCommunity}</p>}
      <section className={styles.about}>
        <h2 className="section-title">自我介紹</h2>
        {p.bio ? <p className={styles.bio}>{p.bio}</p> : <p className="muted">這位選手什麼都沒有留下。</p>}
      </section>
      {/* 舊版 API 沒有戰績欄位時當作沒有紀錄，頁面不會壞 */}
      <PlayerRecordTabs rows={p.seasonRecords ?? []} currentSeasonId={p.currentSeasonId ?? null} />
    </div>
  );
}
