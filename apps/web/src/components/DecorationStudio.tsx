import { customTitleRef, decorationKey, resolveAvatarFrame, type Member, type PlayerRanking, type TeamFrameRank, type TitleBoard } from '@funplanet/shared';
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Avatar } from './Avatar';
import { useAvatarFrames } from './avatarFrameConfig';
import { DecorationDetail, useDecorationOrigins, type DecorationDetailTarget } from './DecorationOrigin';
import { ErrorNote, Loading } from './marks';
import { teamRankFrame, wornTeamFrame } from './teamFrames';
import { TitleBadge } from './TitleBadge';
import { put } from '../lib/api';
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
  /** 查出處用的鍵；「不配戴」沒有 */
  originKey?: string;
  preview: ReactNode;
  /** 詳細資訊視窗裡的大預覽；沒給就用 preview */
  detailPreview?: ReactNode;
  worn: boolean;
  /** 不能換上的原因；已選定時代表目前不會顯示 */
  blocked?: string;
  steps: Step[];
}

const wearTitle = (titleId: string | null): Step => () => put<Member>('/members/me/title', { titleId, slot: 'achievement' });
const wearDecoration = (titleId: string | null): Step => () => put<Member>('/members/me/title', { titleId, slot: 'decoration' });
const wearBar = (barId: string | null): Step => () => put<Member>('/members/me/ranking-bar', { barId });
const wearTitleFrame = (titleId: string | null): Step => () => put<Member>('/members/me/title-frame', { titleId });
/** 後端設定戰隊框時會一併取下自訂頭像框 */
const wearTeamFrame = (teamFrame: boolean): Step => () => put<Member>('/members/me/frame', { teamFrame });
const wearCustomFrame = (frameId: string | null): Step => () => put<Member>('/members/me/avatar-frame', { frameId });

/** 回到更換前的樣子；已停用或收回、換不回去的就略過 */
function restoreSteps(slot: SlotId, before: Member): Step[] {
  if (slot === 'title') return [wearTitle(before.title?.id ?? null)];
  if (slot === 'decoration') return [wearDecoration(before.decorationTitle?.id ?? null)];
  if (slot === 'bar') {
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

/** 直接用個人排名的那一列，只把裝飾換成目前配戴的；還沒上榜就不顯示名次 */
function Preview({ member }: { member: Member }) {
  const rankings = useResource<PlayerRanking[]>('/dojo/rankings');
  const row = rankings.data?.find((item) => item.userId === member.id);
  const bar = member.rankingBars.find((item) => item.id === member.equippedRankingBarId && item.enabled);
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
    rankingBar: bar ? { staticUrl: bar.staticUrl, animatedUrl: bar.animatedUrl } : null,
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
  /** 詳細資訊視窗裡的大頭像，框會往外長，不包卡片用的外層 */
  const bigFace = (props: Partial<Parameters<typeof Avatar>[0]>) => <Avatar src={member.avatarUrl} name={member.displayName} size={110} {...props} />;
  const [detail, setDetail] = useState<DecorationDetailTarget | null>(null);

  // 和 Avatar 同一個優先順序：自訂框、戰隊框、成就框
  const customFrame = member.avatarFrames.find((item) => item.id === member.equippedFrameId && item.enabled);
  const ownTeamFrame = wornTeamFrame(member.teamFrame, member.teamFrameRank);
  const teamFrame = !customFrame && ownTeamFrame && resolveAvatarFrame(frames, ownTeamFrame.id) ? ownTeamFrame : undefined;
  const titleFrame = !customFrame && !teamFrame && member.titleFrameId && resolveAvatarFrame(frames, member.titleFrameId) ? member.titleFrameId : null;

  const none = (worn: boolean, steps: Step[]): Choice => ({ key: 'none', name: '不配戴', preview: <span className={styles.none} aria-hidden="true" />, worn, steps });

  const choices: Record<SlotId, Choice[]> = {
    frame: [
      { ...none(!member.equippedFrameId && !member.teamFrame && !member.equippedTitleFrameId, [wearTeamFrame(false), wearTitleFrame(null)]), preview: face({}) },
      ...member.avatarFrames.map((item): Choice => ({
        key: item.id, name: item.name, originKey: decorationKey.frame(item.id),
        preview: face({ customFrameId: item.id }),
        detailPreview: bigFace({ customFrameId: item.id }),
        worn: member.equippedFrameId === item.id,
        blocked: item.enabled ? undefined : '暫停使用',
        steps: [wearCustomFrame(item.id)],
      })),
      ...(member.team ? [{
        key: 'team', name: member.teamFrameRank ? `戰隊${PLACE[member.teamFrameRank]}` : '戰隊頭像框',
        originKey: member.teamFrameRank ? decorationKey.teamFrame(member.teamFrameRank) : undefined,
        preview: face({ frame: teamRankFrame(member.teamFrameRank) }),
        detailPreview: bigFace({ frame: teamRankFrame(member.teamFrameRank) }),
        worn: member.teamFrame && !customFrame && (Boolean(teamFrame) || !titleFrame),
        blocked: !member.teamFrameRank ? '前三名可用' : resolveAvatarFrame(frames, teamRankFrame(member.teamFrameRank)!.id) ? undefined : '暫停使用',
        steps: [wearTeamFrame(true)],
      } satisfies Choice] : []),
      ...unlocked
        // 停用而且沒選定的框沒有圖可看，不列出來
        .filter((title) => resolveAvatarFrame(frames, title.id) || member.equippedTitleFrameId === title.id)
        .map((title): Choice => ({
          key: title.id, name: title.name, originKey: decorationKey.title(title.id),
          preview: face({ titleFrameId: title.id }),
          detailPreview: bigFace({ titleFrameId: title.id }),
          worn: titleFrame ? titleFrame === title.id : !customFrame && !teamFrame && member.equippedTitleFrameId === title.id,
          blocked: resolveAvatarFrame(frames, title.id) ? undefined : '暫停使用',
          steps: [wearTitleFrame(title.id)],
        })),
    ],
    title: [
      none(!member.title, [wearTitle(null)]),
      ...unlocked.map((title): Choice => ({ key: title.id, name: title.name, originKey: decorationKey.title(title.id), preview: <TitleBadge title={title} />, worn: member.title?.id === title.id, steps: [wearTitle(title.id)] })),
    ],
    decoration: [
      none(!member.equippedDecorationTitleId, [wearDecoration(null)]),
      ...member.customTitles.map((title): Choice => ({
        key: title.id, name: title.name, originKey: decorationKey.customTitle(title.id), preview: <TitleBadge title={customTitleRef(title)} />,
        worn: member.equippedDecorationTitleId === title.id, blocked: title.enabled ? undefined : '暫停使用', steps: [wearDecoration(title.id)],
      })),
    ],
    bar: [
      none(!member.equippedRankingBarId, [wearBar(null)]),
      ...member.rankingBars.map((bar): Choice => ({
        key: bar.id, name: bar.name, originKey: decorationKey.bar(bar.id), preview: <img className={styles.barImage} src={thumbnailUrl(bar.staticUrl)} onError={imageFallback(thumbnailUrl(bar.staticUrl), bar.staticUrl)} alt="" loading="lazy" />,
        worn: member.equippedRankingBarId === bar.id, blocked: bar.enabled ? undefined : '暫停使用', steps: [wearBar(bar.id)],
      })),
    ],
  };

  // 四種裝飾的出處一次查好，切換分頁不用再等
  const origins = useDecorationOrigins(Object.values(choices).flat().map((choice) => choice.originKey).filter((key): key is string => Boolean(key)));

  const needsBoard = (id: SlotId) => id === 'frame' || id === 'title';
  const wornName = (id: SlotId) => {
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
    if (choice.worn || choice.blocked) return;
    const label = SLOTS.find((item) => item.id === slot)!.label;
    void apply(choice.key, choice.steps, choice.key === 'none' ? `已取下${label}` : `已換上「${choice.name}」`, restoreSteps(slot, member));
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
                  onClick={() => pick(choice)}
                >
                  <span className={styles.art}>{choice.preview}</span>
                  {(slot !== 'title' || choice.key === 'none') && <span className={styles.choiceName}>{choice.name}</span>}
                  <span className={styles.choiceState}>
                    {busyKey === choice.key ? '更換中…' : choice.worn ? (choice.blocked ? `已選，${choice.blocked}` : choice.key === 'none' ? '目前未配戴' : '✓ 配戴中') : choice.blocked ?? ''}
                  </span>
                </button>
                {/* 點卡片是換上；出處另外用小按鈕打開詳細資訊 */}
                {choice.originKey && (
                  <button
                    type="button"
                    className={`btn-link ${styles.originButton}`}
                    aria-haspopup="dialog"
                    aria-label={`${choice.name}的出處`}
                    onClick={() => setDetail({
                      slot: SLOTS.find((item) => item.id === slot)!.label,
                      originKey: choice.originKey!,
                      name: choice.name,
                      preview: choice.detailPreview ?? choice.preview,
                    })}
                  >
                    出處
                  </button>
                )}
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
      <DecorationDetail target={detail} origin={detail ? origins[detail.originKey] : undefined} onClose={() => setDetail(null)} />
    </div>
  );
}
