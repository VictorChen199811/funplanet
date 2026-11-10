import { TITLE_CATEGORIES, TITLE_CATEGORY_LABELS, type Member, type TitleBoard, type TitleView } from '@funplanet/shared';
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Link } from 'react-router';
import { ErrorNote, Loading } from '../components/marks';
import { TitleBadge } from '../components/TitleBadge';
import { Avatar } from '../components/Avatar';
import { Nickname } from '../components/Nickname';
import { titleAppearance } from '../components/titleAppearance';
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
  member,
  onPreview,
}: {
  title: TitleView;
  signedIn: boolean;
  equipped: boolean;
  busy: boolean;
  onEquip: (id: string | null) => void;
  member: Member | null;
  onPreview: (title: TitleView) => void;
}) {
  return (
    <li className={equipped ? styles.worn : title.unlocked ? styles.got : styles.row} data-title-category={title.category}>
      <button type="button" className={styles.previewAvatar} onClick={() => onPreview(title)} aria-label={`預覽「${title.name}」頭像框與暱稱特效`} aria-haspopup="dialog">
        <Avatar src={member?.avatarUrl ?? null} name={member?.displayName ?? '星'} title={title} size={64} animated={false} />
      </button>
      <div className={styles.rowContent}>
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
        <div className={styles.actions}>
          <button type="button" className="btn-link" onClick={() => onPreview(title)} aria-haspopup="dialog">預覽外觀</button>
          {signedIn && title.unlocked && (equipped ? (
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
          ))}
        </div>
      </div>
    </li>
  );
}

/** Preview uses exactly the same identity components as the account and ranking. */
function AppearancePreview({ title, member, equipped, busy, error, onEquip, onClose }: {
  title: TitleView;
  member: Member | null;
  equipped: boolean;
  busy: boolean;
  error: string | null;
  onEquip: (id: string | null) => void;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const labelId = useId();
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      node.close();
      document.body.style.overflow = overflow;
    };
  }, []);

  return (
    <dialog ref={dialog} className={styles.previewDialog} aria-labelledby={labelId} onClose={(event) => { if (!event.currentTarget.open) onClose(); }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className={styles.previewBody}>
        <div className={styles.previewHeader}>
          <h2 id={labelId}>{title.name}</h2>
          <button type="button" className="btn-link" onClick={onClose} autoFocus>關閉</button>
        </div>
        <div className={styles.previewStage}>
          <Avatar src={member?.avatarUrl ?? null} name={member?.displayName ?? '星'} title={title} size={132} />
          <p className={styles.previewName}><Nickname name={member?.displayName ?? '星際選手'} title={title} /></p>
          <TitleBadge title={title} />
        </div>
        <p className={styles.appearanceLabel}>{titleAppearance(title)?.label}</p>
        <p className={styles.previewDesc}>{title.description}</p>
        <p className={styles.previewHint}>配戴後，頭像框與暱稱特效會一起顯示在個人頁與排名。</p>
        {error && <ErrorNote message={error} />}
        <div className={styles.previewActions}>
          {!member ? <Link className="btn" to="/account?next=/titles">登入查看解鎖進度</Link> : !title.unlocked ? (
            <p className="muted">尚未解鎖{title.current !== null && `，目前進度 ${title.current} / ${title.target}`}。</p>
          ) : equipped ? (
            <><span role="status">配戴中</span><button type="button" className="btn-link" disabled={busy} onClick={() => onEquip(null)}>取下</button></>
          ) : <button type="button" className="btn" disabled={busy} onClick={() => onEquip(title.id)}>{busy ? '配戴中…' : '配戴這個稱號'}</button>}
        </div>
      </div>
    </dialog>
  );
}

function Nameplate({ member, board, glint }: { member: Member; board: TitleBoard; glint: boolean }) {
  const got = board.titles.filter((t) => t.unlocked).length;
  return (
    <section className={styles.plate} aria-label="你的稱號">
      <div className={styles.plateHero}>
        <Avatar src={member.avatarUrl} name={member.displayName} title={member.title} size={80} />
        <p className={styles.plateName}>
          <Nickname name={member.displayName} title={member.title} />
          {member.title ? (
            <TitleBadge key={member.title.id} title={member.title} glint={glint} className={styles.plateTitle} />
          ) : (
            <span className={styles.plateEmpty}>還沒配戴稱號</span>
          )}
        </p>
      </div>
      <p className={styles.plateMeta}>
        已取得 <span className="num">{got}</span> / <span className="num">{board.titles.length}</span> 個稱號。配戴時會同步套用專屬頭像框與暱稱特效。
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
  const [preview, setPreview] = useState<TitleView | null>(null);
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
          每個稱號都有專屬頭像框與暱稱特效。可以先預覽，<Link to="/account?next=/titles">登入</Link>後查看解鎖進度並配戴。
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
                      member={member}
                      onPreview={setPreview}
                    />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
      {preview && <AppearancePreview title={data?.titles.find((title) => title.id === preview.id) ?? preview} member={signedIn ? member : null} equipped={data?.equippedId === preview.id} busy={equip.pending} error={equip.error} onEquip={onEquip} onClose={() => setPreview(null)} />}
    </div>
  );
}
