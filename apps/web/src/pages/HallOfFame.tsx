import { HALL_OF_FAME_CATEGORY_LABELS, HALL_OF_FAME_KIND_LABELS, HALL_OF_FAME_PLACEMENT_LABELS, type HallOfFameBoard, type HallOfFameCard, type HallOfFameCategory, type HallOfFameFrameDefinition, type HallOfFameKind, type HallOfFamePlacement } from '@funplanet/shared';
import { Link, useSearchParams } from 'react-router';
import { HallOfFamePhoto } from '../components/HallOfFamePhoto';
import { ErrorNote, Loading } from '../components/marks';
import { PassHero, passTheme, passWide } from '../components/PlayerPass';
import { useResource } from '../lib/hooks';
import styles from './HallOfFame.module.css';

const CATEGORIES: HallOfFameCategory[] = ['individual', 'team'];
const PLACE_EN: Record<HallOfFamePlacement, string> = { 1: '1st', 2: '2nd', 3: '3rd' };

/** 列表上的一張卡：個人項目一張；戰隊項目冠亞季軍各一張，各自連到自己那一頁 */
interface Tile {
  key: string;
  to: string;
  tag: string;
  photoUrl: string | null;
  name: string;
  placement: HallOfFamePlacement | null;
  label: string;
}

function tilesOf(entry: HallOfFameCard): Tile[] {
  // 舊版 API 沒有 placements 時退回一張卡
  const placements = entry.placements ?? [];
  if (placements.length === 0) {
    return [{
      key: String(entry.id),
      to: `/hall-of-fame/${entry.id}`,
      tag: KIND_EN[entry.kind],
      photoUrl: entry.photoUrl,
      name: entry.champion,
      placement: null,
      label: `${entry.title}，${HALL_OF_FAME_KIND_LABELS[entry.kind]}，冠軍 ${entry.champion}`,
    }];
  }
  return placements.map((item) => ({
    key: `${entry.id}-${item.placement}`,
    to: `/hall-of-fame/${entry.id}/${item.placement}`,
    tag: PLACE_EN[item.placement],
    // 亞季軍沒有獨照時不借冠軍的照片
    photoUrl: item.photoUrl ?? (item.placement === 1 ? entry.photoUrl : null),
    name: item.teamName,
    placement: item.placement,
    label: `${entry.title}，${HALL_OF_FAME_PLACEMENT_LABELS[item.placement]} ${item.teamName}`,
  }));
}

function TileCard({ entry, tile, frame }: { entry: HallOfFameCard; tile: Tile; frame: HallOfFameFrameDefinition | undefined }) {
  return (
    <Link to={tile.to} className={styles.card} aria-label={tile.label} data-placement={tile.placement ?? undefined}>
      <span className={styles.face}>
        <span className={`${passWide} ${styles.cardBar}`} aria-hidden="true">
          <b>{entry.achievedOn.slice(0, 4)}</b>
          <span>{tile.tag}</span>
        </span>
        <span className={styles.cardPhoto}>
          <HallOfFamePhoto thumb photoUrl={tile.photoUrl} frame={frame} alt="" />
        </span>
        <span className={styles.caption} aria-hidden="true">
          <span className={styles.title}>
            {tile.placement && <span className={styles.cardPlace}>{HALL_OF_FAME_PLACEMENT_LABELS[tile.placement]}</span>}
            {entry.title}
          </span>
          {tile.name && <span className={styles.champion}>{tile.name}</span>}
        </span>
      </span>
    </Link>
  );
}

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
          {board.data.entries.flatMap((entry) => tilesOf(entry).map((tile) => (
            <li key={tile.key}>
              <TileCard entry={entry} tile={tile} frame={board.data!.frames.find((frame) => frame.id === entry.frameId)} />
            </li>
          )))}
        </ul>
      )}
    </div>
  );
}
