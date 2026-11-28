import {
  HALL_OF_FAME_CATEGORY_LABELS,
  HALL_OF_FAME_KIND_LABELS,
  HALL_OF_FAME_PLACEMENT_LABELS,
  HALL_OF_FAME_TEAM_MAX_PEOPLE,
  type HallOfFameDetail,
  type HallOfFamePerson,
  type HallOfFamePlacement,
  type HallOfFamePlacing,
} from '@funplanet/shared';
import { Link, useParams } from 'react-router';
import { Avatar } from '../components/Avatar';
import { HallOfFamePhoto } from '../components/HallOfFamePhoto';
import { findHonoree, HallOfFameShareButton } from '../components/HallOfFameShare';
import { ErrorNote, Loading } from '../components/marks';
import { PassCard, PassHero, PassSectionHead, passTheme, passWide } from '../components/PlayerPass';
import { useApp } from '../lib/app';
import { useResource } from '../lib/hooks';
import { NotFoundPage } from './NotFound';
import styles from './HallOfFame.module.css';

const PLACE_EN: Record<HallOfFamePlacement, string> = { 1: '1st', 2: '2nd', 3: '3rd' };

/** 戰隊隊長與貢獻度前三名加上標籤，籤條外框也跟著變色 */
function Person({ person }: { person: HallOfFamePerson }) {
  const body = (
    <>
      <Avatar src={person.avatarUrl} name={person.name} size={36} />
      <span className={styles.personName}>{person.name}</span>
      {person.captain && <span className={styles.badge} data-kind="captain">隊長</span>}
      {person.contributionRank && <span className={styles.badge} data-rank={person.contributionRank}>貢獻第 {person.contributionRank} 名</span>}
    </>
  );
  const marks = { 'data-captain': person.captain ? '' : undefined, 'data-rank': person.contributionRank ?? undefined };
  return person.userId !== null
    ? <Link className={styles.person} to={`/players/${person.userId}`} {...marks}>{body}</Link>
    : <span className={styles.person} {...marks}>{body}</span>;
}

function Placement({ placement, placings, photoUrl }: { placement: HallOfFamePlacement; placings: HallOfFamePlacing[]; photoUrl: string | undefined }) {
  return (
    <li className={styles.placement} data-placement={placement}>
      <p className={styles.place}>
        <span className={`${passWide} ${styles.placeEn}`} aria-hidden="true">{PLACE_EN[placement]}</span>
        <span className={styles.placeZh}>{HALL_OF_FAME_PLACEMENT_LABELS[placement]}</span>
      </p>
      <div className={styles.placeBody}>
        {photoUrl && <img className={styles.placementPhoto} src={photoUrl} alt={`${HALL_OF_FAME_PLACEMENT_LABELS[placement]}獨照`} width={1200} height={1200} />}
        {placings.map((placing, index) => (
          <div key={index} className={styles.placing}>
            {placing.team && (
              <p className={styles.team}>
                <Avatar src={placing.team.logoUrl} name={placing.team.name} size={40} />
                <strong>{placing.team.name}</strong>
              </p>
            )}
            {placing.people.length > 0 && (
              <ul className={styles.people}>
                {placing.people.slice(0, HALL_OF_FAME_TEAM_MAX_PEOPLE).map((person, i) => <li key={i}><Person person={person} /></li>)}
              </ul>
            )}
          </div>
        ))}
      </div>
    </li>
  );
}

/** 名人堂項目：左側說明與前三名，右側（手機在上）是名人堂登入證 */
export function HallOfFameEntryPage() {
  const { id } = useParams();
  const entry = useResource<HallOfFameDetail>(id ? `/dojo/hall-of-fame/${id}` : null);
  const { member } = useApp();
  if (entry.status === 404) return <NotFoundPage />;
  const data = entry.data;
  if (!data) {
    return <div className="page">{entry.error ? <ErrorNote message={entry.error} onRetry={entry.reload} /> : <Loading label="正在載入名人堂" />}</div>;
  }
  const honoree = findHonoree(data, member?.id);
  const back = data.category === 'team' ? '/hall-of-fame?tab=team' : '/hall-of-fame';

  return (
    <div className={`page ${passTheme}`} data-m1="">
      <PassHero
        eyebrow={`FUNPLANET · 名人堂 · ${HALL_OF_FAME_CATEGORY_LABELS[data.category]}`}
        word="Hall of"
        punch="Fame."
        title={data.title}
        aside={<Link to={back} className={styles.back}>回到名人堂</Link>}
      />
      <div className={styles.passGrid}>
        <div className={styles.passCard}>
          <PassCard
            titleId="hall-of-fame-title"
            kicker="Hall of Fame"
            no={data.achievedOn.slice(0, 4)}
            badge={HALL_OF_FAME_KIND_LABELS[data.kind]}
            badgeOn
            gold
            media={<span className={styles.passPhoto}><HallOfFamePhoto photoUrl={data.photoUrl} frame={data.frame} alt={`${data.title}　${data.champion}`} /></span>}
            name={data.champion || data.title}
            team={data.title}
            best={{ rank: 1, eventName: data.event?.name ?? data.season?.name ?? data.title, date: `${data.achievedOn}T12:00:00+08:00` }}
          />
        </div>
        <div className={styles.passCopy}>
          {honoree && <HallOfFameShareButton entry={data} honoree={honoree} />}
          <section>
            <PassSectionHead en="Podium" zh="前三名" />
            <ul className={styles.podium}>
              {([1, 2, 3] as const).map((placement) => {
                const placings = data.placings.filter((placing) => placing.placement === placement);
                return placings.length > 0 && (
                  <Placement key={placement} placement={placement} placings={placings} photoUrl={data.placementPhotos[placement]} />
                );
              })}
            </ul>
          </section>
          <section>
            <PassSectionHead en="Story" zh="紀錄" />
            <dl className={styles.facts}>
              <div><dt className={passWide}>Type</dt><dd>{HALL_OF_FAME_KIND_LABELS[data.kind]}</dd></div>
              <div><dt className={passWide}>Date</dt><dd>{data.achievedOn.replaceAll('-', '.')}</dd></div>
              {data.season && <div><dt className={passWide}>Season</dt><dd>{data.season.name}</dd></div>}
              {data.event && <div><dt className={passWide}>Event</dt><dd><Link to={`/events/${data.event.id}`}>{data.event.name}</Link></dd></div>}
            </dl>
            {data.description && <p className={styles.story}>{data.description}</p>}
          </section>
        </div>
      </div>
    </div>
  );
}
