import { HALL_OF_FAME_CATEGORY_LABELS, HALL_OF_FAME_KIND_LABELS, type HallOfFameBoard, type HallOfFameCategory, type HallOfFameKind } from '@funplanet/shared';
import { Link, useSearchParams } from 'react-router';
import { HallOfFamePhoto } from '../components/HallOfFamePhoto';
import { ErrorNote, Loading } from '../components/marks';
import { PassHero, passTheme, passWide } from '../components/PlayerPass';
import { useResource } from '../lib/hooks';
import styles from './HallOfFame.module.css';

const CATEGORIES: HallOfFameCategory[] = ['individual', 'team'];

/** 卡片頂端的寬體英文標籤 */
export const KIND_EN: Record<HallOfFameKind, string> = {
  major_event: 'Major',
  season_champion: 'No.1',
  other: 'Memorial',
};

/** 名人堂：大賽冠軍與賽季積分第一的紀念照片，分個人與戰隊。版面沿用選手登入證主題 */
export function HallOfFamePage() {
  const [params] = useSearchParams();
  const category: HallOfFameCategory = params.get('tab') === 'team' ? 'team' : 'individual';
  const board = useResource<HallOfFameBoard>(`/dojo/hall-of-fame?category=${category}`);
  const background = board.data?.backgroundUrl;

  return (
    <div className={`page ${passTheme} ${styles.page}`} data-m1="">
      {background && <img className={styles.backdrop} src={background} alt="" decoding="async" />}
      <PassHero
        eyebrow="FUNPLANET · 名人堂"
        word="Hall of"
        punch="Fame."
        title="爭者留其名"
        label="名人堂"
        aside={<Link to="/rankings" className={styles.back}>回到排名</Link>}
      />
      {/* 標語沿用寬體英文；「my name」用恆星金，和冠軍名字同色 */}
      <p className={`${passWide} ${styles.tagline}`} lang="en">
        now you know <span className={styles.taglineGold}>my name</span>
      </p>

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
              <Link to={`/hall-of-fame/${entry.id}`} className={styles.card} aria-label={`${entry.title}，${HALL_OF_FAME_KIND_LABELS[entry.kind]}，冠軍 ${entry.champion}`}>
                <span className={styles.face}>
                  <span className={`${passWide} ${styles.cardBar}`} aria-hidden="true">
                    <b>{entry.achievedOn.slice(0, 4)}</b>
                    <span>{KIND_EN[entry.kind]}</span>
                  </span>
                  <span className={styles.cardPhoto}>
                    <HallOfFamePhoto
                      thumb
                      photoUrl={entry.photoUrl}
                      frame={board.data!.frames.find((frame) => frame.id === entry.frameId)}
                      alt=""
                    />
                  </span>
                  <span className={styles.caption} aria-hidden="true">
                    <span className={styles.title}>{entry.title}</span>
                    {/* 比賽類（大賽、賽季第一）的名字是冠軍，前面加獎盃；紀念類的名字是被紀念的人，不加 */}
                    {entry.champion && <span className={styles.champion}>{entry.kind !== 'other' && '🏆 '}{entry.champion}</span>}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
