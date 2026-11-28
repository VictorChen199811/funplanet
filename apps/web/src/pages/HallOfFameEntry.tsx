import {
  HALL_OF_FAME_CATEGORY_LABELS,
  HALL_OF_FAME_KIND_LABELS,
  HALL_OF_FAME_PLACEMENT_LABELS,
  type HallOfFameDetail,
  type HallOfFamePerson,
  type HallOfFamePlacement,
  type HallOfFamePlacing,
} from '@funplanet/shared';
import { Link, useParams } from 'react-router';
import { Avatar } from '../components/Avatar';
import { HallOfFamePhoto } from '../components/HallOfFamePhoto';
import { ErrorNote, Loading } from '../components/marks';
import { formatDate } from '../lib/format';
import { useResource } from '../lib/hooks';
import { NotFoundPage } from './NotFound';
import styles from './HallOfFame.module.css';

function Person({ person }: { person: HallOfFamePerson }) {
  const body = (
    <>
      <Avatar src={person.avatarUrl} name={person.name} size={40} />
      <span className={styles.personName}>{person.name}</span>
    </>
  );
  return person.userId !== null
    ? <Link className={styles.person} to={`/players/${person.userId}`}>{body}</Link>
    : <span className={styles.person}>{body}</span>;
}

function Placement({ placement, placings, photoUrl }: { placement: HallOfFamePlacement; placings: HallOfFamePlacing[]; photoUrl: string | undefined }) {
  return (
    <section className={styles.placement} data-placement={placement} aria-labelledby={`hof-place-${placement}`}>
      <h2 id={`hof-place-${placement}`} className={styles.medal}>
        <span className={styles.medalMark} aria-hidden="true">{placement}</span>
        {HALL_OF_FAME_PLACEMENT_LABELS[placement]}
      </h2>
      {photoUrl && <img className={styles.placementPhoto} src={photoUrl} alt={`${HALL_OF_FAME_PLACEMENT_LABELS[placement]}獨照`} width={1200} height={1200} loading="lazy" decoding="async" />}
      {placings.map((placing, index) => (
        <div key={index} className={styles.placing}>
          {placing.team && (
            <p className={styles.team}>
              <Avatar src={placing.team.logoUrl} name={placing.team.name} size={44} />
              <strong>{placing.team.name}</strong>
            </p>
          )}
          {placing.people.length > 0 && (
            <ul className={styles.people}>
              {placing.people.map((person, i) => <li key={i}><Person person={person} /></li>)}
            </ul>
          )}
        </div>
      ))}
    </section>
  );
}

/** 名人堂項目：大照片、收錄原因與前三名 */
export function HallOfFameEntryPage() {
  const { id } = useParams();
  const entry = useResource<HallOfFameDetail>(id ? `/dojo/hall-of-fame/${id}` : null);
  if (entry.status === 404) return <NotFoundPage />;
  const data = entry.data;
  const back = data?.category === 'team' ? '/hall-of-fame?tab=team' : '/hall-of-fame';

  return (
    <div className={`page ${styles.page}`}>
      <p className={styles.crumb}><Link className="btn-link" to={back}>← 名人堂</Link></p>
      {entry.loading && !data && <Loading />}
      {entry.error && entry.status !== 404 && <ErrorNote message={entry.error} onRetry={entry.reload} />}
      {data && (
        <article className={styles.detail}>
          <div className={styles.detailPhoto}>
            <HallOfFamePhoto photoUrl={data.photoUrl} frame={data.frame} alt={`${data.title}　${data.champion}`} />
          </div>
          <div className={styles.detailBody}>
            <p className={styles.tags}>
              <span className={styles.tag}>{HALL_OF_FAME_CATEGORY_LABELS[data.category]}</span>
              <span className={styles.tag}>{HALL_OF_FAME_KIND_LABELS[data.kind]}</span>
            </p>
            <h1 className="page-title">{data.title}</h1>
            <p className={styles.meta}>
              <time dateTime={data.achievedOn}>{formatDate(`${data.achievedOn}T12:00:00+08:00`)}</time>
              {data.season && <span>{data.season.name}</span>}
              {data.event && <Link to={`/events/${data.event.id}`}>賽事紀錄</Link>}
            </p>
            {data.description && <p className={styles.description}>{data.description}</p>}
            {([1, 2, 3] as const).map((placement) => {
              const placings = data.placings.filter((placing) => placing.placement === placement);
              return placings.length > 0 && (
                <Placement key={placement} placement={placement} placings={placings} photoUrl={data.placementPhotos[placement]} />
              );
            })}
          </div>
        </article>
      )}
    </div>
  );
}
