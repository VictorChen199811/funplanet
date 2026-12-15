import { DecorationStudio } from '../components/DecorationStudio';
import { ENTRY_STATUS_LABELS, type Member, type MemberEntry, type PlayerProfile } from '@funplanet/shared';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Avatar } from '../components/Avatar';
import { wornTeamFrame } from '../components/teamFrames';
import { Nickname } from '../components/Nickname';
import { HomeScreenGuide } from '../components/HomeScreenGuide';
import { AddChildForm, FamilyPanel, ProfileSwitcher } from '../components/Household';
import { ErrorNote, Loading, StatusMark } from '../components/marks';
import { TitleBadge } from '../components/TitleBadge';
import { api, del, patch, post } from '../lib/api';
import { useApp } from '../lib/app';
import { awaitingCheckIn, CHECK_IN_POLL_MS, isPendingCheckIn } from '../lib/checkInPoll';
import { formatDay, formatTime } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import { homeScreenDismissed, isStandalone, rememberHomeScreenDismissed, useMediaQuery } from '../lib/homeScreenInstall';
import { PassCard, PassHero as Hero, PassQr, PassSectionHead as SectionHead, passLead, passTheme, passWide, seasonStanding } from '../components/PlayerPass';
import styles from './Account.module.css';
import { TeamField, TeamSheet } from './TeamPanel';
import { rememberSignupGranted } from '../components/SignupPrompt';

function safeNext(value: string | null): string | null {
  return value && value.startsWith('/') && !value.startsWith('//') ? value : null;
}

function bestFinish(entries: MemberEntry[] | null | undefined): MemberEntry | null {
  let best: MemberEntry | null = null;
  for (const e of entries ?? []) {
    if (e.status === 'cancelled' || !e.finalRank) continue;
    if (!best || e.finalRank < best.finalRank! || (e.finalRank === best.finalRank && e.startsAt > best.startsAt)) best = e;
  }
  return best;
}

function PlayerPass({ member, entries }: { member: Member; entries: MemberEntry[] | null | undefined }) {
  const best = bestFinish(entries);
  // 本賽季名次沿用選手簡介的資料，和排行榜同一套算法
  const profile = useResource<PlayerProfile>(`/dojo/players/${member.id}`);
  const standing = profile.data ? seasonStanding(profile.data.seasonRecords ?? [], profile.data.currentSeasonId ?? null) : null;
  return (
    <PassCard
      titleId="pass-title"
      no={`No. ${member.memberNo}`}
      badge={member.isCaptain ? '隊長' : '選手'}
      badgeOn={member.isCaptain}
      media={<PassQr src="/api/members/me/qr" alt={`${member.displayName} 的報到碼`} />}
      name={<Nickname name={member.displayName} title={member.title} />}
      team={member.team?.name ?? null}
      bio={member.bio}
      best={best ? { rank: best.finalRank!, eventName: best.eventName, date: best.startsAt } : null}
      seasonRank={standing}
    />
  );
}

function SignIn() {
  const { config, setMember } = useApp();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const login = useAction((n: string) => post<Member>('/members/dev-login', { name: n }));
  const next = safeNext(params.get('next'));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const m = await login.run(name.trim());
    if (m) {
      setMember(m);
      if (next && m.profileComplete) navigate(next);
    }
  };

  return (
    <div className={`page ${passTheme} ${styles.m1}`} data-m1="">
      <Hero eyebrow="FUNPLANET · 選手中心" word="Get Your" punch="Pass." label="我的" />
      <p className={passLead}>登入後可以報名賽事、取得報到碼、查看自己的戰績，候補轉正取時也會通知你。</p>
      {params.get('login') === 'failed' && <p className="notice notice-error">Google 登入沒有完成，請再試一次。</p>}
      <div className={styles.signIn}>
        {config.googleEnabled && (
          <a className="btn" href="/api/members/google">
            使用 Google 登入
          </a>
        )}
        {!config.googleEnabled && !config.devLoginEnabled && <p className="muted">登入功能尚未開放。</p>}
        {config.devLoginEnabled && (
          <form className={styles.devLogin} onSubmit={submit}>
            <label className="field">
              <span className="field-label">測試登入</span>
              <span className="field-hint">開發環境專用，輸入任意名稱即建立或登入同名帳號。</span>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required />
            </label>
            <button type="submit" className="btn btn-outline" disabled={login.pending || !name.trim()}>
              登入
            </button>
            {login.error && <ErrorNote message={login.error} />}
          </form>
        )}
      </div>
    </div>
  );
}

function ProfileForm({ member, onSaved, submitLabel = '儲存選手資料' }: { member: Member; onSaved: (m: Member) => void; submitLabel?: string }) {
  const [form, setForm] = useState({ displayName: member.displayName, bio: member.bio, instagram: member.instagram, lineCommunity: member.lineCommunity });
  const save = useAction(() => patch<Member>('/members/me', form));
  const [saved, setSaved] = useState(false);

  return (
    <form
      className={`form-grid ${styles.profileForm}`}
      onSubmit={async (e) => {
        e.preventDefault();
        setSaved(false);
        const m = await save.run();
        if (m) {
          onSaved(m);
          setSaved(true);
        }
      }}
    >
      <label className="field">
        <span className="field-label">選手名稱</span>
        <span className="field-hint">會顯示在名單、賽程與排名上，最多 24 字。</span>
        <input className="input" value={form.displayName} maxLength={24} required onChange={(e) => setForm({ ...form, displayName: e.target.value })} />
      </label>
      <label className="field">
        <span className="field-label">Instagram 帳號</span>
        <span className="field-hint">會連結在排名上你的名字下方。</span>
        <input
          className="input"
          value={form.instagram}
          maxLength={30}
          placeholder="不含 @"
          onChange={(e) => setForm({ ...form, instagram: e.target.value.replace(/^@/, '') })}
        />
      </label>
      <label className="field">
        <span className="field-label">LINE 社群名稱</span>
        <span className="field-hint">會顯示在選手簡介，最多 40 字。</span>
        <input className="input" value={form.lineCommunity} maxLength={40} onChange={(e) => setForm({ ...form, lineCommunity: e.target.value })} />
      </label>
      <label className={`field ${styles.bioField}`}>
        <span className={styles.bioHead}>
          <span className="field-label">自我介紹</span>
          <span className={`num ${styles.count}`} aria-live="polite">
            {form.bio.length} / 120
          </span>
        </span>
        <span className="field-hint">會顯示在排名與你的選手登入證上。說說你的主力陀螺、打法或參賽目標。</span>
        <textarea
          className={`textarea ${styles.bio}`}
          rows={4}
          value={form.bio}
          maxLength={120}
          placeholder="例如：主力是攻擊型，目標今年打進前八。"
          onChange={(e) => setForm({ ...form, bio: e.target.value })}
        />
      </label>
      <div className="cluster">
        <button type="submit" className="btn" disabled={save.pending}>
          {submitLabel}
        </button>
        {saved && <span role="status">已儲存</span>}
      </div>
      {save.error && <ErrorNote message={save.error} />}
    </form>
  );
}

function AvatarField({ member, onSaved }: { member: Member; onSaved: (m: Member) => void }) {
  const upload = useAction((file: File) => {
    const body = new FormData();
    body.append('avatar', file);
    return api<Member>('/members/me/avatar', { method: 'POST', body });
  });
  const reset = useAction(() => del<Member>('/members/me/avatar'));
  const error = upload.error ?? reset.error;

  return (
    <div className="field">
      <span className="field-label">頭像</span>
      <span className="field-hint">預設使用 Google 頭像。可以上傳 PNG、JPG 或 WebP，2MB 以內，建議正方形。</span>
      <div className={`cluster ${styles.avatarRow}`}>
        <Avatar src={member.avatarUrl} name={member.displayName} size={56} titleFrameId={member.titleFrameId} customFrameId={member.equippedFrameId} frame={wornTeamFrame(member.teamFrame, member.teamFrameRank)} />
        <label className="btn btn-outline btn-small">
          {upload.pending ? '上傳中' : '上傳頭像'}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="visually-hidden"
            disabled={upload.pending}
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              const m = await upload.run(file);
              if (m) onSaved(m);
            }}
          />
        </label>
        {member.customAvatar && (
          <button
            type="button"
            className="btn-link"
            disabled={reset.pending}
            onClick={async () => {
              const m = await reset.run();
              if (m) onSaved(m);
            }}
          >
            改回 Google 頭像
          </button>
        )}
      </div>
      {error && <ErrorNote message={error} />}
    </div>
  );
}

function EntryList({ entries, empty }: { entries: MemberEntry[]; empty: ReactNode }) {
  const active = entries.filter((e) => e.status !== 'cancelled');
  if (active.length === 0) return <p className="muted">{empty}</p>;
  return (
    <ul className={styles.entries}>
      {active.map((e) => (
        <li key={e.id}>
          <Link to={`/events/${e.eventId}`} className={styles.entry}>
            <span className={styles.entryName}>
              {e.eventName}
              {e.life > 1 && <span className="muted">　第 {e.life} 次報名</span>}
            </span>
            <span className={styles.entryMeta}>
              {formatDay(e.startsAt)} {formatTime(e.startsAt)}
            </span>
            <span className={styles.entryState}>
              <StatusMark state={e.eventState} />
              <span>
                {e.finalRank
                  ? `第 ${e.finalRank} 名`
                  : e.status === 'waitlisted'
                    ? `候補第 ${e.waitlistPosition} 位`
                    : e.checkedIn
                      ? '已報到'
                      : ENTRY_STATUS_LABELS[e.status]}
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

const TABS = [
  { id: 'checkin', label: '報到' },
  { id: 'events', label: '賽事' },
  { id: 'team', label: '戰隊' },
  { id: 'profile', label: '資料' },
  { id: 'style', label: '裝飾' },
  { id: 'family', label: '家人' },
] as const;

type AccountTab = (typeof TABS)[number]['id'];

function accountTab(value: string | null): AccountTab {
  return TABS.some((tab) => tab.id === value) ? (value as AccountTab) : 'checkin';
}

export function AccountPage() {
  const { member, memberLoading, setMember } = useApp();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const tab = accountTab(params.get('tab'));
  // 等著報到的選手：櫃台掃碼後不用重新整理就看到「已報到」
  const entries = useResource<MemberEntry[]>(member?.profileComplete ? '/members/me/entries' : null, {
    pollMs: (list) => (list?.some((x) => awaitingCheckIn(x.eventState, x.startsAt) && isPendingCheckIn(x)) ? CHECK_IN_POLL_MS : undefined),
  });
  const logout = useAction(() => post('/members/logout'));
  const next = safeNext(params.get('next'));
  const tabsRef = useRef<(HTMLButtonElement | null)[]>([]);
  const narrow = useMediaQuery('(max-width: 899px)');
  const standalone = useMediaQuery('(display-mode: standalone)') || isStandalone();
  const offerHomeScreen = Boolean(member?.profileComplete) && narrow && !standalone;
  const [guideOpen, setGuideOpen] = useState(false);

  useEffect(() => {
    if (!offerHomeScreen || !member || member.viewAs || next || tab !== 'checkin') return;
    if (homeScreenDismissed(member.memberNo)) return;
    setGuideOpen(true);
  }, [offerHomeScreen, member, next, tab]);

  useEffect(() => {
    if (!narrow || standalone) setGuideOpen(false);
  }, [narrow, standalone]);

  if (memberLoading && !member) return <div className="page"><Loading /></div>;
  if (!member) return <SignIn />;

  // 工作人員代為操作時不能登出選手；variant 決定是標題列的小連結還是資料頁底部的按鈕
  const signOutButton = (className: string) =>
    member.viewAs ? null : (
      <button
        type="button"
        className={className}
        disabled={logout.pending}
        onClick={async () => {
          await logout.run();
          setMember(null);
        }}
      >
        {logout.pending ? '登出中…' : '登出'}
      </button>
    );
  const signOut = signOutButton(`btn-link ${styles.signOut}`);

  if (!member.profileComplete) {
    return (
      <div className={`page ${passTheme} ${styles.m1}`} data-m1="">
        <Hero eyebrow="STEP 01 · 選手資料" word="Ready to" punch="Spin?" title="填寫選手資料" aside={signOut} />
        <p className={passLead}>報名前需要一個選手名稱，之後可以隨時修改。</p>
        {member.signupReward > 0 && (
          <p className={styles.signupReward}>
            填完選手資料就送 <strong className="num">{member.signupReward.toLocaleString('zh-TW')}</strong> 點，可以到點數商城兌換商品。只有選手名稱必填，其他之後再補也可以。
          </p>
        )}
        <ProfileSwitcher />
        <ProfileForm
          member={member}
          submitLabel={member.signupReward > 0 ? `儲存並領取 ${member.signupReward.toLocaleString('zh-TW')} 點` : undefined}
          onSaved={(m) => {
            const gained = m.pointBalance - member.pointBalance;
            if (gained > 0) rememberSignupGranted(gained);
            setMember(m);
            if (next) navigate(next);
          }}
        />
        <section className={styles.parentOnly} aria-labelledby="parent-only-title">
          <h2 id="parent-only-title" className={styles.subhead}>
            只幫小孩報名？
          </h2>
          <p className="muted">家長自己不用填選手資料。幫小孩建立帳號後，就能切換成小孩報名。</p>
          <AddChildForm compact />
        </section>
      </div>
    );
  }

  const upcoming = (entries.data ?? []).filter(
    (e) => e.status !== 'cancelled' && (e.eventState === 'registration' || e.eventState === 'check_in' || e.eventState === 'running'),
  );
  const past = (entries.data ?? []).filter((e) => !upcoming.includes(e));

  const selectTab = (id: AccountTab, focus = false) => {
    const nextParams = new URLSearchParams(params);
    if (id === 'checkin') nextParams.delete('tab');
    else nextParams.set('tab', id);
    setParams(nextParams, { replace: true });
    if (focus) {
      const index = TABS.findIndex((item) => item.id === id);
      tabsRef.current[index]?.focus();
    }
  };

  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = TABS.findIndex((item) => item.id === tab);
    const move = (nextIndex: number) => {
      event.preventDefault();
      selectTab(TABS[nextIndex]!.id, true);
    };
    if (event.key === 'ArrowRight') move((index + 1) % TABS.length);
    if (event.key === 'ArrowLeft') move((index - 1 + TABS.length) % TABS.length);
    if (event.key === 'Home') move(0);
    if (event.key === 'End') move(TABS.length - 1);
  };

  return (
    <div className={`page ${passTheme} ${styles.m1}`} data-m1="">
      {/* 登出很少用，又放在每個頁籤最上面容易誤按，改到「資料」頁籤底部 */}
      <Hero eyebrow="FUNPLANET · 選手中心" word="My Player" punch="Pass." label="我的" />
      <ProfileSwitcher />
      <div className={`tabs ${styles.tabs}`} role="tablist" aria-label="個人功能" onKeyDown={onTabKeyDown}>
        {TABS.map((item, index) => {
          const selected = item.id === tab;
          return (
            <button
              key={item.id}
              ref={(node) => {
                tabsRef.current[index] = node;
              }}
              id={`account-tab-${item.id}`}
              className="tab"
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`account-panel-${item.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => selectTab(item.id)}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {tab === 'checkin' && (
        <div className={styles.panel} role="tabpanel" id="account-panel-checkin" aria-labelledby="account-tab-checkin">
          <div className={styles.doneGrid}>
            <div className={styles.passCard}>
              <PlayerPass member={member} entries={entries.data} />
            </div>
            <div className={styles.passCopy}>
              <p className={styles.idRow}>
                <span className={styles.idLabel}>PLAYER ID</span>
                <span className={`${passWide} ${styles.idValue}`}>{member.memberNo}</span>
              </p>
              <h2 className={styles.passTitle}>比賽當天出示報到碼</h2>
              <p className={styles.passHint}>到櫃台出示這張選手登入證上的報到碼，付款後完成報到。截圖也可以使用。</p>
              {offerHomeScreen && (
                <p className={styles.passHint}>
                  <button type="button" className="btn-link" onClick={() => setGuideOpen(true)}>
                    放到主畫面
                  </button>
                  ，比賽當天打開就是報到碼。
                </p>
              )}
              <p className={styles.passHint}>
                要領商城商品？到 <Link to="/vouchers">我的兌換券</Link> 出示領取碼。
              </p>
            </div>
          </div>
        </div>
      )}

      {tab === 'events' && (
        <div className={styles.panel} role="tabpanel" id="account-panel-events" aria-labelledby="account-tab-events">
          <section>
            <SectionHead en="Upcoming" zh="即將參加" />
            {entries.data ? (
              <EntryList
                entries={upcoming}
                empty={
                  <>
                    還沒有即將參加的賽事。<Link to="/">看看最近的賽事</Link>
                  </>
                }
              />
            ) : entries.error ? (
              <ErrorNote message={entries.error} />
            ) : (
              <Loading />
            )}
          </section>
          {past.length > 0 && (
            <section>
              <SectionHead en="History" zh="參賽紀錄" />
              <EntryList entries={past} empty="還沒有完賽紀錄。" />
            </section>
          )}
        </div>
      )}

      {tab === 'team' && (
        <div className={styles.panel} role="tabpanel" id="account-panel-team" aria-labelledby="account-tab-team">
          {member.team ? <TeamSheet member={member} onSaved={setMember} /> : <TeamField member={member} onSaved={setMember} />}
        </div>
      )}

      {tab === 'profile' && (
        <div className={styles.panel} role="tabpanel" id="account-panel-profile" aria-labelledby="account-tab-profile">
          <div className={styles.stack}>
            <AvatarField member={member} onSaved={setMember} />
            <ProfileForm member={member} onSaved={setMember} />
            {!member.viewAs && (
              <section className={styles.signOutSection} aria-label="帳號">
                <p className={styles.signOutHint}>在這台裝置登出；下次需要重新用 Google 登入。</p>
                {signOutButton('btn btn-outline')}
              </section>
            )}
          </div>
        </div>
      )}

      {tab === 'style' && (
        <div className={styles.panel} role="tabpanel" id="account-panel-style" aria-labelledby="account-tab-style">
          <DecorationStudio key={member.id} member={member} onSaved={setMember} />
        </div>
      )}
      {tab === 'family' && (
        <div className={styles.panel} role="tabpanel" id="account-panel-family" aria-labelledby="account-tab-family">
          <FamilyPanel />
        </div>
      )}
      {offerHomeScreen && (
        <HomeScreenGuide
          open={guideOpen}
          member={member}
          onLater={() => {
            rememberHomeScreenDismissed(member.memberNo);
            setGuideOpen(false);
          }}
        />
      )}
    </div>
  );
}
