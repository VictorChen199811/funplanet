/* 館主挑戰畫面草圖（只在開發環境掛路由，假資料）。正式實作時改接 API */
import { Link, useParams } from 'react-router';
import { Avatar } from '../components/Avatar';
import { PassHero, PassSectionHead, passTheme } from '../components/PlayerPass';
import { teamRankFrame } from '../components/teamFrames';
import { Rung } from '../pages/Rankings';
import rankStyles from '../pages/Rankings.module.css';
import styles from './ChallengesMock.module.css';

const TITLE_IMG = '/title-effects/champion-10/frame.gif';
const FRAME_IMG = '/team-frames/gold/frame.gif';

type MileState = 'done' | 'next' | 'locked';
interface Reward {
  kind: 'points' | 'frame' | 'title' | 'item';
  label: string;
}
interface Mile {
  wins: number;
  rewards: Reward[];
  state: MileState;
  holders: number;
}
interface Boss {
  id: number;
  no: string;
  glyph: string;
  role: string;
  name: string;
  tone: 'gym' | 'boss';
  period: string;
  wins: number;
  losses: number;
  miles: Mile[];
  note?: string;
}

const BOSSES: Boss[] = [
  {
    id: 1,
    no: 'Boss 01',
    glyph: '館',
    role: '館主',
    name: '阿傑',
    tone: 'gym',
    period: '常駐挑戰',
    wins: 7,
    losses: 5,
    miles: [
      { wins: 1, rewards: [{ kind: 'points', label: '20' }], state: 'done', holders: 98 },
      { wins: 3, rewards: [{ kind: 'title', label: '稱號「道館新星」' }], state: 'done', holders: 52 },
      { wins: 10, rewards: [{ kind: 'frame', label: '頭像框「館主認證」' }, { kind: 'points', label: '100' }], state: 'next', holders: 11 },
      { wins: 20, rewards: [{ kind: 'item', label: '限定金屬陀螺' }, { kind: 'points', label: '300' }], state: 'locked', holders: 1 },
    ],
  },
  {
    id: 2,
    no: 'Boss 02',
    glyph: '龍',
    role: '魔王',
    name: '黑曜龍',
    tone: 'boss',
    period: '期間限定・到 2027/1/31',
    wins: 0,
    losses: 2,
    miles: [
      { wins: 1, rewards: [{ kind: 'title', label: '稱號「屠龍者」' }, { kind: 'points', label: '50' }], state: 'next', holders: 4 },
      { wins: 5, rewards: [{ kind: 'item', label: '黑曜龍限定貼紙組' }], state: 'locked', holders: 0 },
    ],
    note: '目前全館只有 4 人打倒黑曜龍。',
  },
];

function RewardItem({ r }: { r: Reward }) {
  if (r.kind === 'points')
    return (
      <span className={styles.reward}>
        <span className={`${styles.pts} num`}>+{r.label}</span> 點
      </span>
    );
  if (r.kind === 'item') return <span className={styles.reward}>🎁 {r.label}</span>;
  return (
    <span className={styles.reward}>
      <img className={styles.rewardThumb} src={r.kind === 'frame' ? FRAME_IMG : TITLE_IMG} alt="" />
      {r.label}
    </span>
  );
}

const rate = (b: Boss) => (b.wins + b.losses > 0 ? `${Math.round((b.wins * 100) / (b.wins + b.losses))}%` : '—');

function Track({ boss }: { boss: Boss }) {
  const max = boss.miles[boss.miles.length - 1]!.wins;
  const pct = (n: number) => `${(Math.min(n, max) / max) * 100}%`;
  return (
    <div className={styles.track} role="img" aria-label={`勝場進度 ${boss.wins}／${max}`}>
      <div className={styles.fill} style={{ width: pct(boss.wins) }} />
      {boss.miles.map((m) => (
        <span key={m.wins}>
          <span className={styles.mark} data-state={m.state} style={{ left: pct(m.wins) }} />
          <span className={`${styles.markLabel} num`} data-state={m.state} style={{ left: pct(m.wins) }}>
            {m.wins}
          </span>
        </span>
      ))}
    </div>
  );
}

function Portrait({ boss, large }: { boss: Boss; large?: boolean }) {
  return (
    <div className={styles.portrait} data-large={large ? '' : undefined}>
      {boss.glyph}
    </div>
  );
}

function BossCard({ boss }: { boss: Boss }) {
  const next = boss.miles.find((m) => m.state === 'next');
  const cleared = boss.miles.filter((m) => m.state === 'done').length;
  return (
    <article className={styles.card} data-tone={boss.tone} aria-label={`${boss.role}・${boss.name}`}>
      <div className={styles.face}>
        <div className={`${styles.wide} ${styles.bar}`}>
          <b>{boss.no}</b>
          <span>
            Stage {cleared}/{boss.miles.length}
          </span>
        </div>
        <div className={styles.top}>
          <Portrait boss={boss} />
          <div className={styles.ident}>
            <p className={styles.role}>{boss.role}</p>
            <h2 className={styles.name}>{boss.name}</h2>
            <p className={styles.period}>{boss.period}</p>
          </div>
        </div>
        <dl className={styles.stats}>
          <div className={styles.stat}>
            <dt className={`${styles.wide} ${styles.lbl}`}>Win</dt>
            <dd className={`${styles.res} ${styles.resGold} num`}>{boss.wins}</dd>
          </div>
          <div className={styles.stat}>
            <dt className={`${styles.wide} ${styles.lbl}`}>Lose</dt>
            <dd className={`${styles.res} num`}>{boss.losses}</dd>
          </div>
          <div className={styles.stat}>
            <dt className={`${styles.wide} ${styles.lbl}`}>Tries</dt>
            <dd className={`${styles.res} num`}>{boss.wins + boss.losses}</dd>
          </div>
          <div className={styles.stat}>
            <dt className={`${styles.wide} ${styles.lbl}`}>Rate</dt>
            <dd className={`${styles.res} num`}>{rate(boss)}</dd>
          </div>
        </dl>
        <Track boss={boss} />
        {next && (
          <p className={styles.next}>
            <span className={`${styles.wide} ${styles.nextLbl}`}>Next Reward</span>
            {boss.wins === 0 ? '首勝' : <>再勝 <strong className="num">{next.wins - boss.wins}</strong> 場</>}可得：
            {next.rewards.map((r) => (r.kind === 'points' ? `${r.label} 點` : r.label)).join('＋')}
          </p>
        )}
        <ol className={styles.miles}>
          {boss.miles.map((m) => (
            <li key={m.wins} className={styles.mile} data-state={m.state}>
              <span className={`${styles.wide} ${styles.mileAt} num`}>
                {m.wins}
                <small>Win{m.wins > 1 ? 's' : ''}</small>
              </span>
              <span className={styles.rewards}>
                {m.rewards.map((r) => (
                  <RewardItem key={r.label} r={r} />
                ))}
              </span>
              <span className={styles.state} data-state={m.state}>
                {m.state === 'done' ? '已領取' : `差 ${m.wins - boss.wins} 勝`}
              </span>
            </li>
          ))}
        </ol>
        {boss.note && <p className={styles.note}>{boss.note}</p>}
        <div className={styles.cardActions}>
          <Link to={`/mock/challenges/${boss.id}`} className="btn btn-outline">
            看挑戰榜
          </Link>
          <Link to={`/mock/challenges/${boss.id}/me`} className="btn btn-outline">
            我的紀錄
          </Link>
        </div>
      </div>
    </article>
  );
}

/** 1. 挑戰列表 /challenges */
export function ChallengeListMock() {
  return (
    <div className={`page ${passTheme}`} data-m1="">
      <PassHero eyebrow="FUNPLANET · 館主挑戰" word="Challenge" punch="Boss." title="挑戰館主" />
      <p className={styles.lead}>到櫃台向館主或魔王挑戰，工作人員會幫你登記勝負。累積勝場解鎖獎勵，每個獎勵只能領一次。</p>
      <div className={styles.list}>
        {BOSSES.map((b) => (
          <BossCard key={b.id} boss={b} />
        ))}
      </div>
    </div>
  );
}

const LADDER = [
  { id: 11, rank: 1, name: '小霸王', team: '雷霆戰隊', wins: 23, tries: 31, stage: 20, frame: 1 },
  { id: 12, rank: 2, name: '陳同學', team: '極光隊', wins: 14, tries: 20, stage: 10 },
  { id: 13, rank: 3, name: 'Riku', team: null, wins: 10, tries: 26, stage: 10 },
  { id: 1, rank: 4, name: '阿光', team: '極光隊', wins: 7, tries: 12, stage: 3 },
  { id: 14, rank: 4, name: '妹妹', team: null, wins: 7, tries: 9, stage: 3 },
  { id: 15, rank: 6, name: 'Kevin', team: '軌道貓', wins: 5, tries: 5, stage: 3 },
];

function BossHero({ boss, tab }: { boss: Boss; tab: 'ranks' | 'me' }) {
  return (
    <>
      <PassHero
        eyebrow={`FUNPLANET · ${boss.role}挑戰`}
        word={boss.no}
        punch={tab === 'ranks' ? 'Ranks.' : 'Log.'}
        title={`${boss.role}・${boss.name}`}
        aside={
          <Link to="/mock/challenges" className="muted">
            回到挑戰
          </Link>
        }
      />
      <nav className="tabs" aria-label="挑戰頁">
        <Link to={`/mock/challenges/${boss.id}`} className="tab" aria-current={tab === 'ranks' ? 'page' : undefined}>
          挑戰榜
        </Link>
        <Link to={`/mock/challenges/${boss.id}/me`} className="tab" aria-current={tab === 'me' ? 'page' : undefined}>
          我的紀錄
        </Link>
      </nav>
    </>
  );
}

function LadderRung({ p, yours }: { p: (typeof LADDER)[number]; yours: boolean }) {
  return (
    <Rung
      rank={p.rank}
      avatar={<Avatar src={null} name={p.name} size={44} frame={teamRankFrame(p.frame)} />}
      name={
        <>
          {p.name}
          {yours && <span className={rankStyles.youMark}>你</span>}
        </>
      }
      sub={
        <span className={styles.subLine}>
          {p.team && <span className={rankStyles.team}>{p.team}</span>}
          <span className="num">挑戰 {p.tries} 次</span>
        </span>
      }
      medals={<span className="num">已達 {p.stage} 勝</span>}
      points={p.wins}
      unit="勝"
      href={`/mock/player-challenges`}
      uniform
    />
  );
}

/** 2. 挑戰榜 /challenges/:id */
export function ChallengeRanksMock() {
  const { id } = useParams();
  const boss = BOSSES.find((b) => String(b.id) === id) ?? BOSSES[0]!;
  const mine = LADDER.find((p) => p.id === 1)!;
  return (
    <div className={`page ${passTheme}`} data-m1="">
      <BossHero boss={boss} tab="ranks" />
      <p className={styles.lead}>累計 143 人挑戰，被打倒 61 次。依勝場排名，同勝場時挑戰次數少的排前面。</p>
      <section className={styles.mine} aria-label="你的名次">
        <h2 className={styles.mineTitle}>你的名次</h2>
        <ol className={rankStyles.ladder}>
          <LadderRung p={mine} yours />
        </ol>
      </section>
      <ol className={rankStyles.ladder} style={{ marginTop: 'var(--space-7)' }}>
        {LADDER.map((p) => (
          <LadderRung key={p.id} p={p} yours={p.id === 1} />
        ))}
      </ol>
    </div>
  );
}

const LOG = [
  { when: '2026.12.01 19:42', win: true, nth: 7, gift: null },
  { when: '2026.12.01 19:30', win: false, nth: 0, gift: null },
  { when: '2026.11.24 20:05', win: true, nth: 6, gift: null },
  { when: '2026.11.24 19:50', win: false, nth: 0, gift: null },
  { when: '2026.11.17 18:51', win: true, nth: 3, gift: '獲得稱號「道館新星」' },
  { when: '2026.11.10 19:12', win: true, nth: 1, gift: '獲得 20 點' },
];

/** 3. 我的紀錄 /challenges/:id/me */
export function ChallengeLogMock() {
  const { id } = useParams();
  const boss = BOSSES.find((b) => String(b.id) === id) ?? BOSSES[0]!;
  return (
    <div className={`page ${passTheme}`} data-m1="">
      <BossHero boss={boss} tab="me" />
      <PassSectionHead en="Records" zh="挑戰紀錄" />
      <div className={styles.recordCard}>
        <dl className={styles.recordStats}>
          <div>
            <dt>勝</dt>
            <dd className="num" style={{ color: 'var(--stellar)' }}>7</dd>
          </div>
          <div>
            <dt>敗</dt>
            <dd className="num">5</dd>
          </div>
          <div>
            <dt>名次</dt>
            <dd className="num">4</dd>
          </div>
          <div>
            <dt>勝率</dt>
            <dd className="num">58%</dd>
          </div>
        </dl>
        <ol className={styles.rows}>
          {LOG.map((r) => (
            <li key={r.when} className={styles.row}>
              <span className={styles.result}>
                {r.win ? <span className={styles.win}>勝</span> : <span className={styles.lose}>敗</span>}
                {r.win && <span className="num">・第 {r.nth} 勝</span>}
              </span>
              <span className={`${styles.when} num`}>{r.when}</span>
              {r.gift && <span className={styles.gift}>★ {r.gift}</span>}
            </li>
          ))}
        </ol>
      </div>
      <p className={styles.note} style={{ marginLeft: 0 }}>
        獎勵發出時會收到通知；裝飾到「稱號」頁套用，實體獎勵到「我的兌換券」出示領取碼。
      </p>
    </div>
  );
}

/** 4. 選手簡介頁新增的區塊，以及任務頁的入口卡 */
export function PlayerChallengesMock() {
  return (
    <div className={`page ${passTheme}`} data-m1="">
      <p className={styles.annot}>選手簡介頁（/players/:id）在「About 自我介紹」和「Records 戰績」之間加這一段，所有人都看得到：</p>
      <section>
        <PassSectionHead en="Boss" zh="館主挑戰" />
        <div className={styles.bossRows}>
          {BOSSES.map((b) => {
            const max = b.miles[b.miles.length - 1]!.wins;
            return (
              <Link key={b.id} to={`/mock/challenges/${b.id}`} className={styles.bossRow} data-tone={b.tone}>
                <Portrait boss={b} />
                <span>
                  <span className={styles.bossName}>
                    {b.role}・{b.name}
                  </span>
                  <span className={styles.mini}>
                    <i style={{ width: `${(b.wins / max) * 100}%` }} />
                  </span>
                </span>
                <span className={`${styles.bossWins} num`}>
                  <b>{b.wins}</b>
                  {b.wins > 0 ? '勝・第 4 名' : '尚未打倒'}
                </span>
              </Link>
            );
          })}
        </div>
      </section>

      <p className={styles.annot}>「任務」頁最上方加入口卡（底部導覽列不新增項目）：</p>
      <Link to="/mock/challenges" className={styles.entry}>
        <span>
          <span className={`${styles.wide} ${styles.entryEn}`}>Boss Challenge</span>
          <span className={styles.entryText} style={{ display: 'block' }}>
            館主・阿傑 7 勝，再 3 勝得頭像框「館主認證」
          </span>
        </span>
        <span className="btn btn-small">去挑戰</span>
      </Link>
    </div>
  );
}
