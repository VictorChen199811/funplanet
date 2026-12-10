import { customTitleRef, resolveAvatarFrame, type Member, type PlayerRanking, type TeamFrameRank, type TitleBoard, type WornRankingBar } from '@funplanet/shared';
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Avatar } from './Avatar';
import { useAvatarFrames } from './avatarFrameConfig';
import { ErrorNote, Loading } from './marks';
import { teamRankFrame, wornTeamFrame } from './teamFrames';
import { TitleBadge } from './TitleBadge';
import { put } from '../lib/api';
import { CAROUSEL_SECONDS } from '../lib/carousel';
import { useAction, useResource } from '../lib/hooks';
import { PlayerRung } from '../pages/Rankings';
import { imageFallback, thumbnailUrl } from '../lib/thumbnail';
import styles from './DecorationStudio.module.css';

const SLOTS = [
  { id: 'frame', label: '頭像框' },
  { id: 'title', label: '成就稱號' },
  { id: 'decoration', label: '裝飾稱號' },
  { id: 'bar', label: '姓名條' },
] as const;

type SlotId = (typeof SLOTS)[number]['id'];

const SLOT_HINTS: Record<SlotId, string> = {
  frame: '圍在頭像外面。成就、戰隊、限定頭像框一次選一個。',
  title: '接在名字後面，名字也會換上專屬顏色。不會改動頭像框。',
  decoration: '以圖片顯示在名字下一行，可以和成就稱號一起配戴。',
  bar: '鋪在排名整列與個人頁上方的背景。',
};

const PLACE: Record<TeamFrameRank, string> = { 1: '冠軍', 2: '亞軍', 3: '季軍' };

/** 一次儲存可能要送好幾個請求；每一步回傳的會員資料都會先套用到畫面上 */
type Step = () => Promise<Member>;

interface Choice {
  key: string;
  name: string;
  /** 補充來源，例如成就、戰隊 */
  source?: string;
  preview: ReactNode;
  worn: boolean;
  /** 不能換上的原因；已選定時代表目前不會顯示 */
  blocked?: string;
  /** 輪播中的姓名條：點一下加入或移出，可以同時選好幾個 */
  carousel?: { position: number | null };
  steps: Step[];
}

const wearTitle = (titleId: string | null): Step => () => put<Member>('/members/me/title', { titleId, slot: 'achievement' });
const wearDecoration = (titleId: string | null): Step => () => put<Member>('/members/me/title', { titleId, slot: 'decoration' });
const wearBar = (barId: string | null): Step => () => put<Member>('/members/me/ranking-bar', { barId });
const wearCarousel = (barIds: string[]): Step => () => put<Member>('/members/me/ranking-bar-carousel', { barIds });
const wearTitleFrame = (titleId: string | null): Step => () => put<Member>('/members/me/title-frame', { titleId });
/** 後端設定戰隊框時會一併取下自訂頭像框 */
const wearTeamFrame = (teamFrame: boolean): Step => () => put<Member>('/members/me/frame', { teamFrame });
const wearCustomFrame = (frameId: string | null): Step => () => put<Member>('/members/me/avatar-frame', { frameId });

/** 回到更換前的樣子；已停用或收回、換不回去的就略過 */
function restoreSteps(slot: SlotId, before: Member): Step[] {
  if (slot === 'title') return [wearTitle(before.title?.id ?? null)];
  if (slot === 'decoration') return [wearDecoration(before.decorationTitle?.id ?? null)];
  if (slot === 'bar') {
    if (before.rankingBarCarousel.length > 0) return [wearCarousel(before.rankingBarCarousel.filter((id) => before.rankingBars.some((item) => item.id === id && item.enabled)))];
    const bar = before.rankingBars.find((item) => item.id === before.equippedRankingBarId && item.enabled);
    return [wearBar(bar?.id ?? null)];
  }
  const custom = before.avatarFrames.find((item) => item.id === before.equippedFrameId && item.enabled);
  return [
    wearTitleFrame(before.titleFrameId),
    wearTeamFrame(before.teamFrame && before.teamFrameRank !== null),
    ...(custom ? [wearCustomFrame(custom.id)] : []),
  ];
}

/** 和排名上相同：輪播時依順序放所有啟用中的姓名條，否則只有配戴的那一條 */
function wornBar(member: Member): WornRankingBar | null {
  const ids = member.rankingBarCarousel.length > 0 ? member.rankingBarCarousel : [member.equippedRankingBarId];
  const [first, ...carousel] = ids.flatMap((id) => member.rankingBars.filter((item) => item.id === id && item.enabled));
  return first ? { staticUrl: first.staticUrl, animatedUrl: first.animatedUrl, carousel } : null;
}

/** 直接用個人排名的那一列，只把裝飾換成目前配戴的；還沒上榜就不顯示名次 */
function Preview({ member }: { member: Member }) {
  const rankings = useResource<PlayerRanking[]>('/dojo/rankings');
  const row = rankings.data?.find((item) => item.userId === member.id);
  const player: PlayerRanking = {
    ...(row ?? { rank: 0, points: 0, champions: 0, runnersUp: 0, thirds: 0, records: [] }),
    userId: member.id,
    name: member.displayName,
    avatarUrl: member.avatarUrl,
    teamName: member.team?.name ?? null,
    instagram: member.instagram,
    bio: member.bio,
    title: member.title,
    decorationTitle: member.decorationTitle,
    titleFrameId: member.titleFrameId,
    teamFrameRank: member.teamFrame ? member.teamFrameRank : null,
    equippedFrameId: member.equippedFrameId,
    rankingBar: wornBar(member),
  };
  // 只供觀看：排名列裡的連結在這裡不能點
  return <ol className={styles.preview} inert>{rankings.loading && !rankings.data ? <li className={styles.previewLoading} /> : <PlayerRung player={player} yours />}</ol>;
}

/** 「我的 → 裝飾」：上面看整體樣子，下面點一下就換 */
export function DecorationStudio({ member, onSaved }: { member: Member; onSaved: (member: Member) => void }) {
  const board = useResource<TitleBoard>(`/dojo/titles?u=${member.id}`);
  const { frames } = useAvatarFrames();
  const [slot, setSlot] = useState<SlotId>('frame');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; undo: Step[] | null } | null>(null);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const save = useAction(async (steps: Step[]) => {
    for (const step of steps) onSaved(await step());
    return true;
  });

  const unlocked = (board.data?.titles ?? []).filter((title) => title.unlocked);
  const face = (props: Partial<Parameters<typeof Avatar>[0]>) => (
    <span className={styles.face}><Avatar src={member.avatarUrl} name={member.displayName} size={48} animated={false} {...props} /></span>
  );

  // 和 Avatar 同一個優先順序：自訂框、戰隊框、成就框
  const customFrame = member.avatarFrames.find((item) => item.id === member.equippedFrameId && item.enabled);
  const ownTeamFrame = wornTeamFrame(member.teamFrame, member.teamFrameRank);
  const teamFrame = !customFrame && ownTeamFrame && resolveAvatarFrame(frames, ownTeamFrame.id) ? ownTeamFrame : undefined;
  const titleFrame = !customFrame && !teamFrame && member.titleFrameId && resolveAvatarFrame(frames, member.titleFrameId) ? member.titleFrameId : null;

  const carousel = member.rankingBarCarousel;
  const usableBars = member.rankingBars.filter((item) => item.enabled);

  const none = (worn: boolean, steps: Step[]): Choice => ({ key: 'none', name: '不配戴', preview: <span className={styles.none} aria-hidden="true" />, worn, steps });

  const choices: Record<SlotId, Choice[]> = {
    frame: [
      { ...none(!member.equippedFrameId && !member.teamFrame && !member.equippedTitleFrameId, [wearTeamFrame(false), wearTitleFrame(null)]), preview: face({}) },
      ...member.avatarFrames.map((item): Choice => ({
        key: item.id, name: item.name, source: '限定',
        preview: face({ customFrameId: item.id }),
        worn: member.equippedFrameId === item.id,
        blocked: item.enabled ? undefined : '暫停使用',
        steps: [wearCustomFrame(item.id)],
      })),
      ...(member.team ? [{
        key: 'team', name: member.teamFrameRank ? `戰隊${PLACE[member.teamFrameRank]}` : '戰隊頭像框', source: '戰隊',
        preview: face({ frame: teamRankFrame(member.teamFrameRank) }),
        worn: member.teamFrame && !customFrame && (Boolean(teamFrame) || !titleFrame),
        blocked: !member.teamFrameRank ? '前三名可用' : resolveAvatarFrame(frames, teamRankFrame(member.teamFrameRank)!.id) ? undefined : '暫停使用',
        steps: [wearTeamFrame(true)],
      } satisfies Choice] : []),
      ...unlocked
        // 停用而且沒選定的框沒有圖可看，不列出來
        .filter((title) => resolveAvatarFrame(frames, title.id) || member.equippedTitleFrameId === title.id)
        .map((title): Choice => ({
          key: title.id, name: title.name, source: '成就',
          preview: face({ titleFrameId: title.id }),
          worn: titleFrame ? titleFrame === title.id : !customFrame && !teamFrame && member.equippedTitleFrameId === title.id,
          blocked: resolveAvatarFrame(frames, title.id) ? undefined : '暫停使用',
          steps: [wearTitleFrame(title.id)],
        })),
    ],
    title: [
      none(!member.title, [wearTitle(null)]),
      ...unlocked.map((title): Choice => ({ key: title.id, name: title.name, preview: <TitleBadge title={title} />, worn: member.title?.id === title.id, steps: [wearTitle(title.id)] })),
    ],
    decoration: [
      none(!member.equippedDecorationTitleId, [wearDecoration(null)]),
      ...member.customTitles.map((title): Choice => ({
        key: title.id, name: title.name, preview: <TitleBadge title={customTitleRef(title)} />,
        worn: member.equippedDecorationTitleId === title.id, blocked: title.enabled ? undefined : '暫停使用', steps: [wearDecoration(title.id)],
      })),
    ],
    bar: [
      none(!member.equippedRankingBarId, [wearBar(null)]),
      ...member.rankingBars.map((bar): Choice => ({
        key: bar.id, name: bar.name, preview: <img className={styles.barImage} src={thumbnailUrl(bar.staticUrl)} onError={imageFallback(thumbnailUrl(bar.staticUrl), bar.staticUrl)} alt="" loading="lazy" />,
        blocked: bar.enabled ? undefined : '暫停使用',
        ...(carousel.length > 0
          ? carousel.includes(bar.id)
            ? { worn: true, carousel: { position: carousel.indexOf(bar.id) + 1 }, steps: [wearCarousel(carousel.filter((id) => id !== bar.id))] }
            : { worn: false, carousel: { position: null }, steps: [wearCarousel([...carousel, bar.id])] }
          : { worn: member.equippedRankingBarId === bar.id, steps: [wearBar(bar.id)] }),
      })),
    ],
  };

  const needsBoard = (id: SlotId) => id === 'frame' || id === 'title';
  const wornName = (id: SlotId) => {
    if (id === 'bar' && carousel.length > 1) return `輪播 ${carousel.length} 款`;
    const worn = choices[id].find((choice) => choice.worn && choice.key !== 'none');
    if (worn) return worn.name;
    if (needsBoard(id) && !board.data && (id === 'title' ? member.title : titleFrame)) return id === 'title' ? member.title!.name : '配戴中';
    return '未配戴';
  };

  const selectSlot = (id: SlotId, focus = false) => {
    setSlot(id);
    setNotice(null);
    save.setError(null);
    if (focus) tabs.current[SLOTS.findIndex((item) => item.id === id)]?.focus();
  };

  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = SLOTS.findIndex((item) => item.id === slot);
    const next = { ArrowRight: (index + 1) % SLOTS.length, ArrowLeft: (index - 1 + SLOTS.length) % SLOTS.length, Home: 0, End: SLOTS.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    selectSlot(SLOTS[next]!.id, true);
  };

  const apply = async (key: string, steps: Step[], text: string, undo: Step[] | null) => {
    if (busyKey) return;
    setBusyKey(key);
    setNotice(null);
    if (await save.run(steps)) setNotice({ text, undo });
    setBusyKey(null);
  };

  const pick = (choice: Choice) => {
    if (choice.carousel?.position) {
      void apply(choice.key, choice.steps, `已將「${choice.name}」移出輪播`, restoreSteps(slot, member));
      return;
    }
    if (choice.worn || choice.blocked) return;
    if (choice.carousel) {
      void apply(choice.key, choice.steps, `已將「${choice.name}」加入輪播`, restoreSteps(slot, member));
      return;
    }
    const label = SLOTS.find((item) => item.id === slot)!.label;
    void apply(choice.key, choice.steps, choice.key === 'none' ? `已取下${label}` : `已換上「${choice.name}」`, restoreSteps(slot, member));
  };

  /** 打開時先放入全部可用的姓名條，目前配戴的排第一；關閉時留下第一條 */
  const toggleCarousel = () => {
    const undo = restoreSteps('bar', member);
    if (carousel.length > 0) {
      const keep = carousel.find((id) => usableBars.some((item) => item.id === id)) ?? null;
      void apply('carousel', [wearBar(keep)], '已關閉輪播', undo);
      return;
    }
    const ids = usableBars.map((item) => item.id);
    const first = ids.filter((id) => id === member.equippedRankingBarId);
    void apply('carousel', [wearCarousel([...first, ...ids.filter((id) => !first.includes(id))])], `已開始輪播 ${ids.length} 款姓名條`, undo);
  };

  const list = choices[slot];
  const locked = (board.data?.titles.length ?? 0) - unlocked.length;
  const owned = list.length > 1;

  return (
    <div className={styles.studio}>
      <div className={styles.side}>
        <section className={styles.stage} aria-label="目前的樣子">
          <Preview member={member} />
          <div className={styles.feedback} role="status">
            {busyKey ? '更換中…' : notice ? (
              <>
                <span>{notice.text}</span>
                {notice.undo && <button type="button" className="btn-link" onClick={() => void apply('undo', notice.undo!, '已復原', null)}>復原</button>}
              </>
            ) : <span className={styles.idle}>排名上看到的樣子，點選裝飾就會換上</span>}
          </div>
          {save.error && <ErrorNote message={save.error} />}
        </section>

        <div className={styles.slots} role="tablist" aria-label="裝飾種類" onKeyDown={onTabKey}>
          {SLOTS.map((item, index) => (
            <button
              key={item.id}
              ref={(node) => { tabs.current[index] = node; }}
              id={`decoration-tab-${item.id}`}
              type="button"
              role="tab"
              className={styles.slot}
              aria-selected={slot === item.id}
              aria-controls="decoration-panel"
              tabIndex={slot === item.id ? 0 : -1}
              onClick={() => selectSlot(item.id)}
            >
              <span className={styles.slotLabel}>{item.label}</span>
              <span className={wornName(item.id) === '未配戴' ? styles.slotEmpty : styles.slotWorn}>{wornName(item.id)}</span>
            </button>
          ))}
        </div>
      </div>

      <section className={styles.picker} id="decoration-panel" role="tabpanel" aria-labelledby={`decoration-tab-${slot}`}>
        <p className={styles.hint}>{SLOT_HINTS[slot]}</p>
        {slot === 'bar' && (usableBars.length > 1 || carousel.length > 0) && (
          <div className={styles.carousel}>
            <label className="check">
              <input type="checkbox" checked={carousel.length > 0} aria-disabled={Boolean(busyKey) || undefined} aria-describedby="bar-carousel-hint" onChange={toggleCarousel} />
              輪播多款姓名條
            </label>
            <p id="bar-carousel-hint" className={styles.hint}>
              {carousel.length > 0 ? `每 ${CAROUSEL_SECONDS} 秒換一款。點選姓名條可以加入或移出，新加入的排在最後。` : `開啟後，排名、賽程和個人頁上的姓名條每 ${CAROUSEL_SECONDS} 秒自動換一款。`}
            </p>
          </div>
        )}
        {owned && (
          <ul className={styles.grid} data-slot={slot}>
            {list.map((choice) => (
              <li key={choice.key}>
                <button
                  type="button"
                  className={styles.choice}
                  aria-pressed={choice.worn}
                  aria-disabled={Boolean(busyKey) || (!choice.worn && Boolean(choice.blocked)) || undefined}
                  data-blocked={choice.blocked ? '' : undefined}
                  data-carousel={choice.carousel ? '' : undefined}
                  onClick={() => pick(choice)}
                >
                  <span className={styles.art}>{choice.preview}</span>
                  {(slot !== 'title' || choice.key === 'none') && <span className={styles.choiceName}>{choice.name}</span>}
                  <span className={styles.choiceState}>
                    {busyKey === choice.key ? '更換中…' : choice.worn ? (choice.blocked ? `已選，${choice.blocked}` : choice.key === 'none' ? '目前未配戴' : choice.carousel ? `✓ 輪播第 ${choice.carousel.position} 款` : '✓ 配戴中') : choice.blocked ?? choice.source ?? ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {needsBoard(slot) && board.loading && !board.data && <Loading label="正在載入成就" />}
        {needsBoard(slot) && board.error && <ErrorNote message={board.error} onRetry={board.reload} />}
        {!owned && (!needsBoard(slot) || board.data) && (
          <p className={styles.empty}>
            還沒有{SLOTS.find((item) => item.id === slot)!.label}。
            {slot === 'title' ? '參加比賽、累積成績就會解鎖。' : slot === 'frame' ? '解鎖成就、參加活動或用點數兌換都能拿到。' : '參加活動或用點數兌換就能拿到。'}
          </p>
        )}
        <p className={styles.more}>
          {needsBoard(slot) && <Link to="/titles">{locked > 0 ? `還有 ${locked} 個成就，看解鎖條件` : '看全部成就稱號'}</Link>}
          {slot !== 'title' && <Link to="/shop">到點數商城找裝飾</Link>}
        </p>
      </section>
    </div>
  );
}
