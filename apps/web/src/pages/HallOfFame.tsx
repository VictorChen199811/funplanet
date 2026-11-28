import { HALL_OF_FAME_CATEGORY_LABELS, type HallOfFameBoard, type HallOfFameCategory } from '@funplanet/shared';
import { Link, useSearchParams } from 'react-router';
import { HallOfFamePhoto } from '../components/HallOfFamePhoto';
import { ErrorNote, Loading } from '../components/marks';
import { useResource } from '../lib/hooks';
import styles from './HallOfFame.module.css';

const CATEGORIES: HallOfFameCategory[] = ['individual', 'team'];

/** 名人堂：大賽冠軍與賽季積分第一的紀念照片，分個人與戰隊 */
export function HallOfFamePage() {
  const [params] = useSearchParams();
  const category: HallOfFameCategory = params.get('tab') === 'team' ? 'team' : 'individual';
  const board = useResource<HallOfFameBoard>(`/dojo/hall-of-fame?category=${category}`);
  const background = board.data?.backgroundUrl;

  return (
    <div className={`page ${styles.page}`}>
      <header className={styles.hero} data-has-background={background ? '' : undefined}>
        {background && <img className={styles.heroImage} src={background} alt="" decoding="async" />}
        <div className={styles.heroText}>
          <p className={styles.eyebrow}>HALL OF FAME</p>
          <h1 className="page-title">名人堂</h1>
          <p className={styles.lede}>大賽冠軍與賽季積分第一，在這裡留下影子。</p>
        </div>
      </header>

      <nav className="tabs" aria-label="名人堂類別">
        {CATEGORIES.map((item) => (
          <Link key={item} to={item === 'team' ? '?tab=team' : '.'} className="tab" aria-current={item === category ? 'page' : undefined} replace>
            {HALL_OF_FAME_CATEGORY_LABELS[item]}
          </Link>
        ))}
      </nav>

      {board.loading && !board.data && <Loading />}
      {board.error && <ErrorNote message={board.error} onRetry={board.reload} />}
      {board.data && board.data.entries.length === 0 && (
        <p className={styles.empty}>{category === 'team' ? '還沒有戰隊入選名人堂。' : '還沒有選手入選名人堂。'}第一位會是誰？</p>
      )}
      {board.data && board.data.entries.length > 0 && (
        <ul className={styles.grid}>
          {board.data.entries.map((entry) => (
            <li key={entry.id}>
              <Link to={`/hall-of-fame/${entry.id}`} className={styles.card}>
                <HallOfFamePhoto
                  thumb
                  photoUrl={entry.photoUrl}
                  frame={board.data!.frames.find((frame) => frame.id === entry.frameId)}
                  alt={`${entry.title}　${entry.champion}`}
                />
                <span className={styles.caption}>
                  <span className={styles.title}>{entry.title}</span>
                  {entry.champion && <span className={styles.champion}>{entry.champion}</span>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      <p className={styles.back}>
        <Link className="btn-link" to="/rankings">回到排名</Link>
      </p>
    </div>
  );
}
