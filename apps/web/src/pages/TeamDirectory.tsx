import type { Member, TeamDirectoryEntry } from '@funplanet/shared';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Avatar } from '../components/Avatar';
import { ErrorNote, Loading } from '../components/marks';
import { useApp } from '../lib/app';
import { useResource } from '../lib/hooks';
import styles from './TeamDirectory.module.css';

type SortKey = 'rank' | 'members' | 'newest';

const SORTS: { id: SortKey; label: string }[] = [
  { id: 'rank', label: '本季名次' },
  { id: 'members', label: '人數最多' },
  { id: 'newest', label: '最新建立' },
];

type Status = 'requested' | 'open' | 'full' | 'paused';

const STATUS_LABEL: Record<Status, string> = {
  requested: '已申請',
  open: '招募中',
  full: '已額滿',
  paused: '暫停招募',
};

function statusOf(t: TeamDirectoryEntry, requestedId: number | undefined): Status {
  if (t.id === requestedId) return 'requested';
  if (!t.recruit.recruiting) return 'paused';
  return t.full ? 'full' : 'open';
}

/** 能申請的排前面，其次是額滿，暫停招募的放最後 */
const STATUS_ORDER: Record<Status, number> = { requested: 0, open: 1, full: 2, paused: 3 };

function compareBy(sort: SortKey) {
  return (a: TeamDirectoryEntry, b: TeamDirectoryEntry): number => {
    if (sort === 'members' && a.memberCount !== b.memberCount) return b.memberCount - a.memberCount;
    if (sort === 'newest' && a.createdAt !== b.createdAt) return b.createdAt.localeCompare(a.createdAt);
    // 名次：有名次的照名次排，還沒有積分的排在後面
    if (a.rank !== b.rank) return a.rank === null ? 1 : b.rank === null ? -1 : a.rank - b.rank;
    return a.name.localeCompare(b.name, 'zh-Hant');
  };
}

function matches(t: TeamDirectoryEntry, query: string): boolean {
  if (!query) return true;
  const q = query.toLowerCase();
  return [t.name, t.captainName ?? '', t.recruit.message, t.description].some((text) => text.toLowerCase().includes(q));
}

function TeamCard({ team, status, venueName }: { team: TeamDirectoryEntry; status: Status; venueName: string | null }) {
  const limit = team.recruit.memberLimit;
  return (
    <li>
      <Link to={`/teams/${team.id}`} className={styles.card} aria-label={`${team.name}，${STATUS_LABEL[status]}，查看戰隊頁`}>
        <Avatar src={team.logoUrl} name={team.name} size={56} />
        <span className={styles.body}>
          <span className={styles.head}>
            <span className={styles.name}>{team.name}</span>
            <span className={`${styles.status} ${styles[status]}`}>{STATUS_LABEL[status]}</span>
          </span>
          <span className={styles.meta}>
            {team.captainName && <span>隊長 {team.captainName}</span>}
            <span className="num">
              {team.memberCount}
              {limit !== null && ` / ${limit}`} 人
            </span>
            {team.rank !== null ? (
              <span className="num">
                本季第 {team.rank} 名・{team.points} 分
              </span>
            ) : (
              <span>本季還沒有積分</span>
            )}
            {venueName && <span>{venueName}</span>}
          </span>
          {team.recruit.message && <span className={styles.message}>{team.recruit.message}</span>}
          {team.description && <span className={styles.intro}>{team.description}</span>}
        </span>
        <span className={styles.go} aria-hidden="true">
          看戰隊頁 →
        </span>
      </Link>
    </li>
  );
}

/** 找戰隊：搜尋、篩選、排序後列出戰隊卡片，點進戰隊頁看完整介紹再申請 */
export function TeamDirectory({ member }: { member: Member }) {
  const { config } = useApp();
  const list = useResource<TeamDirectoryEntry[]>('/dojo/team-directory');
  const [query, setQuery] = useState('');
  const [venue, setVenue] = useState('');
  const [sort, setSort] = useState<SortKey>('rank');
  const [showPaused, setShowPaused] = useState(false);
  const requestedId = member.teamRequest?.teamId;
  const venues = config.venues;
  const venueName = (id: string | null) => (venues.length > 1 && id ? (venues.find((v) => v.id === id)?.name ?? null) : null);

  const shown = useMemo(() => {
    const q = query.trim();
    return (list.data ?? [])
      .map((team) => ({ team, status: statusOf(team, requestedId) }))
      .filter(({ team, status }) => (showPaused || status !== 'paused') && (!venue || team.venueId === venue) && matches(team, q))
      .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || compareBy(sort)(a.team, b.team));
  }, [list.data, query, venue, sort, showPaused, requestedId]);

  if (!list.data) {
    return list.error ? <ErrorNote message={list.error} onRetry={list.reload} /> : <Loading label="正在載入戰隊" />;
  }

  const recruitingCount = list.data.filter((t) => t.recruit.recruiting).length;
  const filtered = query.trim() !== '' || venue !== '';

  if (list.data.length === 0 || (recruitingCount === 0 && !showPaused && !requestedId)) {
    return (
      <div className="stack">
        <p className="section-note">
          {list.data.length === 0 ? '目前還沒有戰隊，可以自己建立第一支。' : '目前沒有開放招募的戰隊，可以先看看各隊的介紹，等開放後再申請。'}
        </p>
        {list.data.length > 0 && (
          <div>
            <button type="button" className="btn btn-outline btn-small" onClick={() => setShowPaused(true)}>
              看看所有戰隊
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={styles.directory}>
      <div className={styles.controls} role="search" aria-label="找戰隊">
        <label className={`field ${styles.search}`}>
          <span className="field-label">搜尋</span>
          <input className="input" type="search" value={query} placeholder="隊名、隊長或招募標語" onChange={(e) => setQuery(e.target.value)} />
        </label>
        {venues.length > 1 && (
          <label className="field">
            <span className="field-label">場館</span>
            <select className="select" value={venue} onChange={(e) => setVenue(e.target.value)}>
              <option value="">全部場館</option>
              {venues.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="field">
          <span className="field-label">排序</span>
          <select className="select" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
            {SORTS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label className={`check ${styles.pausedToggle}`}>
          <input type="checkbox" checked={showPaused} onChange={(e) => setShowPaused(e.target.checked)} />
          也顯示暫停招募的戰隊
        </label>
      </div>

      <p className={styles.count} role="status">
        共 <span className="num">{shown.length}</span> 支戰隊
      </p>

      {shown.length === 0 ? (
        <div className="stack">
          <p className="section-note">找不到符合條件的戰隊，換個關鍵字或場館試試。</p>
          {filtered && (
            <div>
              <button
                type="button"
                className="btn btn-outline btn-small"
                onClick={() => {
                  setQuery('');
                  setVenue('');
                }}
              >
                清除搜尋條件
              </button>
            </div>
          )}
        </div>
      ) : (
        <ul className={styles.cards}>
          {shown.map(({ team, status }) => (
            <TeamCard key={team.id} team={team} status={status} venueName={venueName(team.venueId)} />
          ))}
        </ul>
      )}
    </div>
  );
}
