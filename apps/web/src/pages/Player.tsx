import { decorationKey, resolveAvatarFrame, type PlayerProfile, type PlayerSeasonRecord } from '@funplanet/shared';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Avatar } from '../components/Avatar';
import { useAvatarFrames } from '../components/avatarFrameConfig';
import { DecorationDetail, DetailChevron, useDecorationOrigins, type DecorationDetailTarget } from '../components/DecorationOrigin';
import { InstagramMark } from '../components/InstagramMark';
import { teamRankFrame } from '../components/teamFrames';
import { Nickname } from '../components/Nickname';
import { PassCard, PassHero, PassSectionHead, passTheme, passWide, seasonStanding, type PassBest } from '../components/PlayerPass';
import { useCarouselIndex } from '../lib/carousel';
import { RankingBarEffect } from '../components/RankingBarEffect';
import { TitleBadge } from '../components/TitleBadge';
import { ErrorNote, Loading } from '../components/marks';
import { useResource } from '../lib/hooks';
import { previousPathname } from '../lib/scrollMemory';
import { NotFoundPage } from './NotFound';
import { PlayerRecordTabs } from './PlayerRecords';
import { PlayerChallengesSection } from './Challenges';
import styles from './Player.module.css';

/** 選手卡的照片區直接鋪滿整張頭像圖，不加頭像框；沒有頭像或載入失敗時退回首字頭像 */
function PassPhoto({ src, name }: { src: string | null; name: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <>
      {src && failed !== src ? (
        <img className={styles.passPhoto} src={src} alt="" referrerPolicy="no-referrer" onError={() => setFailed(src)} />
      ) : (
        <span className={styles.passPhotoInitial}>
          <Avatar src={null} name={name} size={120} />
        </span>
      )}
      <span className={styles.passPhotoSpace} aria-hidden="true" />
    </>
  );
}

/** 所有賽季中最好的一場名次；同名次取最近的一場 */
function bestFinish(rows: PlayerSeasonRecord[]): PassBest | null {
  let best: PassBest | null = null;
  for (const row of rows) {
    for (const r of row.records) {
      if (r.eventId === null || r.rank <= 0) continue;
      if (!best || r.rank < best.rank || (r.rank === best.rank && r.date > best.date)) best = { rank: r.rank, eventName: r.eventName, date: r.date };
    }
  }
  return best;
}

/** 頭像上實際顯示的框；順序同 Avatar：限定框、戰隊框、成就框 */
function useWornFrame(p: PlayerProfile | undefined) {
  const { frames } = useAvatarFrames();
  if (!p) return null;
  const custom = p.equippedFrameId ? resolveAvatarFrame(frames, p.equippedFrameId) : undefined;
  if (custom) return { frame: custom, key: decorationKey.frame(custom.id) };
  const team = teamRankFrame(p.teamFrameRank);
  const teamFrame = team ? resolveAvatarFrame(frames, team.id) : undefined;
  if (teamFrame && p.teamFrameRank) return { frame: teamFrame, key: decorationKey.teamFrame(p.teamFrameRank) };
  const titleFrame = p.titleFrameId ? resolveAvatarFrame(frames, p.titleFrameId) : undefined;
  if (titleFrame) return { frame: titleFrame, key: decorationKey.title(titleFrame.id) };
  return null;
}

export function PlayerPage() {
  const navigate = useNavigate();
  const { id } = useParams();
  const player = useResource<PlayerProfile>(id ? `/dojo/players/${id}` : null);
  const worn = useWornFrame(player.data);
  const [detail, setDetail] = useState<DecorationDetailTarget | null>(null);
  const pd = player.data;
  const origins = useDecorationOrigins(pd ? [
    ...(worn ? [worn.key] : []),
    ...(pd.title ? [decorationKey.title(pd.title.id)] : []),
    ...(pd.decorationTitle ? [decorationKey.customTitle(pd.decorationTitle.id)] : []),
    ...pd.rankingBarIds.map((barId) => decorationKey.bar(barId)),
  ] : []);
  // 背景版輪播時，名稱與詳細資訊跟著目前顯示的那一條
  const barIndex = useCarouselIndex(pd?.rankingBarIds.length ?? 0);
  const barId = pd?.rankingBarIds[barIndex];
  const shownBar = pd?.rankingBar && [pd.rankingBar, ...(pd.rankingBar.carousel ?? [])][barIndex];
  if (player.status === 404) return <NotFoundPage />;
  if (!player.data) {
    return <div className="page">{player.error ? <ErrorNote message={player.error} onRetry={player.reload} /> : <Loading label="正在載入簡介" />}</div>;
  }
  const p = player.data;
  const rows = p.seasonRecords ?? [];
  const standing = seasonStanding(rows, p.currentSeasonId ?? null);
  return (
    <div className={`page ${passTheme}`} data-m1="">
      <PassHero
        eyebrow="FUNPLANET · 選手簡介"
        word="Player"
        punch="Card."
        title={p.name}
        aside={
          <Link
            to="/rankings"
            className={styles.back}
            onClick={(e) => {
              // 從排名點進來的就直接回上一頁，排名的分頁、賽季與捲動位置都會留著
              if (previousPathname() !== '/rankings') return;
              e.preventDefault();
              navigate(-1);
            }}
          >
            回到排名
          </Link>
        }
      />
      <div className={styles.passGrid}>
        <div className={styles.passCard}>
          <PassCard
            titleId="player-pass-title"
            no={standing ? `Season #${standing}` : null}
            seasonRank={standing}
            badge={p.teamName ? '戰隊選手' : '選手'}
            media={
              <PassPhoto src={p.avatarUrl} name={p.name} />
            }
            name={<Nickname name={p.name} title={p.title} />}
            team={p.teamName}
            best={bestFinish(rows)}
          />
        </div>
        <div className={styles.passCopy}>
          {(p.rankingBar || p.title || p.decorationTitle || worn) && (
            <section className={styles.loadout} aria-label="配戴中的裝飾">
              <p className={styles.loadoutHead}>
                <span className={`${passWide} ${styles.loadoutEn}`} aria-hidden="true">
                  Loadout
                </span>
                配戴中
              </p>
              {p.rankingBar && shownBar && barId && (
                <button
                  type="button"
                  className={styles.barSlot}
                  aria-haspopup="dialog"
                  onClick={() => setDetail({ slot: '背景版', originKey: decorationKey.bar(barId), name: '背景版', preview: <RankingBarEffect bar={{ staticUrl: shownBar.staticUrl, animatedUrl: shownBar.animatedUrl }} className={styles.banner} /> })}
                >
                  <span className={styles.barFrame}>
                    <RankingBarEffect bar={p.rankingBar} className={styles.banner} />
                  </span>
                  <span className={styles.barCaption}>
                    <span className={styles.slotLabel}>背景版</span>
                    <span className={styles.slotName}>{origins[decorationKey.bar(barId)]?.name ?? ''}</span>
                    <DetailChevron />
                  </span>
                </button>
              )}
              {(p.title || p.decorationTitle || worn) && (
                <ul className={styles.slots}>
                  {worn && (
                    <li>
                      <button
                        type="button"
                        className={styles.slot}
                        aria-haspopup="dialog"
                        onClick={() => setDetail({
                          slot: '頭像框', originKey: worn.key, name: worn.frame.name,
                          preview: <Avatar src={p.avatarUrl} name={p.name} size={110} customFrameId={worn.frame.id} />,
                        })}
                      >
                        <span className={styles.slotLabel}>頭像框</span>
                        <span className={styles.slotBody}>
                          <Avatar src={p.avatarUrl} name={p.name} size={32} animated={false} customFrameId={worn.frame.id} />
                          <span className={styles.slotName}>{worn.frame.name}</span>
                        </span>
                        <DetailChevron />
                      </button>
                    </li>
                  )}
                  {p.title && (
                    <li>
                      <button
                        type="button"
                        className={styles.slot}
                        aria-haspopup="dialog"
                        onClick={() => setDetail({ slot: '成就稱號', originKey: decorationKey.title(p.title!.id), name: p.title!.name, preview: <TitleBadge title={p.title!} /> })}
                      >
                        <span className={styles.slotLabel}>成就稱號</span>
                        <span className={styles.slotBody}>
                          <TitleBadge title={p.title} />
                        </span>
                        <DetailChevron />
                      </button>
                    </li>
                  )}
                  {p.decorationTitle && (
                    <li>
                      <button
                        type="button"
                        className={styles.slot}
                        aria-haspopup="dialog"
                        onClick={() => setDetail({ slot: '裝飾稱號', originKey: decorationKey.customTitle(p.decorationTitle!.id), name: '裝飾稱號', preview: <TitleBadge title={p.decorationTitle!} /> })}
                      >
                        <span className={styles.slotLabel}>裝飾稱號</span>
                        <span className={styles.slotBody}>
                          <TitleBadge title={p.decorationTitle} />
                        </span>
                        <DetailChevron />
                      </button>
                    </li>
                  )}
                </ul>
              )}
              <DecorationDetail target={detail} origin={detail ? origins[detail.originKey] : undefined} onClose={() => setDetail(null)} />
            </section>
          )}
          {(p.instagram || p.lineCommunity) && (
            <div className={styles.contacts}>
              {p.instagram && (
                <a className={styles.chip} href={`https://www.instagram.com/${p.instagram}/`} target="_blank" rel="noopener noreferrer">
                  <InstagramMark className={styles.igIcon} />
                  <span className={styles.chipLabel}>Instagram</span>
                  <span className={styles.handle}>@{p.instagram}</span>
                </a>
              )}
              {p.lineCommunity && (
                <p className={styles.chip}>
                  <span className={styles.chipLabel}>LINE 社群</span>
                  <span className={styles.chipValue}>{p.lineCommunity}</span>
                </p>
              )}
            </div>
          )}
          <section className={styles.about}>
            <PassSectionHead en="About" zh="自我介紹" />
            {p.bio ? <p className={styles.bio}>{p.bio}</p> : <p className={styles.bioEmpty}>這位選手什麼都沒有留下。</p>}
          </section>
        </div>
      </div>
      <PlayerChallengesSection userId={p.id} className={styles.records} />
      <section className={styles.records}>
        <PassSectionHead en="Records" zh="戰績" />
        {/* 舊版 API 沒有戰績欄位時當作沒有紀錄，頁面不會壞 */}
        <PlayerRecordTabs rows={rows} currentSeasonId={p.currentSeasonId ?? null} />
      </section>
    </div>
  );
}
