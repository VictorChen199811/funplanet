import { MyAvatarFrames } from '../components/MyAvatarFrames';
import { MyCustomTitles } from '../components/MyCustomTitles';
import { TITLE_CATEGORIES, TITLE_CATEGORY_LABELS, type Member, type RankingBarConfig, type TeamFrameRank, type TitleBoard, type TitleCategory, type TitleTier, type TitleView } from '@funplanet/shared';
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
import { motionImage } from '../lib/thumbnail';
import { useAction, useResource } from '../lib/hooks';
import styles from './Titles.module.css';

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
          <button type="button" className="btn-link" onClick={() => onPreview(title)} aria-haspopup="dialog">預覽外觀</button>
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
        <p className={styles.previewHint}>{title.category === 'season' ? '賽季稱號是紀念稱號，只有稱號與暱稱特效，沒有頭像框。' : '稱號（含暱稱特效）與頭像框可以分開設定，都會顯示在個人頁與排名。'}</p>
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

const FRAME_PLACE: Record<TeamFrameRank, string> = { 1: '冠軍', 2: '亞軍', 3: '季軍' };

function NameOnBar({ member, bar, glint = false }: { member: Member; bar: RankingBarConfig | null; glint?: boolean }) {
  const image = bar ? motionImage(bar.staticUrl, bar.animatedUrl) : null;
  return (
    <>
      {image && (
        <picture className={styles.barEffect} aria-hidden="true">
          {image.reducedSrc && <source media="(prefers-reduced-motion: reduce)" srcSet={image.reducedSrc} />}
          <img src={image.src} alt="" onError={image.onError} />
        </picture>
      )}
      <Avatar src={member.avatarUrl} name={member.displayName} titleFrameId={member.titleFrameId} customFrameId={member.equippedFrameId} frame={wornTeamFrame(member.teamFrame, member.teamFrameRank)} size={44} />
      <span className={styles.plateName}>
        <Nickname name={member.displayName} title={member.title} />
        {member.title ? <TitleBadge key={member.title.id} title={member.title} glint={glint} className={styles.plateTitle} /> : <span className={styles.plateEmpty}>還沒配戴稱號</span>}
        {member.decorationTitle && <span className={styles.plateDecoration}><TitleBadge title={member.decorationTitle} /></span>}
      </span>
    </>
  );
}

function RankingBars({ member, bars, equippedId, busy, glint, onChange }: {
  member: Member;
  bars: RankingBarConfig[];
  equippedId: string | null;
  busy: boolean;
  glint: boolean;
  onChange: (barId: string | null) => void;
}) {
  if (!bars.length) return null;
  return (
    <div className={styles.bars}>
      <span className={styles.barsLabel} id="ranking-bars-label">姓名條</span>
      <div className={styles.barChoices} role="group" aria-labelledby="ranking-bars-label">
        {bars.map((bar) => {
          const worn = equippedId === bar.id;
          return (
            <button
              key={bar.id}
              type="button"
              className={worn ? styles.barPreviewOn : styles.barPreview}
              aria-pressed={worn}
              disabled={busy || !bar.enabled}
              onClick={() => onChange(worn ? null : bar.id)}
            >
              <NameOnBar member={member} bar={bar.enabled ? bar : null} glint={glint && worn} />
              <span className={styles.barState}>{worn ? '配戴中' : bar.enabled ? '換上' : '暫停'}</span>
            </button>
          );
        })}
      </div>
      <p className={styles.barsHint}>這是個人排名整列的樣子。點一列換上，再點一次取下。</p>
    </div>
  );
}

function Nameplate({ member, board, glint, busy, barBusy, error, onTeamFrame, onBar }: {
  member: Member;
  board: TitleBoard;
  glint: boolean;
  busy: boolean;
  barBusy: boolean;
  error: string | null;
  onTeamFrame: (teamFrame: boolean) => void;
  onBar: (barId: string | null) => void;
}) {
  const got = board.titles.filter((t) => t.unlocked).length;
  const place = member.teamFrameRank ? FRAME_PLACE[member.teamFrameRank] : null;
  return (
    <section className={styles.plate} aria-label="你的稱號">
      {member.rankingBars.length ? (
        <RankingBars member={member} bars={member.rankingBars} equippedId={member.equippedRankingBarId} busy={barBusy} glint={glint} onChange={onBar} />
      ) : (
        <div className={styles.plateHero}>
          <Avatar src={member.avatarUrl} name={member.displayName} titleFrameId={member.titleFrameId} customFrameId={member.equippedFrameId} frame={wornTeamFrame(member.teamFrame, member.teamFrameRank)} size={80} />
          <p className={styles.plateName}>
            <Nickname name={member.displayName} title={member.title} />
            {member.title ? (
              <TitleBadge key={member.title.id} title={member.title} glint={glint} className={styles.plateTitle} />
            ) : (
              <span className={styles.plateEmpty}>還沒配戴稱號</span>
            )}
            {member.decorationTitle && <span className={styles.plateDecoration}><TitleBadge title={member.decorationTitle} /></span>}
          </p>
        </div>
      )}
      <p className={styles.plateMeta}>
        已取得 <span className="num">{got}</span> / <span className="num">{board.titles.length}</span> 個稱號。點另一個已取得的稱號就會換上，暱稱特效跟著稱號走；頭像框可以另外套用不同稱號的。
      </p>
      <div className={styles.actions}>
        {member.equippedFrameId ? (
          <><span className={styles.wearing}>已選擇自訂頭像框</span><button type="button" className="btn-link" disabled={busy} onClick={() => onTeamFrame(false)}>改回成就頭像框</button></>
        ) : member.teamFrame ? (
          <>
            <span className={styles.wearing}>戰隊頭像框使用中</span>
            <button type="button" className="btn-link" disabled={busy} onClick={() => onTeamFrame(false)}>
              改回成就頭像框
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-outline btn-small" disabled={busy || !place} onClick={() => onTeamFrame(true)}>
            套用戰隊頭像框
          </button>
        )}
      </div>
      <p className={styles.plateHint}>
        {member.teamFrame && !place
          ? '本賽季戰隊不是前三名，頭像暫時沿用成就頭像框。'
          : place
            ? `本賽季戰隊是${place}。`
            : member.team
              ? '戰隊目前不是本賽季前三名。'
              : '加入戰隊後才能套用戰隊頭像框。'}
      </p>
      {error && <ErrorNote message={error} />}
    </section>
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
  const [justEquipped, setJustEquipped] = useState(false);
  const [preview, setPreview] = useState<TitleView | null>(null);
  const equip = useAction((titleId: string | null) => put<Member>('/members/me/title', { titleId }));
  const frame = useAction((teamFrame: boolean) => put<Member>('/members/me/frame', { teamFrame }));
  const titleFrame = useAction((titleId: string | null) => put<Member>('/members/me/title-frame', { titleId }));
  const { frames } = useAvatarFrames();
  const bars = useAction((barId: string | null) => put<Member>('/members/me/ranking-bar', { barId }));
  const data = board.data;
  const signedIn = Boolean(data?.signedIn && member);
  const requested = params.get('category');
  const wornCategory = data?.titles.find((title) => title.id === data.equippedId)?.category;
  const category: TitleCategory = isCategory(requested) ? requested : wornCategory ?? 'team';

  const tier = TIERS.find((item) => String(item.id) === params.get('tier')) ?? TIERS[0]!;

  const onEquip = async (titleId: string | null) => {
    const m = await equip.run(titleId);
    if (!m || !data) return;
    setMember(m);
    setJustEquipped(true);
    board.setData({ ...data, equippedId: m.title?.id ?? null });
  };

  const onTeamFrame = async (teamFrame: boolean) => {
    const m = await frame.run(teamFrame);
    if (m) setMember(m);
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

  const onBar = async (barId: string | null) => {
    const m = await bars.run(barId);
    if (m) setMember(m);
  };

  const setCategory = (next: TitleCategory) => {
    const query = new URLSearchParams(params);
    query.set('category', next);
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
  const inCategory = shown.filter((title) => title.category === category);
  const rows = inCategory.filter((title) => tier.id === 'all' || title.tier === tier.id);
  const counts: Record<Filter, number> = {
    all: data?.titles.filter((title) => title.category === category).length ?? 0,
    got: data?.titles.filter((title) => title.category === category && title.unlocked).length ?? 0,
    todo: data?.titles.filter((title) => title.category === category && !title.unlocked).length ?? 0,
  };
  const replacing = Boolean(data?.equippedId);

  return (
    <div className="page">
      <h1 className="page-title">稱號</h1>
      <p className="page-lede">
        符合條件就自動取得。參賽、名次與對戰類只計實際上場至少 {data?.minParticipants ?? 8} 人、已結算的賽事；戰隊積分不限人數。
      </p>

      {board.loading && !data && <Loading label="正在載入稱號" />}
      {board.error && <ErrorNote message={board.error} onRetry={board.reload} />}

      {data && member && signedIn && (
        <Nameplate member={member} board={data} glint={justEquipped} busy={frame.pending} barBusy={bars.pending} error={frame.error ?? bars.error} onTeamFrame={onTeamFrame} onBar={onBar} />
      )}
      {member && <MyCustomTitles member={member} onSaved={(next) => { setMember(next); if (data) board.setData({ ...data, equippedId: next.title?.id ?? null }); }} />}
      {member && <MyAvatarFrames member={member} onSaved={setMember} />}
      {data && !member && (
        <p className={styles.guest}>
          成就稱號都有專屬頭像框與暱稱特效。可以先預覽，<Link to="/account?next=/titles">登入</Link>後查看解鎖進度並配戴。
        </p>
      )}

      {data && (
        <>
          {signedIn && (
            <div className={styles.status} role="radiogroup" aria-label="這個分類的取得狀態" onKeyDown={(event) => moveSelection(event, FILTERS.map((item) => `title-filter-${item.id}`), `title-filter-${filter}`, (id) => setFilter(id.replace('title-filter-', '') as Filter))}>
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
          <div className={`tabs ${styles.categories}`} role="tablist" aria-label="稱號分類" onKeyDown={(event) => moveSelection(event, TITLE_CATEGORIES.map((item) => `title-category-${item}`), `title-category-${category}`, (id) => setCategory(id.replace('title-category-', '') as TitleCategory))}>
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
                tabIndex={category === item ? 0 : -1}
                onClick={() => setCategory(item)}
              >
                {TITLE_CATEGORY_LABELS[item]}
                <span className={`${styles.tabCount} num`}>{shown.filter((title) => title.category === item).length}</span>
              </button>
            ))}
          </div>
          <div className={styles.tiers} data-title-category={category} role="radiogroup" aria-label="稱號等級" onKeyDown={(event) => moveSelection(event, TIERS.map((item) => `title-tier-${item.id}`), `title-tier-${tier.id}`, (id) => setTier(id.replace('title-tier-', '')))}>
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
        </>
      )}

      {(equip.error ?? titleFrame.error) && <ErrorNote message={(equip.error ?? titleFrame.error)!} />}

      {data && (
        <div id="title-list" role="tabpanel" aria-labelledby={`title-category-${category}`}>
          {rows.length === 0 ? (
            <p className={styles.empty}>
              {tier.id !== 'all' && inCategory.length > 0 ? `「${TITLE_CATEGORY_LABELS[category]}」沒有符合的${tier.label}稱號。` : filter === 'got' ? `「${TITLE_CATEGORY_LABELS[category]}」還沒有取得的稱號。` : filter === 'todo' ? `「${TITLE_CATEGORY_LABELS[category]}」都取得了。` : '這個分類還沒有稱號。'}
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
