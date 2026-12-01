import type { Member, TeamProfile } from '@funplanet/shared';
import { Link, useNavigate, useParams } from 'react-router';
import { Avatar } from '../components/Avatar';
import { ErrorNote, Loading } from '../components/marks';
import { PassHero, PassSectionHead, passTheme } from '../components/PlayerPass';
import { teamRankFrame } from '../components/teamFrames';
import { del, put } from '../lib/api';
import { useApp } from '../lib/app';
import { useAction, useResource } from '../lib/hooks';
import { previousPathname } from '../lib/scrollMemory';
import { NotFoundPage } from './NotFound';
import styles from './Team.module.css';

const CONTRIBUTION = ['', '貢獻第一', '貢獻第二', '貢獻第三'];

function recruitStatus(t: TeamProfile): { label: string; open: boolean } {
  if (!t.recruit.recruiting) return { label: '暫停招募', open: false };
  if (t.full) return { label: '已額滿', open: false };
  return { label: '招募中', open: true };
}

/** 依登入狀態顯示申請按鈕或目前狀態 */
function JoinAction({ team, open }: { team: TeamProfile; open: boolean }) {
  const { member, setMember } = useApp();
  const apply = useAction(() => put<Member>('/members/me/team-request', { teamId: team.id }));
  const cancel = useAction(() => del<Member>('/members/me/team-request'));

  if (!member) {
    return open ? (
      <Link to="/account" className="btn">
        登入後申請加入
      </Link>
    ) : null;
  }
  if (member.team?.id === team.id) {
    return (
      <div className={styles.joinRow}>
        <p className={styles.joinNote}>你是這支戰隊的成員。</p>
        <Link to="/account?tab=team" className={`btn btn-outline btn-small ${styles.joinEnd}`}>
          前往戰隊
        </Link>
      </div>
    );
  }
  if (member.team) return <p className={styles.joinNote}>你目前在「{member.team.name}」，要先退出才能申請其他戰隊。</p>;
  if (member.teamRequest?.teamId === team.id) {
    return (
      <div className={styles.joinRow}>
        <p className={styles.joinNote} role="status">
          已送出申請，等隊長或副隊長審核。
        </p>
        <button
          type="button"
          className={`btn btn-outline btn-small ${styles.joinEnd}`}
          disabled={cancel.pending}
          onClick={async () => {
            const m = await cancel.run();
            if (m) setMember(m);
          }}
        >
          {cancel.pending ? '取消中…' : '取消申請'}
        </button>
        {cancel.error && <ErrorNote message={cancel.error} />}
      </div>
    );
  }
  if (!open) return null;
  return (
    <div className={styles.joinRow}>
      <button
        type="button"
        className="btn"
        disabled={apply.pending}
        onClick={async () => {
          const m = await apply.run();
          if (m) setMember(m);
        }}
      >
        {apply.pending ? '送出中…' : '申請加入'}
      </button>
      {member.teamRequest && <p className={styles.joinNote}>會取代你對「{member.teamRequest.teamName}」的申請。</p>}
      {apply.error && <ErrorNote message={apply.error} />}
    </div>
  );
}

/** 公開戰隊頁：介紹、招募、本季名次與隊員貢獻 */
export function TeamPage() {
  const navigate = useNavigate();
  const { id } = useParams();
  const res = useResource<TeamProfile>(id ? `/dojo/teams/${id}` : null);
  if (res.status === 404) return <NotFoundPage />;
  if (!res.data) {
    return <div className="page">{res.error ? <ErrorNote message={res.error} onRetry={res.reload} /> : <Loading label="正在載入戰隊" />}</div>;
  }
  const t = res.data;
  const status = recruitStatus(t);
  const captain = t.members.find((m) => m.captain);

  return (
    <div className={`page ${passTheme}`} data-m1="">
      <PassHero
        eyebrow="FUNPLANET · 戰隊"
        word="Team"
        punch="Crew."
        title={t.name}
        aside={
          <Link
            to="/teams"
            className={styles.back}
            onClick={(e) => {
              // 從戰隊排名點進來的就直接回上一頁，賽季與捲動位置都會留著
              if (previousPathname() !== '/teams') return;
              e.preventDefault();
              navigate(-1);
            }}
          >
            回到戰隊排名
          </Link>
        }
      />

      <section className={styles.crest} aria-label="戰隊資料">
        {/* 前三名的隊徽框比頭像大一圈，留出空間才不會超出畫面 */}
        <span className={styles.crestMark}>
          <Avatar src={t.logoUrl} name={t.name} size={96} frame={teamRankFrame(t.rank)} />
        </span>
        <div className={styles.crestCopy}>
          <p className={styles.meta}>
            {captain && <span>隊長 {captain.name}</span>}
            <span className="num">
              {t.memberCount}
              {t.recruit.memberLimit !== null && ` / ${t.recruit.memberLimit}`} 人
            </span>
          </p>
          {t.season && (
            <p className={styles.stat}>
              <span className={styles.statLabel}>{t.season.name}</span>
              {t.rank !== null ? (
                <>
                  <span className="num">第 {t.rank} 名</span>
                  <span className="num">{t.points} 分</span>
                </>
              ) : (
                <span>還沒有積分</span>
              )}
            </p>
          )}
        </div>
      </section>

      {t.description && <p className={styles.intro}>{t.description}</p>}

      <section className={styles.recruit} aria-labelledby="recruit-title">
        <div className={styles.recruitHead}>
          <h2 id="recruit-title" className={styles.recruitTitle}>
            隊員招募
          </h2>
          <span className={`${styles.status} ${status.open ? styles.statusOpen : ''}`}>{status.label}</span>
        </div>
        {t.recruit.message && <p className={styles.recruitMessage}>{t.recruit.message}</p>}
        <JoinAction team={t} open={status.open} />
      </section>

      <section aria-labelledby="contribution-title">
        <div id="contribution-title">
          <PassSectionHead en="Crew" zh="隊員與本季貢獻" />
        </div>
        <ol className={styles.members}>
          {t.members.map((m) => (
            <li key={m.userId} className={styles.member}>
              <Link to={`/players/${m.userId}`} className={styles.memberLink}>
                <Avatar src={m.avatarUrl} name={m.name} size={40} />
                <span className={styles.memberName}>
                  {m.name}
                  {(m.captain || m.viceCaptain) && <span className={`${styles.tag} ${m.captain ? styles.tagCaptain : ''}`}>{m.captain ? '隊長' : '副隊長'}</span>}
                  {m.contributionRank && (
                    <span className={styles.tag} data-rank={m.contributionRank}>
                      {CONTRIBUTION[m.contributionRank]}
                    </span>
                  )}
                </span>
                <span className={`${styles.points} num`}>{m.points} 分</span>
              </Link>
            </li>
          ))}
        </ol>
        <p className={styles.note}>分數是本季替戰隊拿到的積分，只列出目前的隊員。</p>
      </section>
    </div>
  );
}
