import { HALL_OF_FAME_KIND_LABELS, HALL_OF_FAME_PLACEMENT_LABELS, type DisplayHallOfFame, type DisplayHallOfFamePlacing } from '@funplanet/shared';
import { HallOfFamePhoto } from '../components/HallOfFamePhoto';
import { PassSectionHead, passWide } from '../components/PlayerPass';
import { formatDay } from '../lib/format';
import { DecoAvatar, decoBar, DecoTitles } from './Decorated';
import styles from './HallOfFameSlide.module.css';

/** 一個名次的人：個人類別列出選手（套裝飾）；戰隊類別是隊名加隊員 */
function Placing({ placing, lead }: { placing: DisplayHallOfFamePlacing; lead: boolean }) {
  const label = HALL_OF_FAME_PLACEMENT_LABELS[placing.placement];
  if (placing.team) {
    return (
      <div className={styles.placing} data-lead={lead ? '' : undefined} data-medal={placing.placement}>
        <span className={styles.medal}>{label}</span>
        <strong className={styles.teamName}>{placing.team.name}</strong>
        {placing.people.length > 0 && <span className={styles.members}>{placing.people.map((p) => p.name).join('、')}</span>}
      </div>
    );
  }
  return (
    <div className={styles.placing} data-lead={lead ? '' : undefined} data-medal={placing.placement}>
      <span className={styles.medal}>{label}</span>
      <div className={styles.people}>
        {placing.people.map((person, i) => {
          const [bar, barHost] = decoBar(person);
          return (
            <div key={`${person.userId ?? person.name}:${i}`} className={`${styles.person} ${barHost}`}>
              {bar}
              <DecoAvatar player={person} size={lead ? 72 : 40} />
              <span className={styles.personText}>
                <strong className={styles.personName}>{person.name}</strong>
                <DecoTitles player={person} className={styles.titles} />
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 投屏輪播的名人堂畫面：左邊是紀念照片（套名人堂外框），右邊是項目與前三名。
 * 冠軍放最大，亞軍、季軍並排在下面。
 */
export function HallOfFameSlide({ entry }: { entry: DisplayHallOfFame }) {
  const champion = entry.placings.filter((p) => p.placement === 1);
  const others = entry.placings.filter((p) => p.placement !== 1);
  return (
    <div className={styles.slide}>
      <div className={styles.photo} data-enter="">
        <HallOfFamePhoto photoUrl={entry.photoUrl} frame={entry.frame} alt={`${entry.title}紀念照`} />
      </div>
      <div className={styles.info}>
        <div data-enter="">
          <PassSectionHead en="Hall of Fame" zh="名人堂新入選" />
          <p className={styles.meta}>
            {HALL_OF_FAME_KIND_LABELS[entry.kind]}　<span className="num">{formatDay(entry.achievedOn)}</span>
          </p>
          <h2 className={`${passWide} ${styles.title}`}>{entry.title}</h2>
        </div>
        <div className={styles.champion} data-enter="">
          {champion.map((p, i) => (
            <Placing key={`1:${i}`} placing={p} lead />
          ))}
        </div>
        {others.length > 0 && (
          <div className={styles.others} data-enter="">
            {others.map((p, i) => (
              <Placing key={`${p.placement}:${i}`} placing={p} lead={false} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
