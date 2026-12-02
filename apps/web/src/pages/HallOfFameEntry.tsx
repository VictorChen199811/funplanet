import {
  HALL_OF_FAME_CATEGORY_LABELS,
  HALL_OF_FAME_KIND_LABELS,
  HALL_OF_FAME_PLACEMENT_LABELS,
  HALL_OF_FAME_TEAM_HONOR_PEOPLE,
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
const SQUAD_EN: Record<HallOfFamePlacement, string> = { 1: 'Champions', 2: 'Runners-up', 3: 'Third Place' };

/** 核心成員：隊長排最前，接著貢獻度 1、2、3 名 */
function coreOrder(person: HallOfFamePerson) {
  return person.captain ? 0 : person.contributionRank ?? 9;
}

/** 核心成員大卡：大頭像、光環、角色標籤 */
function CoreMember({ person }: { person: HallOfFamePerson }) {
  const rank = person.contributionRank;
  const roles = [person.captain && 'Captain', rank && `MVP ${rank}`].filter((r): r is string => Boolean(r));
  const label = [person.captain && '隊長', rank && `貢獻第 ${rank} 名`].filter(Boolean).join('、');
  const body = (
    <>
      <span className={styles.coreRing}><Avatar src={person.avatarUrl} name={person.name} size={52} /></span>
      <span className={`${passWide} ${styles.coreRole}`} title={label}>
        {roles.map((r) => <span key={r}>{r}</span>)}
      </span>
      <span className={styles.coreName}>{person.name}</span>
    </>
  );
  const marks = { 'data-captain': person.captain ? '' : undefined, 'data-rank': person.contributionRank ?? undefined };
  return person.userId !== null
    ? <Link className={styles.core} to={`/players/${person.userId}`} {...marks}>{body}</Link>
    : <span className={styles.core} {...marks}>{body}</span>;
}

/** 其餘隊員：編號小籤條 */
function RosterMember({ person, no }: { person: HallOfFamePerson; no: number }) {
  const body = (
    <>
      <span className={`${passWide} ${styles.rosterNo}`} aria-hidden="true">{String(no).padStart(2, '0')}</span>
      <Avatar src={person.avatarUrl} name={person.name} size={28} />
      <span className={styles.rosterName}>{person.name}</span>
    </>
  );
  return person.userId !== null
    ? <Link className={styles.roster} to={`/players/${person.userId}`}>{body}</Link>
    : <span className={styles.roster}>{body}</span>;
}

/** 榮譽陣容以外的隊員：只有頭像與名字的小籤，和榮譽陣容分開列 */
function SquadMember({ person }: { person: HallOfFamePerson }) {
  const body = (
    <>
      <Avatar src={person.avatarUrl} name={person.name} size={24} />
      <span className={styles.rosterName}>{person.name}</span>
    </>
  );
  return person.userId !== null
    ? <Link className={styles.member} to={`/players/${person.userId}`}>{body}</Link>
    : <span className={styles.member}>{body}</span>;
}

/** 戰隊陣容卡：隊徽橫幅、核心成員、榮譽陣容（前 8 位）編號名單，其餘隊員另列 */
function TeamCard({ placement, placing }: { placement: HallOfFamePlacement; placing: HallOfFamePlacing }) {
  const team = placing.team!;
  const people = placing.people;
  const honor = people.slice(0, HALL_OF_FAME_TEAM_HONOR_PEOPLE);
  const core = people.filter((p) => p.captain || p.contributionRank).sort((a, b) => coreOrder(a) - coreOrder(b));
  const roster = honor.filter((p) => !core.includes(p));
  const others = people.slice(HALL_OF_FAME_TEAM_HONOR_PEOPLE).filter((p) => !core.includes(p));
  const name = team.id !== null ? <Link to={`/teams/${team.id}`}>{team.name}</Link> : team.name;
  return (
    <article className={styles.squad} data-placement={placement}>
      <div className={styles.squadFace}>
        <span className={`${passWide} ${styles.squadWatermark}`} aria-hidden="true">{String(placement).padStart(2, '0')}</span>
        <header className={styles.squadHead}>
          <span className={styles.crest}><Avatar src={team.logoUrl} name={team.name} size={72} /></span>
          <div className={styles.squadTitle}>
            <p className={styles.squadKicker}>
              <span className={passWide}>{PLACE_EN[placement]}</span>
              <span>{HALL_OF_FAME_PLACEMENT_LABELS[placement]}</span>
            </p>
            <h3 className={styles.squadName}>{name}</h3>
            <p className={`${passWide} ${styles.squadMeta}`}>{SQUAD_EN[placement]} · {people.length} Members</p>
          </div>
        </header>
        {core.length > 0 && (
          <ul className={styles.coreList}>
            {core.map((person, i) => <li key={i}><CoreMember person={person} /></li>)}
          </ul>
        )}
        {roster.length > 0 && (
          <ul className={styles.rosterList}>
            {roster.map((person, i) => <li key={i}><RosterMember person={person} no={core.length + i + 1} /></li>)}
          </ul>
        )}
        {others.length > 0 && (
          <section className={styles.members} aria-label="其他隊員">
            <p className={styles.membersHead}>
              <span className={passWide}>Squad</span>
              <span>其他隊員 {others.length} 位</span>
            </p>
            <ul className={styles.memberList}>
              {others.map((person, i) => <li key={i}><SquadMember person={person} /></li>)}
            </ul>
          </section>
        )}
      </div>
    </article>
  );
}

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
  if (placings.every((placing) => placing.team)) {
    return (
      <li className={styles.squadPlacement}>
        {photoUrl && <img className={styles.placementPhoto} src={photoUrl} alt={`${HALL_OF_FAME_PLACEMENT_LABELS[placement]}獨照`} width={1200} height={1200} />}
        {placings.map((placing, index) => <TeamCard key={index} placement={placement} placing={placing} />)}
      </li>
    );
  }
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
                {placing.people.map((person, i) => <li key={i}><Person person={person} /></li>)}
              </ul>
            )}
          </div>
        ))}
      </div>
    </li>
  );
}

/** 戰隊類別一個名次一頁：有填戰隊的名次 */
function teamPages(data: HallOfFameDetail): HallOfFamePlacement[] {
  if (data.category !== 'team') return [];
  return ([1, 2, 3] as const).filter((placement) => data.placings.some((placing) => placing.placement === placement && placing.team));
}

/** 名人堂項目：左側說明與名次，右側（手機在上）是名人堂登入證。戰隊類別冠亞季軍各一頁 */
export function HallOfFameEntryPage() {
  const { id, placement: placementParam } = useParams();
  const entry = useResource<HallOfFameDetail>(id ? `/dojo/hall-of-fame/${id}` : null);
  const { member } = useApp();
  if (entry.status === 404) return <NotFoundPage />;
  const data = entry.data;
  if (!data) {
    return <div className="page">{entry.error ? <ErrorNote message={entry.error} onRetry={entry.reload} /> : <Loading label="正在載入名人堂" />}</div>;
  }
  const pages = teamPages(data);
  const page = pages.length > 0 ? (placementParam ? pages.find((p) => String(p) === placementParam) : pages[0]) : undefined;
  // 個人類別沒有分頁；戰隊類別的名次不存在時顯示找不到
  if (placementParam && !page) return <NotFoundPage />;

  const pagePlacings = page ? data.placings.filter((placing) => placing.placement === page) : data.placings;
  const honoree = findHonoree({ ...data, placings: pagePlacings }, member?.id);
  const back = data.category === 'team' ? '/hall-of-fame?tab=team' : '/hall-of-fame';
  // 名次頁用該名次獨照；冠軍頁沒有獨照時沿用項目照片，亞季軍不借冠軍的照片
  const photoUrl = page ? (data.placementPhotos[page] ?? (page === 1 ? data.photoUrl : null)) : data.photoUrl;
  const headline = page ? pagePlacings.map((placing) => placing.team!.name).join('、') : data.champion;
  const pageIndex = page ? pages.indexOf(page) : -1;
  const next = pageIndex >= 0 ? pages[pageIndex + 1] : undefined;
  const prev = pageIndex > 0 ? pages[pageIndex - 1] : undefined;
  const pageLink = (placement: HallOfFamePlacement) => `/hall-of-fame/${data.id}/${placement}`;

  return (
    <div className={`page ${passTheme}`} data-m1="">
      <div className={styles.goldSweep} aria-hidden="true" />
      <PassHero
        eyebrow={`FUNPLANET · 名人堂 · ${HALL_OF_FAME_CATEGORY_LABELS[data.category]}`}
        word="Hall of"
        punch="Fame."
        title={data.title}
        aside={<Link to={back} className={styles.back}>回到名人堂</Link>}
      />
      {pages.length > 1 && (
        <nav className="tabs" aria-label="名次">
          {pages.map((placement) => (
            <Link key={placement} to={pageLink(placement)} className="tab" aria-current={placement === page ? 'page' : undefined} replace>
              {HALL_OF_FAME_PLACEMENT_LABELS[placement]}
            </Link>
          ))}
        </nav>
      )}
      <div className={styles.passGrid}>
        <div className={styles.passCard}>
          <PassCard
            titleId="hall-of-fame-title"
            kicker="Hall of Fame"
            no={data.achievedOn.slice(0, 4)}
            badge={page ? HALL_OF_FAME_PLACEMENT_LABELS[page] : HALL_OF_FAME_KIND_LABELS[data.kind]}
            badgeOn
            gold={!page || page === 1}
            media={<span className={styles.passPhoto}><HallOfFamePhoto photoUrl={photoUrl} frame={data.frame} alt={`${data.title}　${headline}`} /></span>}
            name={headline || data.title}
            team={data.title}
            best={{ rank: page ?? 1, eventName: data.event?.name ?? data.season?.name ?? data.title, date: `${data.achievedOn}T12:00:00+08:00` }}
          />
        </div>
        <div className={styles.passCopy}>
          {honoree && <HallOfFameShareButton entry={data} honoree={honoree} />}
          {page ? (
            <section>
              <PassSectionHead en="Roster" zh="戰隊陣容" />
              <div className={styles.podium}>
                {pagePlacings.map((placing, index) => <TeamCard key={index} placement={page} placing={placing} />)}
              </div>
            </section>
          ) : (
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
          )}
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
          {(prev || next) && (
            <nav className="cluster" aria-label="切換名次">
              {prev && <Link className="btn btn-outline" to={pageLink(prev)}>上一頁：{HALL_OF_FAME_PLACEMENT_LABELS[prev]}</Link>}
              {next && <Link className="btn btn-outline" to={pageLink(next)}>下一頁：{HALL_OF_FAME_PLACEMENT_LABELS[next]}</Link>}
            </nav>
          )}
        </div>
      </div>
    </div>
  );
}
