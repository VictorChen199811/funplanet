import { isTeamFormat, FORMAT_LABELS, DECORATION_KIND_LABELS, DEFAULT_HEAT_ADVANCE, DEFAULT_HEAT_SIZE, DEFAULT_TEAM_SIZE, ENTRY_STATUS_LABELS, eventFormatLabel, GAME_LABELS, WIN_ONLY_GAMES, prizePlace, rankedPlaces, type EventBoard, type EventDetail, type EventPhoto, type EventPrize, type MyEntry } from '@funplanet/shared';
import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router';
import { Avatar } from '../components/Avatar';
import { BetPanel } from '../components/BetPanel';
import { BoardView } from '../components/Board';
import { Nickname } from '../components/Nickname';
import { TitleBadge } from '../components/TitleBadge';
import { teamRankFrame } from '../components/teamFrames';
import { LiveCourts } from '../components/LiveCourt';
import { ErrorNote, Loading, SeatTrack, seatInfo, StatusMark, teamsTaken } from '../components/marks';
import liveStyles from '../components/LiveCourt.module.css';
import { post } from '../lib/api';
import { useApp } from '../lib/app';
import { awaitingCheckIn, CHECK_IN_POLL_MS, isPendingCheckIn, REGISTRATION_POLL_MS } from '../lib/checkInPoll';
import { formatDay, formatFee, formatTime } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import { DrawShow } from '../components/DrawShow';
import { NotFoundPage } from './NotFound';
import { Rung } from './Rankings';
import rankStyles from './Rankings.module.css';
import { SquadPanel } from './SquadPanel';
import { imageFallback, largeCoverUrl } from '../lib/thumbnail';
import styles from './Event.module.css';
import { PassSectionHead, passTheme, passWide } from '../components/PlayerPass';

function registrationOpen(e: EventDetail): boolean {
  if (e.state !== 'registration') return false;
  const now = Date.now();
  if (e.registrationOpensAt && new Date(e.registrationOpensAt).getTime() > now) return false;
  if (e.registrationClosesAt && new Date(e.registrationClosesAt).getTime() <= now) return false;
  return true;
}

function placingRule(e: EventDetail): string {
  const o = e.formatOptions;
  // 開賽前沒有鎖定名次數的舊賽事，照當時的設定說明
  const legacy = (e.state === 'running' || e.state === 'finished') && o.classifyTo == null;
  const depth = Math.max(o.placings ?? 0, legacy ? 0 : (o.classifyTo ?? rankedPlaces(e.prizes)));
  const third = !legacy || o.thirdPlaceMatch || depth >= 3 ? '進行季軍賽' : '準決賽敗者並列第三';
  const classification = depth > 4 ? `，前 ${depth} 名內同輪淘汰的選手加打排位賽分出名次` : '';
  return `${third}${classification}`;
}

function formatRule(e: EventDetail): string {
  const o = e.formatOptions;
  const cut = o.placings ? `取前 ${Math.max(o.placings, o.classifyTo ?? rankedPlaces(e.prizes))} 名記錄名次與積分。` : '';
  if (e.format === 'heats') {
    const size = o.heatSize ?? DEFAULT_HEAT_SIZE;
    const advance = o.heatAdvance ?? DEFAULT_HEAT_ADVANCE;
    return `分組晉級，每組最多 ${size} 人、前 ${advance} 名晉級下一輪，直到剩一組決賽。決賽排出全部名次，其餘依止步輪次與組內名次排名，同名次並列。第 1 輪${o.seeding === 'random' ? '隨機分組' : '依報名順序分組'}。${cut}`;
  }
  const win = WIN_ONLY_GAMES.includes(e.game) ? '每場只記勝負' : `先得 ${o.pointsToWin} 分獲勝`;
  if (isTeamFormat(e.format)) {
    const individual = o.teamIndividualPoints ?? true;
    const club = o.teamClubPoints ?? true;
    const points =
      individual && club ? '隊員各自拿隊伍的名次積分，計入個人與所屬戰隊積分。'
      : individual ? '隊員各自拿隊伍的名次積分，只計入個人積分。'
      : club ? '隊員的名次積分只計入所屬戰隊積分，不計入個人積分。'
      : '只記名次，不計積分。';
    const buyBack =
      o.maxEntries > 1 ? `開放買命：每隊最多報名 ${o.maxEntries} 次，隊伍滿員後由隊長整隊再報名，每位隊員各付一次報名費，組成新的一隊各占一個籤位。有隊伍再報名時，籤表分成上下半區：每隊第一次報名集中在上半區，再報名的隊伍在下半區；輪空先給再報名的隊伍，首輪不會抽到自己隊，每次報名的積分都會加總。` : '';
    const versus =
      e.format === 'team_round_robin'
        ? `每隊與其他隊各打一場，依勝場、淨勝分、總得分排名${o.playoffSize ? `，打完後取前 ${o.playoffSize} 隊進行單淘汰決賽圈，${placingRule(e)}` : ''}`
        : `隊伍之間打單淘汰，${placingRule(e)}`;
    return `${FORMAT_LABELS[e.format]}，每隊 ${o.teamSize ?? DEFAULT_TEAM_SIZE} 人，報名後在這頁自己建隊或用隊伍代碼加入，也可以請工作人員現場分隊；${versus}。每位隊員使用一顆陀螺，兩隊依出場順序一對一各打一局，得分累加到隊伍，隊伍先得 ${o.pointsToWin} 分獲勝；一輪打完都沒達到，重新排出場順序繼續比賽。${points}${buyBack}${cut}`;
  }
  if (e.format === 'single_elimination') {
    const buyBack =
      o.maxEntries > 1 ? `開放買命：每人最多報名 ${o.maxEntries} 次，每次報名各占一個籤位、各付一次報名費。有人買命時，籤表分成上下半區：第一條命集中在上半區，第二條命以後在下半區；輪空先給第二條命以後，首輪不會抽到自己，每條命的積分都會加總。` : '';
    return `單淘汰，${win}，${placingRule(e)}。首輪${o.seeding === 'random' ? '隨機配對' : '依報名順序配對'}。${buyBack}${cut}`;
  }
  const playoff = o.playoffSize ? `打完後依戰績取前 ${o.playoffSize} 名進行單淘汰決賽圈，${placingRule(e)}。` : '';
  if (e.format === 'swiss') return `瑞士制 ${o.swissRounds} 輪，先得 ${o.pointsToWin} 分獲勝。人數為奇數時，輪空計 1 勝。${playoff}${cut}`;
  return `循環賽，每位選手與其他人各打一場，先得 ${o.pointsToWin} 分獲勝。${playoff}${cut}`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // LINE 等內建瀏覽器或非 HTTPS 環境不支援 Clipboard API，改用舊方法
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      area.remove();
    }
  }
}

function CopyLinkButton({ eventId }: { eventId: number }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      className={`btn btn-outline btn-small ${styles.copyLink}`}
      aria-live="polite"
      onClick={async () => {
        const ok = await copyText(`${window.location.origin}/events/${eventId}`);
        setState(ok ? 'copied' : 'failed');
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setState('idle'), 2000);
      }}
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        {state === 'copied' ? (
          <path d="M20 6 9 17l-5-5" />
        ) : (
          <>
            <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
            <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
          </>
        )}
      </svg>
      {state === 'copied' ? '已複製連結' : state === 'failed' ? '複製失敗，請手動複製網址' : '複製賽事連結'}
    </button>
  );
}

function MyLife({ event, mine, numbered, onChange }: { event: EventDetail; mine: MyEntry; numbered: boolean; onChange: (e: EventDetail) => void }) {
  const [confirmCancel, setConfirmCancel] = useState(false);
  const cancel = useAction((entryId: number) => post<EventDetail>(`/members/entries/${entryId}/cancel`));
  const beforeStart = event.state === 'registration' || event.state === 'check_in';
  const label = numbered ? `第 ${mine.life} 次報名：` : '';
  return (
    <div className={styles.life}>
      <p className={styles.mine}>
        {mine.status === 'confirmed' && <>{label || '你已報名，'}取得正取名額。</>}
        {mine.status === 'waitlisted' && (
          <>
            {label || '你'}在候補第 {mine.waitlistPosition} 位。有人取消時會依序遞補，轉正取時會通知你。
          </>
        )}
        {mine.status === 'no_show' && <>{label}開賽時尚未報到，記為未到。</>}
      </p>
      {mine.checkedIn ? (
        <p className={styles.checked}>已完成報到</p>
      ) : (
        beforeStart &&
        !numbered && (
          <p className="muted">
            比賽當天到櫃台出示 <Link to="/account">報到碼</Link>，付款後完成報到。
          </p>
        )
      )}
      {beforeStart && !mine.checkedIn && (
        <div className="cluster">
          {confirmCancel ? (
            <>
              <span>確定要取消{numbered ? `第 ${mine.life} 次` : ''}報名？</span>
              <button
                type="button"
                className="btn btn-outline btn-small"
                disabled={cancel.pending}
                onClick={async () => {
                  const next = await cancel.run(mine.id);
                  if (next) {
                    onChange(next);
                    setConfirmCancel(false);
                  }
                }}
              >
                取消報名
              </button>
              <button type="button" className="btn-link" onClick={() => setConfirmCancel(false)}>
                保留報名
              </button>
            </>
          ) : (
            <button type="button" className="btn-link" onClick={() => setConfirmCancel(true)}>
              取消報名
            </button>
          )}
        </div>
      )}
      {cancel.error && <ErrorNote message={cancel.error} />}
    </div>
  );
}

function EntryPanel({ event, onChange }: { event: EventDetail; onChange: (e: EventDetail) => void }) {
  const { member, memberLoading } = useApp();
  const register = useAction(() => post<EventDetail>(`/members/events/${event.id}/entries`));
  const open = registrationOpen(event);
  const mine = event.myEntries;
  const maxEntries = event.formatOptions.maxEntries;
  const { seats, teamSize } = seatInfo(event);
  const full = event.confirmed >= seats;

  if (memberLoading) return <Loading label="正在確認登入狀態" />;

  if (mine.length > 0) {
    // 團體賽的買命由隊長在隊伍裡整隊再報名
    const canBuy = open && mine.length < maxEntries && !isTeamFormat(event.format);
    const beforeStart = event.state === 'registration' || event.state === 'check_in';
    return (
      <div className={styles.panel}>
        {mine.map((entry) => (
          <MyLife key={entry.id} event={event} mine={entry} numbered={mine.length > 1} onChange={onChange} />
        ))}
        {isTeamFormat(event.format) && <SquadPanel event={event} registrationOpen={open} onChange={onChange} />}
        {mine.length > 1 && beforeStart && mine.some((e) => !e.checkedIn) && (
          <p className="muted">
            比賽當天到櫃台出示 <Link to="/account">報到碼</Link>，每次報名各付一次報名費，掃一次就全部報到。
          </p>
        )}
        {canBuy && (
          <div className={styles.buyBack}>
            <p>
              這場開放買命，你已報名 {mine.length} 次，最多 {maxEntries} 次。再報名一次會多一個籤位{full ? '，正取已滿，會列入候補' : ''}。
            </p>
            <button
              type="button"
              className="btn btn-outline"
              disabled={register.pending}
              onClick={async () => {
                const next = await register.run();
                if (next) onChange(next);
              }}
            >
              買命：再報名一次
            </button>
            {register.error && <ErrorNote message={register.error} />}
          </div>
        )}
      </div>
    );
  }

  if (!open) {
    const reason =
      event.state === 'registration' && event.registrationOpensAt && new Date(event.registrationOpensAt).getTime() > Date.now()
        ? `${formatDay(event.registrationOpensAt)} ${formatTime(event.registrationOpensAt)} 開放報名。`
        : event.state === 'registration'
          ? '報名已截止。'
          : event.state === 'check_in'
            ? '報名已截止，現場報到進行中。'
            : null;
    return reason ? <p className={styles.panel}>{reason}</p> : null;
  }

  if (!member) {
    return (
      <div className={styles.panel}>
        <p>登入後即可報名{full ? '候補' : ''}。</p>
        <Link className="btn" to={`/account?next=/events/${event.id}`}>
          登入報名
        </Link>
      </div>
    );
  }

  if (!member.profileComplete) {
    return (
      <div className={styles.panel}>
        <p>報名前請先填寫選手名稱。</p>
        <Link className="btn" to={`/account?next=/events/${event.id}`}>
          填寫選手資料
        </Link>
      </div>
    );
  }

  return (
    <div className={styles.panel}>
      <p>
        {full
          ? `正取已滿，報名後列入候補第 ${event.waitlisted + 1} 位。`
          : teamSize
            ? `名額 ${event.capacity} 隊（每隊 ${teamSize} 人），目前佔 ${teamsTaken(event.confirmed, teamSize)} 隊，還能報名 ${seats - event.confirmed} 人。`
            : `尚有 ${seats - event.confirmed} 個名額。`}
        {maxEntries > 1 && (isTeamFormat(event.format) ? `這場開放買命，每隊最多報名 ${maxEntries} 次，由隊長整隊再報名。` : `這場開放買命，每人最多報名 ${maxEntries} 次。`)}
      </p>
      <button
        type="button"
        className="btn"
        disabled={register.pending}
        onClick={async () => {
          const next = await register.run();
          if (next) onChange(next);
        }}
      >
        {full ? '報名候補' : '報名'}
      </button>
      {register.error && <ErrorNote message={register.error} />}
    </div>
  );
}

function ActivityPhotos({ name, photos }: { name: string; photos: EventPhoto[] }) {
  const [currentId, setCurrentId] = useState(photos[0]?.id ?? 0);
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const index = Math.max(0, photos.findIndex((photo) => photo.id === currentId));
  const current = photos[index] ?? photos[0];

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  if (!current) return null;
  const step = (delta: number) => {
    const next = photos[(index + delta + photos.length) % photos.length];
    if (next) setCurrentId(next.id);
  };

  return (
    <section className="section" aria-labelledby="photos-title">
      <button type="button" className={styles.frame} onClick={() => setOpen(true)} aria-label={`放大${name}的活動圖`}>
        <img src={current.url} alt="" />
      </button>
      {photos.length > 1 && (
        <div className={styles.strip}>
          {photos.map((photo, i) => (
            <button
              key={photo.id}
              type="button"
              className={i === index ? styles.thumbOn : styles.thumb}
              aria-label={`第 ${i + 1} 張`}
              aria-pressed={i === index}
              onClick={() => setCurrentId(photo.id)}
            >
              <img src={photo.url} alt="" />
            </button>
          ))}
        </div>
      )}
      <dialog
        ref={dialogRef}
        className={styles.viewer}
        aria-label={`${name}的活動圖`}
        onClose={() => setOpen(false)}
        onKeyDown={(e) => {
          if (photos.length < 2) return;
          if (e.key === 'ArrowRight') {
            e.preventDefault();
            step(1);
          }
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            step(-1);
          }
        }}
      >
        <img src={current.url} alt={`${name}的活動圖`} />
        <div className={styles.viewerBar}>
          {photos.length > 1 ? (
            <div className="cluster">
              <button type="button" className="btn btn-outline btn-small" onClick={() => step(-1)}>
                上一張
              </button>
              <span className="num">
                {index + 1} / {photos.length}
              </span>
              <button type="button" className="btn btn-outline btn-small" onClick={() => step(1)}>
                下一張
              </button>
            </div>
          ) : (
            <span />
          )}
          <form method="dialog">
            <button type="submit" className="btn btn-small">
              關閉
            </button>
          </form>
        </div>
      </dialog>
    </section>
  );
}

function PrizeList({ prizes }: { prizes: EventPrize[] }) {
  return (
    <ul className={styles.prizes}>
      <li className={styles.prizeHead}>
        <span>獎項</span>
        <span>獎品</span>
      </li>
      {prizes.map((prize, index) => (
        <li key={`${prize.name}-${index}`} className={styles.prize}>
          <span className={styles.prizeLabel}>{prizePlace(index)}</span>
          <span>{prize.name}</span>
        </li>
      ))}
    </ul>
  );
}


type RosterRow = EventDetail['roster'][number];

function RosterTable({ rows, caption, waitlisted = false }: { rows: RosterRow[]; caption: string; waitlisted?: boolean }) {
  return (
    <div className="table-scroll">
      <table className={`table ${styles.roster}`}>
        <caption className="visually-hidden">{caption}</caption>
        <thead>
          <tr>
            <th scope="col" className={styles.rosterNo}>
              #
            </th>
            <th scope="col">暱稱</th>
            <th scope="col">戰隊</th>
            <th scope="col">報到狀態</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.entryId}>
              <td className={`num muted ${styles.rosterNo}`}>{i + 1}</td>
              <td>{r.name}</td>
              <td className="muted">{r.teamName ?? '—'}</td>
              <td>{waitlisted ? <span className="muted">候補中</span> : r.checkedIn ? <span className={styles.tag}>已報到</span> : <span className="muted">未報到</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function EventPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const { config } = useApp();
  // 等著報到的選手：櫃台掃碼後不用重新整理就看到「已完成報到」。
  // 報名期間：名單與剩餘名額跟著別人的報名、取消更新，不會看著有名額、按下去才發現是候補
  const event = useResource<EventDetail>(id ? `/dojo/events/${id}` : null, {
    pollMs: (d) => {
      if (!d) return undefined;
      if (awaitingCheckIn(d.state, d.startsAt) && d.myEntries.some((x) => isPendingCheckIn(x))) return CHECK_IN_POLL_MS;
      return d.state === 'registration' ? REGISTRATION_POLL_MS : undefined;
    },
  });
  const live = event.data?.state === 'running';
  const canBet = config.features.betting && Boolean(event.data?.bettingEnabled) && (live || event.data?.state === 'check_in' || event.data?.state === 'finished');
  const betting = canBet && params.get('tab') === 'bets';
  // 「猜誰贏」頁籤看不到賽程，不用一直更新
  const board = useResource<EventBoard>(id && event.data && !betting && (live || event.data.state === 'finished') ? `/dojo/events/${id}/board` : null, {
    pollMs: live ? 3000 : undefined,
  });
  if (!id) return <Navigate to="/" replace />;

  if (event.status === 404) return <NotFoundPage />;
  if (!event.data) {
    return <div className={`page ${passTheme}`}>{event.error ? <ErrorNote message={event.error} onRetry={event.reload} /> : <Loading />}</div>;
  }
  const e = event.data;
  const confirmed = e.roster.filter((r) => r.status === 'confirmed');
  const squadOf = new Map(e.squads.flatMap((squad) => squad.members.map((m) => [m.entryId, squad.name] as const)));
  const waitlist = e.roster.filter((r) => r.status === 'waitlisted');
  // 只顯示前 4 名；獎項超過 4 個時依獎項數
  const shownPlaces = e.formatOptions.classifyTo ?? rankedPlaces(e.prizes);
  const ranked =
    e.state === 'finished' ? [...confirmed].filter((r) => r.finalRank && r.finalRank <= shownPlaces).sort((a, b) => a.finalRank! - b.finalRank!) : [];

  return (
    <div className={`page-wide ${passTheme}`} data-m1="">
      <Link to="/" className={styles.back}>
        所有賽事
      </Link>
      {e.coverUrl && <img className={styles.cover} src={largeCoverUrl(e.coverUrl)} onError={imageFallback(largeCoverUrl(e.coverUrl), e.coverUrl)} alt={`${e.name}的公告圖`} />}
      <header className={styles.head}>
        <p className={`${passWide} ${styles.eyebrow}`}>Event · {GAME_LABELS[e.game]}</p>
        <h1 className={styles.title}>{e.name}</h1>
        <p className={styles.when}>
          <span className={`${styles.time} num`}>{formatTime(e.startsAt)}</span>
          <span>{formatDay(e.startsAt)}</span>
        </p>
        <div className={styles.facts}>
          <StatusMark state={e.state} />
          <span>{GAME_LABELS[e.game]}</span>
          {eventFormatLabel(e) && <span>{eventFormatLabel(e)}</span>}
          <span>報名費 {formatFee(e.entryFee)}</span>
          {e.attendancePoints > 0 && <span>參賽加 {e.attendancePoints} 賽季積分</span>}
          {e.participationPoints > 0 && <span>參賽可得 {e.participationPoints} 點</span>}
          {e.participationDecoration && (
            <span>
              參賽可得{DECORATION_KIND_LABELS[e.participationDecoration.kind]}「{e.participationDecoration.name}」
            </span>
          )}
        </div>
        <SeatTrack event={e} />
        {config.venues[0]?.address && <p className={styles.address}>{config.venues[0].address}</p>}
      </header>

      {/* 自己的報名與報到狀態緊接在賽事名稱下面，不用捲過比分與照片才看得到 */}
      <div className={styles.entry}>
        <EntryPanel event={e} onChange={event.setData} />
        <div className={styles.share}>
          <CopyLinkButton eventId={e.id} />
        </div>
      </div>

      {canBet && (
        <nav className={`tabs ${styles.tabs}`} aria-label="賽事內容">
          <Link to={`/events/${e.id}`} className="tab" aria-current={betting ? undefined : 'page'} replace>
            賽況
          </Link>
          <Link to={`/events/${e.id}?tab=bets`} className="tab" aria-current={betting ? 'page' : undefined} replace>
            猜誰贏
          </Link>
        </nav>
      )}

      {betting ? (
        <BetPanel eventId={e.id} state={e.state} />
      ) : (
        <>
          {live && (
            <div className={styles.now} aria-live="polite" aria-label="場上比分">
              <div className={liveStyles.band}>
                <LiveCourts
                  matches={board.data?.matches ?? []}
                  heats={board.data?.heats}
                  loading={!board.data && board.loading}
                  winOnly={WIN_ONLY_GAMES.includes(e.game)}
                  layout="row"
                />
              </div>
            </div>
          )}

          {e.photos.length > 0 && <ActivityPhotos name={e.name} photos={e.photos} />}

          <DrawShow eventId={e.id} state={e.state} />

          {live && (
            <section className={`section ${styles.board}`} aria-labelledby="board-title">
              <div className={styles.boardHead}>
                <PassSectionHead id="board-title" en="Live" zh="即時賽程" />
                <span className="muted">每 3 秒更新{board.error ? '，連線中斷，顯示上次收到的比分' : ''}</span>
              </div>
              {board.data ? (
                <BoardView board={board.data} myEntryIds={e.myEntries.map((x) => x.id)} />
              ) : board.error ? (
                <ErrorNote message={board.error} />
              ) : (
                <Loading label="正在載入賽程" />
              )}
            </section>
          )}

          {ranked.length > 0 && (
            <section className="section">
              <PassSectionHead en="Results" zh="名次" />
              <ol className={rankStyles.ladder}>
                {ranked.map((r) => (
                  <Rung
                    key={r.entryId}
                    rank={r.finalRank!}
                    avatar={<Avatar src={r.avatarUrl ?? null} name={r.name} size={44} titleFrameId={r.titleFrameId} customFrameId={r.equippedFrameId} frame={teamRankFrame(r.teamFrameRank)} />}
                    name={<Nickname name={r.name} title={r.title ?? null} />}
                    achievement={r.title && <TitleBadge title={r.title} />}
                    decoration={r.decorationTitle && <TitleBadge title={r.decorationTitle} />}
                    sub={squadOf.get(r.entryId) ?? r.teamName}
                    points={r.points ?? 0}
                    href={r.userId ? `/players/${r.userId}` : undefined}
                    bar={r.rankingBar}
                    uniform
                  />
                ))}
              </ol>
            </section>
          )}

          {e.state === 'finished' && (
            <details className={`section ${styles.board}`}>
              <summary className={`section-title ${styles.summary}`}>
                <span className={passWide}>Bracket</span> 賽程結果
              </summary>
              {board.data ? <BoardView board={board.data} myEntryIds={e.myEntries.map((x) => x.id)} /> : board.error ? <ErrorNote message={board.error} /> : <Loading label="正在載入賽程" />}
            </details>
          )}

          {e.prizes.length > 0 && (
            <section className="section" aria-labelledby="prizes-title">
              <PassSectionHead id="prizes-title" en="Prizes" zh="獎項" />
              <PrizeList prizes={e.prizes} />
            </section>
          )}

          <div className={styles.columns}>
            <section className="section">
              <PassSectionHead en="Format" zh="賽制" />
              <p>{formatRule(e)}</p>
              {e.description && (
                <>
                  <h3 className={styles.subTitle}>說明</h3>
                  <p className={styles.pre}>{e.description}</p>
                </>
              )}
            </section>

            {e.publicRoster && e.state !== 'finished' && (
              <section className="section">
                <PassSectionHead en="Entries" zh="報名名單" />
                {e.squads.length > 0 && (
                  <>
                    <h3 className={styles.subTitle}>隊伍 {e.squads.length} 隊</h3>
                    <ul className={styles.squads}>
                      {e.squads.map((squad) => (
                        <li key={squad.id}>
                          <strong>{squad.name}</strong>
                          <span className="muted">{squad.members.map((m) => m.name).join('、')}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {confirmed.length === 0 && waitlist.length === 0 && <p className="muted">還沒有人報名。</p>}
                {confirmed.length > 0 && (
                  <RosterTable rows={confirmed} caption="已確認報名" />
                )}
                {waitlist.length > 0 && (
                  <>
                    <h3 className={styles.subTitle}>
                      {ENTRY_STATUS_LABELS.waitlisted} {waitlist.length} 人
                    </h3>
                    <RosterTable rows={waitlist} caption={ENTRY_STATUS_LABELS.waitlisted} waitlisted />
                  </>
                )}
              </section>
            )}
          </div>
        </>
      )}
    </div>
  );
}
