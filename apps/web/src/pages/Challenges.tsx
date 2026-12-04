import {
  CHALLENGE_ROLE_LABELS,
  challengeTitleRef,
  DECORATION_KIND_LABELS,
  type ChallengeCard,
  type ChallengeLadder,
  type ChallengeLadderRow,
  type ChallengeLog,
  type ChallengeMilestone,
  type ChallengeSummary,
  type PlayerChallenge,
} from '@funplanet/shared';
import { useEffect, useRef, useState, type Ref } from 'react';
import { Link, useParams } from 'react-router';
import { Avatar } from '../components/Avatar';
import { ErrorNote, Loading } from '../components/marks';
import { Nickname } from '../components/Nickname';
import { PassHero, PassSectionHead, passTheme } from '../components/PlayerPass';
import { TitleBadge } from '../components/TitleBadge';
import { useApp } from '../lib/app';
import { formatDate, formatDateTime, formatFee } from '../lib/format';
import { useResource } from '../lib/hooks';
import styles from './Challenges.module.css';
import { NotFoundPage } from './NotFound';
import { Rung } from './Rankings';
import rankStyles from './Rankings.module.css';

type MileState = 'done' | 'next' | 'locked';

const roleName = (c: Pick<ChallengeSummary, 'role' | 'name'>) => `${CHALLENGE_ROLE_LABELS[c.role]}・${c.name}`;
const bossNo = (id: number) => `Boss ${String(id).padStart(2, '0')}`;
const tone = (c: Pick<ChallengeSummary, 'role'>) => (c.role === 'boss' ? 'boss' : 'gym');

/** 已領的是 done；第一個還沒領的是 next（勝場已經超過門檻的新里程碑，下一勝會補發）；其餘 locked */
function mileStates(milestones: ChallengeMilestone[], claimed: number[]): Map<number, MileState> {
  const done = new Set(claimed);
  let nextFound = false;
  return new Map(
    milestones.map((m) => {
      if (done.has(m.id)) return [m.id, 'done'];
      if (!nextFound) {
        nextFound = true;
        return [m.id, 'next'];
      }
      return [m.id, 'locked'];
    }),
  );
}

/** 稱號以外的獎勵；稱號另外用 TitleBadge 畫，和選手實際配戴的樣子一致 */
function rewardText(m: ChallengeMilestone): string {
  return [
    ...(m.points > 0 ? [`${m.points} 點`] : []),
    ...(m.decoration ? [`${DECORATION_KIND_LABELS[m.decoration.kind]}「${m.decoration.name}」`] : []),
    ...(m.product ? [m.product.name] : []),
  ].join('＋');
}

/** 挑戰一次的報名費，例如「挑戰一次 NT$ 50」；不收費時是「免費挑戰」 */
export function challengeFee(c: Pick<ChallengeSummary, 'entryFee'>): string {
  return c.entryFee > 0 ? `挑戰一次 ${formatFee(c.entryFee)}` : '免費挑戰';
}

function period(c: ChallengeSummary): string {
  if (c.endsAt) return `${c.role === 'boss' ? '期間限定・' : ''}到 ${formatDate(c.endsAt)}`;
  return '常駐挑戰';
}

/** 一個挑戰最接近的下一個獎勵：還差幾勝、獎勵內容 */
export function nextReward(c: ChallengeCard): { milestone: ChallengeMilestone; remaining: number } | null {
  const claimed = new Set(c.progress?.claimedMilestoneIds ?? []);
  const wins = c.progress?.wins ?? 0;
  const m = c.milestones.find((x) => !claimed.has(x.id));
  return m ? { milestone: m, remaining: Math.max(1, m.wins - wins) } : null;
}

export function ChallengePortrait({ c }: { c: Pick<ChallengeSummary, 'role' | 'name' | 'imageUrl'> }) {
  return (
    <div className={styles.portrait} aria-hidden="true">
      {c.imageUrl ? <img src={c.imageUrl} alt="" loading="lazy" /> : CHALLENGE_ROLE_LABELS[c.role].slice(0, 1)}
    </div>
  );
}

/** 跟選手取得後在稱號頁、排名上看到的稱號一模一樣 */
function RewardTitle({ m }: { m: ChallengeMilestone }) {
  const title = challengeTitleRef(m);
  return title && <TitleBadge title={title} />;
}

function RewardItem({ m }: { m: ChallengeMilestone }) {
  return (
    <>
      {m.points > 0 && (
        <span className={styles.reward}>
          <span className={`${styles.pts} num`}>+{m.points}</span> 點
        </span>
      )}
      {m.decoration && (
        <span className={styles.reward}>
          {m.decoration.staticUrl && <img className={styles.rewardThumb} src={m.decoration.staticUrl} alt="" loading="lazy" />}
          {DECORATION_KIND_LABELS[m.decoration.kind]}「{m.decoration.name}」
        </span>
      )}
      {m.titleName && (
        <span className={styles.reward}>
          稱號 <RewardTitle m={m} />
        </span>
      )}
      {m.product && <span className={styles.reward}>🎁 {m.product.name}</span>}
    </>
  );
}

function Track({ milestones, wins, states }: { milestones: ChallengeMilestone[]; wins: number; states: Map<number, MileState> }) {
  const max = milestones.at(-1)?.wins ?? 1;
  const pct = (n: number) => `${(Math.min(n, max) / max) * 100}%`;
  return (
    <div className={styles.track} role="img" aria-label={`勝場進度 ${wins}／${max}`}>
      <div className={styles.fill} style={{ width: pct(wins) }} />
      {milestones.map((m) => (
        <span key={m.id}>
          <span className={styles.mark} data-state={states.get(m.id)} style={{ left: pct(m.wins) }} />
          <span className={`${styles.markLabel} num`} data-state={states.get(m.id)} style={{ left: pct(m.wins) }}>
            {m.wins}
          </span>
        </span>
      ))}
    </div>
  );
}

const rate = (wins: number, losses: number) => (wins + losses > 0 ? `${Math.round((wins * 100) / (wins + losses))}%` : '—');

function BossCard({ c, signedIn, onCollapse, collapseRef }: { c: ChallengeCard; signedIn: boolean; onCollapse?: () => void; collapseRef?: Ref<HTMLButtonElement> }) {
  const p = c.progress;
  const wins = p?.wins ?? 0;
  const states = mileStates(c.milestones, p?.claimedMilestoneIds ?? []);
  const cleared = [...states.values()].filter((s) => s === 'done').length;
  const next = nextReward(c);
  return (
    <article className={styles.card} data-tone={tone(c)} aria-label={roleName(c)}>
      <div className={styles.face}>
        <div className={`${styles.wide} ${styles.bar}`}>
          <b>{bossNo(c.id)}</b>
          <span className={styles.barEnd}>
            {c.milestones.length > 0 && (
              <span>
                Stage {cleared}/{c.milestones.length}
              </span>
            )}
            {onCollapse && (
              <button type="button" ref={collapseRef} className={styles.collapse} aria-expanded="true" aria-label={`收合「${roleName(c)}」`} onClick={onCollapse}>
                <span className={styles.chevron} aria-hidden="true" />
              </button>
            )}
          </span>
        </div>
        <div className={styles.top}>
          <ChallengePortrait c={c} />
          <div className={styles.ident}>
            <p className={styles.role}>{CHALLENGE_ROLE_LABELS[c.role]}</p>
            <h2 className={styles.name}>{c.name}</h2>
            <p className={styles.period}>{period(c)}</p>
            <p className={styles.fee} data-free={c.entryFee > 0 ? undefined : ''}>
              {c.entryFee > 0 ? (
                <>
                  挑戰一次 <strong className="num">{formatFee(c.entryFee)}</strong>
                </>
              ) : (
                '免費挑戰'
              )}
            </p>
          </div>
        </div>
        {c.description && <p className={styles.note}>{c.description}</p>}
        {/* 先放目標：進度條與下一個獎勵緊接在館主名字下面，戰績放後面 */}
        {c.milestones.length > 0 && <Track milestones={c.milestones} wins={wins} states={states} />}
        {next && (
          <p className={styles.next}>
            <span className={`${styles.wide} ${styles.nextLbl}`}>Next Reward</span>
            {wins === 0 && next.milestone.wins === 1 ? (
              '首勝'
            ) : (
              <>
                再勝 <strong className="num">{next.remaining}</strong> 場
              </>
            )}
            可得：
            {next.milestone.titleName && (
              <>
                稱號 <RewardTitle m={next.milestone} />
                {rewardText(next.milestone) && '＋'}
              </>
            )}
            {rewardText(next.milestone)}
          </p>
        )}
        {/* 還沒挑戰過時四格都是 0，不顯示；有紀錄後才出現 */}
        {p && p.wins + p.losses > 0 && (
          <dl className={styles.stats}>
            <div className={styles.stat}>
              <dt className={`${styles.wide} ${styles.lbl}`}>Win</dt>
              <dd className={`${styles.res} ${styles.resGold} num`}>{p.wins}</dd>
            </div>
            <div className={styles.stat}>
              <dt className={`${styles.wide} ${styles.lbl}`}>Lose</dt>
              <dd className={`${styles.res} num`}>{p.losses}</dd>
            </div>
            <div className={styles.stat}>
              <dt className={`${styles.wide} ${styles.lbl}`}>Tries</dt>
              <dd className={`${styles.res} num`}>{p.wins + p.losses}</dd>
            </div>
            <div className={styles.stat}>
              <dt className={`${styles.wide} ${styles.lbl}`}>Rate</dt>
              <dd className={`${styles.res} num`}>{rate(p.wins, p.losses)}</dd>
            </div>
          </dl>
        )}
        {/* 全部門檻收合起來：下一個獎勵已經寫在上面，想看完整清單再展開，好幾個館主時頁面不會太長 */}
        {c.milestones.length > 0 && (
          <details className={styles.allMiles}>
            <summary>
              全部獎勵<span className="num">（{c.milestones.length} 個門檻）</span>
            </summary>
            <ol className={styles.miles}>
              {c.milestones.map((m) => {
                const state = states.get(m.id)!;
                return (
                  <li key={m.id} className={styles.mile} data-state={state}>
                    <span className={`${styles.wide} ${styles.mileAt} num`}>
                      {m.wins}
                      <small>Win{m.wins > 1 ? 's' : ''}</small>
                    </span>
                    <span className={styles.rewards}>
                      <RewardItem m={m} />
                    </span>
                    <span className={styles.state} data-state={state}>
                      {state === 'done' ? '已領取' : `差 ${Math.max(1, m.wins - wins)} 勝`}
                    </span>
                  </li>
                );
              })}
            </ol>
          </details>
        )}
        <p className={styles.note}>
          累計 <span className="num">{c.challengers}</span> 人挑戰，{CHALLENGE_ROLE_LABELS[c.role]}被打倒 <span className="num">{c.defeats}</span> 次。
        </p>
        <div className={styles.cardActions}>
          <Link to={`/challenges/${c.id}`} className="btn btn-outline">
            看挑戰榜
          </Link>
          {signedIn ? (
            <Link to={`/challenges/${c.id}/me`} className="btn btn-outline">
              我的紀錄
            </Link>
          ) : (
            <Link to="/account" className="btn btn-outline">
              登入看進度
            </Link>
          )}
        </div>
      </div>
    </article>
  );
}

/** 挑戰列表的一列：頭像、名稱、報名費與下一個獎勵、進度；點一下展開成完整卡片 */
function BossListRow({ c, signedIn, open, onToggle }: { c: ChallengeCard; signedIn: boolean; open: boolean; onToggle: () => void }) {
  const wins = c.progress?.wins ?? 0;
  const goal = c.milestones.at(-1)?.wins ?? 0;
  const next = nextReward(c);
  const rowRef = useRef<HTMLButtonElement>(null);
  const collapseRef = useRef<HTMLButtonElement>(null);
  const toggled = useRef(false);
  // 展開後列本身消失，焦點移到卡片的收合鈕；收合後回到這一列，鍵盤操作不會迷路
  useEffect(() => {
    if (!toggled.current) return;
    (open ? collapseRef : rowRef).current?.focus({ preventScroll: true });
  }, [open]);
  const toggle = () => {
    toggled.current = true;
    onToggle();
  };
  if (open) return <BossCard c={c} signedIn={signedIn} onCollapse={toggle} collapseRef={collapseRef} />;
  return (
    <button ref={rowRef} type="button" className={styles.bossRow} data-tone={tone(c)} aria-expanded={false} onClick={toggle}>
      <ChallengePortrait c={c} />
      <span className={styles.rowMain}>
        <span className={styles.bossName}>{roleName(c)}</span>
        <span className={styles.rowMeta}>
          <span data-fee={c.entryFee > 0 || undefined}>{challengeFee(c)}</span>
          {next && <span>・再 {next.remaining} 勝得獎</span>}
          {!next && goal > 0 && <span>・獎勵全領</span>}
        </span>
        {goal > 0 && (
          <span className={styles.mini}>
            <i style={{ width: `${Math.min(100, (wins / goal) * 100)}%` }} />
          </span>
        )}
      </span>
      <span className={`${styles.bossWins} num`}>
        <b>{wins}</b>
        {goal > 0 ? `／${goal} 勝` : '勝'}
      </span>
      <span className={styles.chevron} aria-hidden="true" />
    </button>
  );
}

/** /challenges：挑戰列表 */
export function ChallengesPage() {
  const { member } = useApp();
  const res = useResource<ChallengeCard[]>(`/dojo/challenges${member ? `?u=${member.id}` : ''}`);
  const [openId, setOpenId] = useState<number | null>(null);
  return (
    <div className={`page ${passTheme}`}>
      <PassHero eyebrow="FUNPLANET · 館主挑戰" word="Challenge" punch="Boss." label="挑戰館主" />
      {res.error && <ErrorNote message={res.error} onRetry={res.reload} />}
      {!res.data && !res.error && <Loading />}
      {res.data?.length === 0 && (
        <div className={styles.empty}>
          <p>目前沒有開放中的挑戰。新的館主或魔王登場時，會出現在這一頁。</p>
          <Link to="/" className="btn btn-outline">
            回到賽事
          </Link>
        </div>
      )}
      {res.data && res.data.length > 0 && (
        // 順序由後台排定
        <div className={styles.bossRows}>
          {res.data.map((c) => (
            <BossListRow
              key={c.id}
              c={c}
              signedIn={Boolean(member)}
              open={openId === c.id}
              onToggle={() => setOpenId((id) => (id === c.id ? null : c.id))}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function BossHero({ c, tab }: { c: ChallengeSummary; tab: 'ranks' | 'me' }) {
  return (
    <>
      <PassHero
        eyebrow={`FUNPLANET · ${CHALLENGE_ROLE_LABELS[c.role]}挑戰 · ${challengeFee(c)}`}
        word={bossNo(c.id)}
        punch={tab === 'ranks' ? 'Ranks.' : 'Log.'}
        title={roleName(c)}
        aside={
          <Link to="/challenges" className="muted">
            回到挑戰
          </Link>
        }
      />
      <nav className="tabs" aria-label="挑戰頁">
        <Link to={`/challenges/${c.id}`} className="tab" aria-current={tab === 'ranks' ? 'page' : undefined}>
          挑戰榜
        </Link>
        <Link to={`/challenges/${c.id}/me`} className="tab" aria-current={tab === 'me' ? 'page' : undefined}>
          我的紀錄
        </Link>
      </nav>
    </>
  );
}

function LadderRung({ p, yours }: { p: ChallengeLadderRow; yours: boolean }) {
  return (
    <Rung
      rank={p.rank}
      avatar={<Avatar src={p.avatarUrl} name={p.name} size={44} titleFrameId={p.titleFrameId} customFrameId={p.equippedFrameId} />}
      name={
        <>
          <Nickname name={p.name} title={p.title} />
          {yours && <span className={rankStyles.youMark}>你</span>}
        </>
      }
      achievement={p.title && <TitleBadge title={p.title} />}
      decoration={p.decorationTitle && <TitleBadge title={p.decorationTitle} />}
      sub={
        <span className={styles.subLine}>
          {p.teamName && <span className={rankStyles.team}>{p.teamName}</span>}
          <span className="num">挑戰 {p.tries} 次</span>
        </span>
      }
      medals={p.reached > 0 ? <span className="num">已達 {p.reached} 勝</span> : undefined}
      points={p.points}
      unit="勝"
      href={`/players/${p.userId}`}
      bar={p.rankingBar}
      uniform
    />
  );
}

/** /challenges/:id：挑戰榜 */
export function ChallengeRanksPage() {
  const { id } = useParams();
  const { member, memberLoading } = useApp();
  const res = useResource<ChallengeLadder>(`/dojo/challenges/${id}/ladder`);
  if (res.status === 404) return <NotFoundPage />;
  if (!res.data)
    return <div className={`page ${passTheme}`}>{res.error ? <ErrorNote message={res.error} onRetry={res.reload} /> : <Loading />}</div>;
  const { challenge: c, rows } = res.data;
  const mine = member ? rows.find((r) => r.userId === member.id) : undefined;
  return (
    <div className={`page ${passTheme}`}>
      <BossHero c={c} tab="ranks" />
      <p className={styles.lead}>
        累計 <span className="num">{c.challengers}</span> 人挑戰，被打倒 <span className="num">{c.defeats}</span> 次。依勝場排名，同勝場時挑戰次數少的排前面。
      </p>
      {!memberLoading && (
        <section className={rankStyles.mine} aria-label="你的名次">
          <h2 className={rankStyles.mineTitle}>你的名次</h2>
          {!member && (
            <p>
              登入後可以查看自己的名次。<Link to="/account">登入</Link>
            </p>
          )}
          {member && !mine && <p>你還沒有挑戰過{roleName(c)}，到櫃台就可以挑戰。</p>}
          {mine && (
            <ol className={rankStyles.ladder}>
              <LadderRung p={mine} yours />
            </ol>
          )}
        </section>
      )}
      {rows.length === 0 ? (
        <div className={styles.empty} style={{ marginTop: 'var(--space-7)' }}>
          <p>還沒有人挑戰過。第一個打倒{CHALLENGE_ROLE_LABELS[c.role]}的人會排在第一名。</p>
          <Link to="/challenges" className="btn btn-outline">
            看挑戰獎勵
          </Link>
        </div>
      ) : (
        // 和上面「你的名次」分開：完整榜單自己一個標題，只有自己一人上榜時也不會看起來像同一列印了兩次
        <section className="section" aria-labelledby="challenge-ladder-title">
          <PassSectionHead id="challenge-ladder-title" en="Ranking" zh="挑戰榜" />
          <ol className={rankStyles.ladder}>
            {rows.map((p) => (
              <LadderRung key={p.userId} p={p} yours={p.userId === member?.id} />
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}

/** /challenges/:id/me：自己的挑戰紀錄 */
export function ChallengeLogPage() {
  const { id } = useParams();
  const { member, memberLoading } = useApp();
  const res = useResource<ChallengeLog>(member ? `/members/me/challenges/${id}` : null);
  const ladder = useResource<ChallengeLadder>(!member && !memberLoading ? `/dojo/challenges/${id}/ladder` : null);
  if (res.status === 404 || ladder.status === 404) return <NotFoundPage />;
  const challenge = res.data?.challenge ?? ladder.data?.challenge;
  if (!challenge)
    return (
      <div className={`page ${passTheme}`}>
        {res.error || ladder.error ? <ErrorNote message={(res.error ?? ladder.error)!} onRetry={member ? res.reload : ladder.reload} /> : <Loading />}
      </div>
    );
  return (
    <div className={`page ${passTheme}`}>
      <BossHero c={challenge} tab="me" />
      <PassSectionHead en="Records" zh="挑戰紀錄" />
      {!member && (
        <div className={styles.empty}>
          <p>登入後可以查看自己的挑戰紀錄與已領取的獎勵。</p>
          <Link to="/account" className="btn btn-outline">
            登入或加入
          </Link>
        </div>
      )}
      {res.data && (
        <>
          <div className={styles.recordCard}>
            <dl className={styles.recordStats}>
              <div>
                <dt>勝</dt>
                <dd className={`num ${styles.win}`}>{res.data.progress.wins}</dd>
              </div>
              <div>
                <dt>敗</dt>
                <dd className="num">{res.data.progress.losses}</dd>
              </div>
              <div>
                <dt>名次</dt>
                <dd className="num">{res.data.progress.rank ?? '—'}</dd>
              </div>
              <div>
                <dt>勝率</dt>
                <dd className="num">{rate(res.data.progress.wins, res.data.progress.losses)}</dd>
              </div>
            </dl>
            {res.data.attempts.length === 0 ? (
              <p className={styles.lose}>還沒有挑戰紀錄。到櫃台挑戰{roleName(challenge)}，工作人員會幫你登記。</p>
            ) : (
              <ol className={styles.rows}>
                {res.data.attempts.map((r) => (
                  <li key={r.id} className={styles.row}>
                    <span className={styles.result}>
                      {r.won ? <span className={styles.win}>勝</span> : <span className={styles.lose}>敗</span>}
                      {r.nth !== null && <span className="num">・第 {r.nth} 勝</span>}
                    </span>
                    <span className={`${styles.when} num`}>{formatDateTime(r.createdAt)}</span>
                    {r.rewards.length > 0 && (
                      <span className={styles.gift}>
                        {r.rewards.map((g) => (
                          <span key={g.milestoneId}>★ 獲得{/^\d/.test(g.label) ? ' ' : ''}{g.label}</span>
                        ))}
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </div>
          <p className={styles.note} style={{ marginLeft: 0 }}>
            獎勵發出時會收到通知；裝飾到「稱號」頁套用，實體獎勵到「我的兌換券」出示領取碼。
          </p>
        </>
      )}
    </div>
  );
}

/** 選手簡介頁的「館主挑戰」區塊；沒有挑戰過時整塊不出現 */
export function PlayerChallengesSection({ userId, className }: { userId: number; className?: string }) {
  const res = useResource<PlayerChallenge[]>(`/dojo/players/${userId}/challenges`);
  if (!res.data?.length) return null;
  return (
    <section className={className}>
      <PassSectionHead en="Boss" zh="館主挑戰" />
      <div className={styles.bossRows}>
        {res.data.map((b) => (
          <Link key={b.challengeId} to={`/challenges/${b.challengeId}`} className={styles.bossRow} data-tone={tone(b)}>
            <ChallengePortrait c={b} />
            <span>
              <span className={styles.bossName}>{roleName(b)}</span>
              {b.goal > 0 && (
                <span className={styles.mini}>
                  <i style={{ width: `${Math.min(100, (b.wins / b.goal) * 100)}%` }} />
                </span>
              )}
            </span>
            <span className={`${styles.bossWins} num`}>
              <b>{b.wins}</b>
              {b.wins > 0 && b.rank !== null ? `勝・第 ${b.rank} 名` : '尚未打倒'}
            </span>
          </Link>
        ))}
      </div>
    </section>
  );
}
