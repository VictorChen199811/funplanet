import { TITLE_CATEGORIES, TITLE_CATEGORY_LABELS, type Member, type TitleBoard, type TitleView } from '@funplanet/shared';
import { useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Link } from 'react-router';
import { ErrorNote, Loading } from '../components/marks';
import { TitleBadge } from '../components/TitleBadge';
import { put } from '../lib/api';
import { useApp } from '../lib/app';
import { formatDate } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import styles from './Titles.module.css';

/** 刻度軌：一格代表一場、一次或一分，填滿就取得 */
function Rail({ title }: { title: TitleView }) {
  const filled = title.unlocked ? title.target : (title.current ?? 0);
  return (
    <span className={title.unlocked ? styles.railDone : styles.rail} style={{ '--n': title.target } as CSSProperties} aria-hidden="true">
      {Array.from({ length: title.target }, (_, i) => (
        <span key={i} className={i < filled ? styles.notchOn : styles.notch} style={{ '--i': i } as CSSProperties} />
      ))}
    </span>
  );
}

function TitleRow({
  title,
  signedIn,
  equipped,
  busy,
  onEquip,
}: {
  title: TitleView;
  signedIn: boolean;
  equipped: boolean;
  busy: boolean;
  onEquip: (id: string | null) => void;
}) {
  return (
    <li className={equipped ? styles.worn : title.unlocked ? styles.got : styles.row} data-title-category={title.category}>
      <div className={styles.rowHead}>
        <h3 className={styles.name}>
          <TitleBadge title={title} />
        </h3>
        {signedIn && !title.unlocked && (
          <span className={`${styles.count} num`}>
            {title.current}
            <span className={styles.of}> / {title.target}</span>
          </span>
        )}
        {title.unlocked && (
          <span className={styles.when}>{title.unlockedAt ? `${formatDate(title.unlockedAt)} 取得` : '已取得'}</span>
        )}
      </div>
      <p className={styles.desc}>
        {title.description}
        <span className={styles.holders}>{title.holders > 0 ? `${title.holders} 人取得` : '還沒有人取得'}</span>
      </p>
      {signedIn && title.target > 1 && <Rail title={title} />}
      {title.unlocked && (
        <div className={styles.actions}>
          {equipped ? (
            <>
              <span className={styles.wearing}>配戴中</span>
              <button type="button" className="btn-link" disabled={busy} onClick={() => onEquip(null)}>
                取下
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-outline btn-small" disabled={busy} onClick={() => onEquip(title.id)}>
              配戴這個稱號
            </button>
          )}
        </div>
      )}
    </li>
  );
}

/** 跟排名上的樣子一樣：名字旁邊掛著配戴的稱號 */
function Nameplate({ member, board, glint }: { member: Member; board: TitleBoard; glint: boolean }) {
  const got = board.titles.filter((t) => t.unlocked).length;
  return (
    <section className={styles.plate} aria-label="你的稱號">
      <p className={styles.plateName}>
        <span>{member.displayName}</span>
        {member.title ? (
          <TitleBadge key={member.title.id} title={member.title} glint={glint} className={styles.plateTitle} />
        ) : (
          <span className={styles.plateEmpty}>還沒配戴稱號</span>
        )}
      </p>
      <p className={styles.plateMeta}>
        已取得 <span className="num">{got}</span> / <span className="num">{board.titles.length}</span> 個稱號。配戴的稱號會顯示在排名上你的名字旁邊。
      </p>
    </section>
  );
}

const FILTERS = [
  { id: 'all', label: '全部' },
  { id: 'got', label: '已取得' },
  { id: 'todo', label: '未取得' },
] as const;

type Filter = (typeof FILTERS)[number]['id'];

export function TitlesPage() {
  const { member, setMember } = useApp();
  const board = useResource<TitleBoard>(`/dojo/titles${member ? `?u=${member.id}` : ''}`);
  const [filter, setFilter] = useState<Filter>('all');
  const [justEquipped, setJustEquipped] = useState(false);
  const equip = useAction((titleId: string | null) => put<Member>('/members/me/title', { titleId }));
  const data = board.data;
  const signedIn = Boolean(data?.signedIn && member);

  const onEquip = async (titleId: string | null) => {
    const m = await equip.run(titleId);
    if (!m || !data) return;
    setMember(m);
    setJustEquipped(true);
    board.setData({ ...data, equippedId: m.title?.id ?? null });
  };

  const shown = (data?.titles ?? []).filter((t) => (filter === 'got' ? t.unlocked : filter === 'todo' ? !t.unlocked : true));
  const counts: Record<Filter, number> = {
    all: data?.titles.length ?? 0,
    got: data?.titles.filter((t) => t.unlocked).length ?? 0,
    todo: data?.titles.filter((t) => !t.unlocked).length ?? 0,
  };

  const onFilterKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = FILTERS.findIndex((f) => f.id === filter);
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = FILTERS[(index + step + FILTERS.length) % FILTERS.length]!;
    setFilter(next.id);
    document.getElementById(`title-filter-${next.id}`)?.focus();
  };

  return (
    <div className="page">
      <h1 className="page-title">稱號</h1>
      <p className="page-lede">
        符合條件就自動取得。參賽、名次與對戰類只計實際上場至少 {data?.minParticipants ?? 8} 人、已結算的賽事；戰隊積分不限人數。
      </p>

      {board.loading && !data && <Loading label="正在載入稱號" />}
      {board.error && <ErrorNote message={board.error} onRetry={board.reload} />}

      {data && member && signedIn && <Nameplate member={member} board={data} glint={justEquipped} />}
      {data && !member && (
        <p className={styles.guest}>
          <Link to="/account?next=/titles">登入</Link>後可以看到自己的進度，並選一個稱號掛在名字旁。
        </p>
      )}

      {data && signedIn && (
        <div className="tabs" role="tablist" aria-label="篩選稱號" onKeyDown={onFilterKey}>
          {FILTERS.map((f) => (
            <button
              key={f.id}
              id={`title-filter-${f.id}`}
              type="button"
              role="tab"
              className="tab"
              aria-selected={filter === f.id}
              aria-controls="title-list"
              tabIndex={filter === f.id ? 0 : -1}
              onClick={() => setFilter(f.id)}
            >
              {f.label}
              <span className={`${styles.tabCount} num`}>{counts[f.id]}</span>
            </button>
          ))}
        </div>
      )}

      {equip.error && <ErrorNote message={equip.error} />}

      {data && (
        <div id="title-list" role={signedIn ? 'tabpanel' : undefined} className={styles.groups}>
          {shown.length === 0 && (
            <p className={styles.empty}>
              {filter === 'got' ? '還沒有取得稱號。完成第一場有效賽事，就會拿到「初次著陸」。' : '全部都取得了。'}
            </p>
          )}
          {TITLE_CATEGORIES.map((category) => {
            const rows = shown.filter((t) => t.category === category);
            if (rows.length === 0) return null;
            return (
              <section key={category} className={styles.group} aria-labelledby={`titles-${category}`}>
                <h2 id={`titles-${category}`} className={styles.groupTitle}>
                  {TITLE_CATEGORY_LABELS[category]}
                </h2>
                <ul className={styles.list}>
                  {rows.map((t) => (
                    <TitleRow
                      key={t.id}
                      title={t}
                      signedIn={signedIn}
                      equipped={data.equippedId === t.id}
                      busy={equip.pending}
                      onEquip={onEquip}
                    />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
