import { TITLE_CATEGORIES, TITLE_CATEGORY_LABELS, type Member, type TitleBoard, type TitleCategory, type TitleTier, type TitleView } from '@funplanet/shared';
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ErrorNote, Loading } from '../components/marks';
import { TitleBadge } from '../components/TitleBadge';
import { Avatar } from '../components/Avatar';
import { Nickname } from '../components/Nickname';
import { wornTeamFrame } from '../components/teamFrames';
import { titleAppearance } from '../components/titleAppearance';
import { put } from '../lib/api';
import { resolveAvatarFrame, useAvatarFrames } from '../components/avatarFrameConfig';
import { useApp } from '../lib/app';
import { formatDate } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import styles from './Titles.module.css';
import { PassHero, passTheme } from '../components/PlayerPass';

/** 刻度軌最多畫幾格；目標更大時一格代表好幾分，手機上才排得下 */
const MAX_NOTCHES = 50;

/** 刻度軌：一格代表一場、一次或一分（目標很大時一格代表數分），填滿就取得 */
function Rail({ title }: { title: TitleView }) {
  const per = Math.ceil(title.target / MAX_NOTCHES);
  const notches = Math.ceil(title.target / per);
  const filled = title.unlocked ? notches : Math.floor((title.current ?? 0) / per);
  return (
    <span className={title.unlocked ? styles.railDone : styles.rail} style={{ '--n': notches } as CSSProperties} aria-hidden="true">
      {Array.from({ length: notches }, (_, i) => (
        <span key={i} className={i < filled ? styles.notchOn : styles.notch} style={{ '--i': i } as CSSProperties} />
      ))}
    </span>
  );
}

/** 成就頭像框的狀態；被自訂框或戰隊框蓋住時不算使用中，可以再套用一次換回來 */
interface FrameControl {
  enabled: boolean;
  /** 已選定這個框 */
  selected: boolean;
  /** 頭像目前顯示的就是這個框 */
  shown: boolean;
  busy: boolean;
  onFrame: (id: string | null) => void;
}

function TitleControls({ title, equipped, replacing, busy, onEquip, frame }: {
  title: TitleView;
  equipped: boolean;
  replacing: boolean;
  busy: boolean;
  onEquip: (id: string | null) => void;
  frame: FrameControl;
}) {
  return (
    <>
      <span className={styles.slot}>
        {equipped ? (
          <>
            <span className={styles.wearing} role="status">稱號配戴中</span>
            <button type="button" className="btn-link" disabled={busy} onClick={() => onEquip(null)}>取下稱號</button>
          </>
        ) : (
          <button type="button" className="btn btn-outline btn-small" disabled={busy} onClick={() => onEquip(title.id)}>
            {busy ? '更換中…' : replacing ? '換成這個稱號' : '配戴稱號'}
          </button>
        )}
      </span>
      {(frame.enabled || frame.selected) && (
        <span className={styles.slot}>
          {frame.selected && <span className={styles.wearing} role="status">{frame.shown ? '頭像框使用中' : frame.enabled ? '頭像框已選，暫未顯示' : '頭像框暫停使用'}</span>}
          {frame.enabled && !frame.shown && (
            <button type="button" className="btn btn-outline btn-small" disabled={frame.busy} onClick={() => frame.onFrame(title.id)}>
              {frame.busy ? '更換中…' : '套用頭像框'}
            </button>
          )}
          {frame.selected && (
            <button type="button" className="btn-link" disabled={frame.busy} onClick={() => frame.onFrame(null)}>取下頭像框</button>
          )}
        </span>
      )}
    </>
  );
}

function TitleRow({
  title,
  signedIn,
  equipped,
  replacing,
  busy,
  onEquip,
  frame,
  member,
  onPreview,
}: {
  title: TitleView;
  signedIn: boolean;
  equipped: boolean;
  replacing: boolean;
  busy: boolean;
  onEquip: (id: string | null) => void;
  frame: FrameControl;
  member: Member | null;
  onPreview: (title: TitleView) => void;
}) {
  return (
    <li className={equipped ? styles.worn : title.unlocked ? styles.got : styles.row} data-title-category={title.category}>
      <button type="button" className={styles.previewAvatar} onClick={() => onPreview(title)} aria-label={`預覽「${title.name}」頭像框與暱稱特效`} aria-haspopup="dialog">
        <Avatar src={member?.avatarUrl ?? null} name={member?.displayName ?? '星'} titleFrameId={title.id} size={64} animated={false} />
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
          <button type="button" className="btn btn-outline btn-small" onClick={() => onPreview(title)} aria-haspopup="dialog">預覽外觀</button>
          {signedIn && title.unlocked && <TitleControls title={title} equipped={equipped} replacing={replacing} busy={busy} onEquip={onEquip} frame={frame} />}
        </div>
      </div>
    </li>
  );
}

/** Preview uses exactly the same identity components as the account and ranking. */
function AppearancePreview({ title, member, equipped, replacing, busy, error, onEquip, frame, onClose }: {
  title: TitleView;
  member: Member | null;
  equipped: boolean;
  replacing: boolean;
  busy: boolean;
  error: string | null;
  onEquip: (id: string | null) => void;
  frame: FrameControl;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const labelId = useId();
  const appearance = titleAppearance(title);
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
          <Avatar src={member?.avatarUrl ?? null} name={member?.displayName ?? '星'} titleFrameId={title.id} size={132} />
          <p className={styles.previewName}><Nickname name={member?.displayName ?? '星際選手'} title={title} /></p>
          <TitleBadge title={title} />
        </div>
        {appearance?.label && <p className={styles.appearanceLabel}>{appearance.label}</p>}
        <p className={styles.previewDesc}>{title.description}</p>
        <p className={styles.previewHint}>{title.category === 'season' ? '賽季稱號是紀念稱號，只有稱號與暱稱特效，沒有頭像框。' : title.category === 'challenge' ? '館主稱號在館主挑戰達到里程碑時取得，只有稱號與暱稱特效，沒有頭像框。' : '稱號（含暱稱特效）與頭像框可以分開設定，都會顯示在個人頁與排名。'}</p>
        {error && <ErrorNote message={error} />}
        <div className={styles.previewActions}>
          {!member ? <Link className="btn" to="/account?next=/titles">登入查看解鎖進度</Link> : !title.unlocked ? (
            <p className="muted">尚未解鎖{title.current !== null && `，目前進度 ${title.current} / ${title.target}`}。</p>
          ) : <TitleControls title={title} equipped={equipped} replacing={replacing} busy={busy} onEquip={onEquip} frame={frame} />}
        </div>
      </div>
    </dialog>
  );
}

const FILTERS = [
  { id: 'all', label: '全部' },
  { id: 'got', label: '已取得' },
  { id: 'todo', label: '未取得' },
] as const;

type Filter = (typeof FILTERS)[number]['id'];

const TIERS: readonly { id: TitleTier | 'all'; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 1, label: '一級' },
  { id: 2, label: '二級' },
  { id: 3, label: '三級' },
  { id: 4, label: '四級' },
  { id: 5, label: '五級' },
];

function isCategory(value: string | null): value is TitleCategory {
  return TITLE_CATEGORIES.includes(value as TitleCategory);
}

function moveSelection(event: KeyboardEvent<HTMLDivElement>, ids: readonly string[], current: string, choose: (id: string) => void) {
  const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
  if (!step) return;
  event.preventDefault();
  const index = ids.indexOf(current);
  const next = ids[(index + step + ids.length) % ids.length]!;
  choose(next);
  document.getElementById(next)?.focus();
}

export function TitlesPage() {
  const { member, setMember } = useApp();
  const board = useResource<TitleBoard>(`/dojo/titles${member ? `?u=${member.id}` : ''}`);
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<Filter>('all');
  const [preview, setPreview] = useState<TitleView | null>(null);
  const equip = useAction((titleId: string | null) => put<Member>('/members/me/title', { titleId }));
  const titleFrame = useAction((titleId: string | null) => put<Member>('/members/me/title-frame', { titleId }));
  const { frames } = useAvatarFrames();
  const data = board.data;
  const signedIn = Boolean(data?.signedIn && member);
  const requested = params.get('category');
  /** 預設不選分類，列出全部稱號；再點一次已選的分類會取消選取 */
  const category: TitleCategory | null = isCategory(requested) ? requested : null;
  const inScope = (title: TitleView) => category === null || title.category === category;
  const scopeLabel = category ? `「${TITLE_CATEGORY_LABELS[category]}」` : '全部分類';

  const tier = TIERS.find((item) => String(item.id) === params.get('tier')) ?? TIERS[0]!;

  const onEquip = async (titleId: string | null) => {
    const m = await equip.run(titleId);
    if (!m || !data) return;
    setMember(m);
    board.setData({ ...data, equippedId: m.title?.id ?? null });
  };

  const onTitleFrame = async (titleId: string | null) => {
    const m = await titleFrame.run(titleId);
    if (m) setMember(m);
  };

  const teamFrame = member ? wornTeamFrame(member.teamFrame, member.teamFrameRank) : undefined;
  const covered = Boolean(
    (member?.equippedFrameId && resolveAvatarFrame(frames, member.equippedFrameId)) || (teamFrame && resolveAvatarFrame(frames, teamFrame.id)),
  );
  const frameOf = (id: string): FrameControl => {
    const enabled = Boolean(resolveAvatarFrame(frames, id));
    return { enabled, selected: member?.equippedTitleFrameId === id, shown: enabled && !covered && member?.titleFrameId === id, busy: titleFrame.pending, onFrame: onTitleFrame };
  };

  const setCategory = (next: TitleCategory | null) => {
    const query = new URLSearchParams(params);
    if (next) query.set('category', next);
    else query.delete('category');
    setParams(query, { replace: true });
  };

  /** 等級記在網址上，換分類時保留 */
  const setTier = (next: string) => {
    const query = new URLSearchParams(params);
    if (next === 'all') query.delete('tier');
    else query.set('tier', next);
    setParams(query, { replace: true });
  };

  const shown = (data?.titles ?? []).filter((title) => (filter === 'got' ? title.unlocked : filter === 'todo' ? !title.unlocked : true));
  const inCategory = shown.filter(inScope);
  const rows = inCategory.filter((title) => tier.id === 'all' || title.tier === tier.id);
  const counts: Record<Filter, number> = {
    all: data?.titles.filter(inScope).length ?? 0,
    got: data?.titles.filter((title) => inScope(title) && title.unlocked).length ?? 0,
    todo: data?.titles.filter((title) => inScope(title) && !title.unlocked).length ?? 0,
  };
  const replacing = Boolean(data?.equippedId);

  return (
    <div className={`page ${passTheme}`} data-m1="">
      <PassHero
        eyebrow={signedIn && data ? `稱號 · 已取得 ${data.titles.filter((t) => t.unlocked).length} / ${data.titles.length}` : 'FUNPLANET · 稱號'}
        word="Title"
        punch="Badge."
        label="稱號"
        aside={
          member && (
            // 裝飾稱號、頭像框、背景版統一在「我的 › 裝飾」配戴；這裡只留一個小入口，不搶稱號列表的位置
            <Link to="/account?tab=style" className={styles.decorLink}>
              我的裝飾
              <span className={styles.decorArrow} aria-hidden="true" />
            </Link>
          )
        }
      />

      {board.loading && !data && <Loading label="正在載入稱號" />}
      {board.error && <ErrorNote message={board.error} onRetry={board.reload} />}

      {data && !member && (
        <p className={styles.guest}>
          成就稱號都有專屬頭像框與暱稱特效。可以先預覽，<Link to="/account?next=/titles">登入</Link>後查看解鎖進度並配戴。
        </p>
      )}

      {data && (
        <section className={styles.filters} aria-label="篩選稱號">
          {signedIn && (
            <div className={styles.status} role="radiogroup" aria-label={category ? '這個分類的取得狀態' : '全部稱號的取得狀態'} onKeyDown={(event) => moveSelection(event, FILTERS.map((item) => `title-filter-${item.id}`), `title-filter-${filter}`, (id) => setFilter(id.replace('title-filter-', '') as Filter))}>
              {FILTERS.map((item) => (
                <button
                  key={item.id}
                  id={`title-filter-${item.id}`}
                  type="button"
                  role="radio"
                  className={styles.statusOption}
                  aria-checked={filter === item.id}
                  tabIndex={filter === item.id ? 0 : -1}
                  onClick={() => setFilter(item.id)}
                >
                  {item.label}
                  <span className={`${styles.tabCount} num`}>{counts[item.id]}</span>
                </button>
              ))}
            </div>
          )}
          <div className={`tabs ${styles.categories}`} role="tablist" aria-label="稱號分類" onKeyDown={(event) => moveSelection(event, TITLE_CATEGORIES.map((item) => `title-category-${item}`), `title-category-${category ?? TITLE_CATEGORIES[0]}`, (id) => setCategory(id.replace('title-category-', '') as TitleCategory))}>
            {TITLE_CATEGORIES.map((item) => (
              <button
                key={item}
                id={`title-category-${item}`}
                type="button"
                role="tab"
                data-title-category={item}
                className={`tab ${styles.category}`}
                aria-selected={category === item}
                aria-controls="title-list"
                tabIndex={(category ?? TITLE_CATEGORIES[0]) === item ? 0 : -1}
                onClick={() => setCategory(category === item ? null : item)}
              >
                {TITLE_CATEGORY_LABELS[item]}
                <span className={`${styles.tabCount} num`}>{shown.filter((title) => title.category === item).length}</span>
              </button>
            ))}
          </div>
          <div className={styles.tiers} data-title-category={category ?? undefined} role="radiogroup" aria-label="稱號等級" onKeyDown={(event) => moveSelection(event, TIERS.map((item) => `title-tier-${item.id}`), `title-tier-${tier.id}`, (id) => setTier(id.replace('title-tier-', '')))}>
            {TIERS.map((item) => (
              <button
                key={item.id}
                id={`title-tier-${item.id}`}
                type="button"
                role="radio"
                data-tier={item.id}
                className={styles.tier}
                aria-checked={tier.id === item.id}
                tabIndex={tier.id === item.id ? 0 : -1}
                onClick={() => setTier(String(item.id))}
              >
                {item.label}
              </button>
            ))}
          </div>
        </section>
      )}

      {(equip.error ?? titleFrame.error) && <ErrorNote message={(equip.error ?? titleFrame.error)!} />}

      {data && (
        <div id="title-list" role="tabpanel" aria-labelledby={category ? `title-category-${category}` : undefined} aria-label={category ? undefined : '全部稱號'}>
          {rows.length === 0 ? (
            <p className={styles.empty}>
              {tier.id !== 'all' && inCategory.length > 0 ? `${scopeLabel}沒有符合的${tier.label}稱號。` : filter === 'got' ? `${scopeLabel}還沒有取得的稱號。` : filter === 'todo' ? `${scopeLabel}都取得了。` : category ? '這個分類還沒有稱號。' : '還沒有稱號。'}
            </p>
          ) : (
            <ul className={styles.list}>
              {rows.map((title) => (
                <TitleRow
                  key={title.id}
                  title={title}
                  signedIn={signedIn}
                  equipped={data.equippedId === title.id}
                  replacing={replacing && data.equippedId !== title.id}
                  busy={equip.pending}
                  onEquip={onEquip}
                  frame={frameOf(title.id)}
                  member={member}
                  onPreview={setPreview}
                />
              ))}
            </ul>
          )}
        </div>
      )}
      {preview && <AppearancePreview title={data?.titles.find((title) => title.id === preview.id) ?? preview} member={signedIn ? member : null} equipped={data?.equippedId === preview.id} replacing={replacing && data?.equippedId !== preview.id} busy={equip.pending} error={equip.error ?? titleFrame.error} onEquip={onEquip} frame={frameOf(preview.id)} onClose={() => setPreview(null)} />}
    </div>
  );
}
