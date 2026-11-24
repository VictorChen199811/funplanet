import { MyAvatarFrames } from '../components/MyAvatarFrames';
import { MyCustomTitles } from '../components/MyCustomTitles';
import { MyRankingBars } from '../components/MyRankingBars';
import { ENTRY_STATUS_LABELS, type Member, type MemberEntry, type MyTeam, type Notification } from '@funplanet/shared';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Avatar } from '../components/Avatar';
import { wornTeamFrame } from '../components/teamFrames';
import { Nickname } from '../components/Nickname';
import { HomeScreenGuide } from '../components/HomeScreenGuide';
import { AddChildForm, FamilyPanel, ProfileSwitcher } from '../components/Household';
import { ErrorNote, Loading, StatusMark } from '../components/marks';
import { TitleBadge } from '../components/TitleBadge';
import { api, del, patch, post, put } from '../lib/api';
import { useApp } from '../lib/app';
import { formatDay, formatTime } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import { homeScreenDismissed, isStandalone, rememberHomeScreenDismissed, useMediaQuery } from '../lib/homeScreenInstall';
import { disablePush, enablePush, pushState, type PushState } from '../lib/push';
import styles from './Account.module.css';

function safeNext(value: string | null): string | null {
  return value && value.startsWith('/') && !value.startsWith('//') ? value : null;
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
    <div className="page">
      <h1 className="page-title">我的</h1>
      <p className="page-lede">登入後可以報名賽事、取得報到碼、查看自己的戰績，候補轉正取時也會通知你。</p>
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

function ProfileForm({ member, onSaved }: { member: Member; onSaved: (m: Member) => void }) {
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
      <label className="field">
        <span className="field-label">自我介紹</span>
        <span className="field-hint">會顯示在排名上，最多 120 字。</span>
        <textarea className="textarea" rows={3} value={form.bio} maxLength={120} onChange={(e) => setForm({ ...form, bio: e.target.value })} />
      </label>
      <div className="cluster">
        <button type="submit" className="btn" disabled={save.pending}>
          儲存選手資料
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
      <div className="cluster">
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

function TeamField({ member, onSaved }: { member: Member; onSaved: (m: Member) => void }) {
  const { config } = useApp();
  const [teamId, setTeamId] = useState('');
  const [confirming, setConfirming] = useState(false);
  const choose = useAction(() => put<Member>('/members/me/team', { teamId: Number(teamId) }));
  const picked = config.teams.find((t) => String(t.id) === teamId);

  if (!member.canChooseTeam) {
    return (
      <div className={styles.team}>
        {member.team ? (
          <p className={styles.teamName}>
            {member.team.logoUrl && <img className={styles.teamLogo} src={member.team.logoUrl} alt="" />}
            {member.team.name}
            {member.isCaptain && <span className="muted">隊長</span>}
          </p>
        ) : (
          <p>目前沒有戰隊。</p>
        )}
        <p className="field-hint">戰隊已鎖定，要更換請聯絡管理員。</p>
      </div>
    );
  }

  if (config.teams.length === 0) return <p className="muted">目前沒有可加入的戰隊。</p>;

  return (
    <div className={styles.teamPick}>
      <form
        className={styles.inline}
        onSubmit={(e) => {
          e.preventDefault();
          if (picked) setConfirming(true);
        }}
      >
        <label className="field">
          <span className="field-label">選擇戰隊</span>
          <span className="field-hint">只能選一次，選定後要換隊需聯絡管理員。</span>
          <select
            className="select"
            value={teamId}
            required
            disabled={confirming}
            onChange={(e) => setTeamId(e.target.value)}
          >
            <option value="">請選擇</option>
            {config.teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        {!confirming && (
          <button type="submit" className="btn btn-outline" disabled={!picked}>
            加入戰隊
          </button>
        )}
      </form>
      {confirming && picked && (
        <div className="cluster">
          <span>確定加入「{picked.name}」？之後不能自己更改。</span>
          <button
            type="button"
            className="btn btn-small"
            disabled={choose.pending}
            onClick={async () => {
              const m = await choose.run();
              if (m) onSaved(m);
            }}
          >
            確定加入
          </button>
          <button type="button" className="btn-link" onClick={() => setConfirming(false)}>
            再想想
          </button>
        </div>
      )}
      {choose.error && <ErrorNote message={choose.error} />}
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

function Notifications({ list }: { list: Notification[] }) {
  if (list.length === 0) return <p className="muted">目前沒有通知。</p>;
  return (
    <ul className={styles.notes}>
      {list.map((n) => (
        <li key={n.id} className={n.readAt ? styles.note : styles.noteNew}>
          <strong>{n.title}</strong>
          <span>{n.body}</span>
          <span className={styles.noteMeta}>
            {formatDay(n.createdAt)} {formatTime(n.createdAt)}
            {n.eventId && (
              <>
                　<Link to={`/events/${n.eventId}`}>查看賽事</Link>
              </>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

function PushToggle() {
  const { config } = useApp();
  const [state, setState] = useState<PushState | null>(null);
  const toggle = useAction(async () => setState(state === 'on' ? await disablePush() : await enablePush(config.pushPublicKey!)));
  useEffect(() => {
    void pushState().then(setState);
  }, []);
  if (!config.pushPublicKey || !state) return null;

  const hint: Record<PushState, string> = {
    unsupported: '這個瀏覽器不支援推播。iPhone 需先把網站加入主畫面。',
    unavailable: '推播需要在正式網址開啟網站後才能使用。',
    denied: '你已封鎖這個網站的通知，請到瀏覽器設定中重新允許。',
    off: '候補轉正取、開始對戰或賽事取消時，用手機通知提醒你。',
    on: '已開啟。候補轉正取、開始對戰或賽事取消時，會通知這台裝置。',
  };
  const canToggle = state === 'on' || state === 'off';
  return (
    <div className={styles.push}>
      <p>{hint[state]}</p>
      {canToggle && (
        <button type="button" className="btn btn-outline btn-small" disabled={toggle.pending} onClick={() => toggle.run()}>
          {state === 'on' ? '關閉通知' : '開啟通知'}
        </button>
      )}
      {toggle.error && <ErrorNote message={toggle.error} />}
    </div>
  );
}

function TeamMark({ name, logoUrl }: { name: string; logoUrl: string | null }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (logoUrl && failed !== logoUrl) {
    return <img className={styles.crestMark} src={logoUrl} alt="" width={128} height={128} onError={() => setFailed(logoUrl)} />;
  }
  return (
    <span className={`${styles.crestMark} ${styles.crestInitial}`} aria-hidden="true">
      {Array.from(name.trim())[0] ?? '?'}
    </span>
  );
}

function TeamIntroForm({ description, onSaved }: { description: string; onSaved: (team: MyTeam) => void }) {
  const [text, setText] = useState(description);
  const [saved, setSaved] = useState(false);
  const save = useAction(() => patch<MyTeam>('/members/captain/team', { description: text }));

  return (
    <form
      className={`form-grid ${styles.profileForm}`}
      onSubmit={async (e) => {
        e.preventDefault();
        setSaved(false);
        const team = await save.run();
        if (team) {
          onSaved(team);
          setSaved(true);
        }
      }}
    >
      <label className="field">
        <span className="field-label">戰隊介紹</span>
        <span className="field-hint">會顯示在戰隊排名，點開戰隊後出現在隊名下方，最多 200 字。</span>
        <textarea className="textarea" rows={3} value={text} maxLength={200} onChange={(e) => setText(e.target.value)} />
      </label>
      <div className="cluster">
        <button type="submit" className="btn" disabled={save.pending}>
          儲存戰隊介紹
        </button>
        {saved && <span role="status">已儲存</span>}
      </div>
      {save.error && <ErrorNote message={save.error} />}
    </form>
  );
}

function TeamSheet({ member, onSaved }: { member: Member; onSaved: (m: Member) => void }) {
  const team = member.team!;
  const roster = useResource<MyTeam>('/members/me/team');
  const upload = useAction((file: File) => {
    const body = new FormData();
    body.append('logo', file);
    return api<Member>('/members/captain/team/logo', { method: 'POST', body });
  });
  const count = roster.data?.members.length;

  return (
    <div className={styles.sheet}>
      <div className={styles.crest}>
        <TeamMark name={team.name} logoUrl={team.logoUrl} />
        <div className={styles.crestCopy}>
          <h2 className={styles.crestName}>{team.name}</h2>
          <p className={styles.crestMeta}>
            {member.isCaptain ? '隊長' : '隊員'}
            {count !== undefined && <span className="num">　{count} 人</span>}
          </p>
          {member.isCaptain && (
            <div className={styles.crestActions}>
              <label className="btn btn-outline btn-small">
                {upload.pending ? '上傳中' : '更換圖像'}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="visually-hidden"
                  disabled={upload.pending}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    const saved = await upload.run(file);
                    if (saved) onSaved(saved);
                  }}
                />
              </label>
              <span className="field-hint">PNG、JPG 或 WebP，2MB 以內。</span>
            </div>
          )}
          {upload.error && <ErrorNote message={upload.error} />}
        </div>
      </div>

      {roster.data && member.isCaptain && <TeamIntroForm description={roster.data.description} onSaved={roster.setData} />}
      {roster.data && !member.isCaptain && roster.data.description && <p className={styles.intro}>{roster.data.description}</p>}

      <section>
        <h3 className={styles.subhead}>隊員</h3>
        {roster.data ? (
          <ul className={styles.mates}>
            {roster.data.members.map((person) => (
              <li key={person.userId} className={styles.mate}>
                <Avatar src={person.avatarUrl} name={person.name} size={36} />
                <span className={styles.mateName}>
                  {person.name}
                  {person.userId === member.id && <span className={styles.you}>你</span>}
                </span>
                {person.captain && <span className={styles.mateRole}>隊長</span>}
              </li>
            ))}
          </ul>
        ) : roster.error ? (
          <ErrorNote message={roster.error} onRetry={roster.reload} />
        ) : (
          <Loading />
        )}
      </section>
    </div>
  );
}

const TABS = [
  { id: 'checkin', label: '報到' },
  { id: 'events', label: '賽事' },
  { id: 'notices', label: '通知' },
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
  const entries = useResource<MemberEntry[]>(member?.profileComplete ? '/members/me/entries' : null);
  const notices = useResource<Notification[]>(member?.profileComplete ? '/members/notifications' : null);
  const logout = useAction(() => post('/members/logout'));
  const next = safeNext(params.get('next'));
  const tabsRef = useRef<(HTMLButtonElement | null)[]>([]);
  const [noticesSeen, setNoticesSeen] = useState(false);
  const pendingNotices = notices.data?.filter((n) => !n.readAt).length ?? 0;
  const unread = noticesSeen ? 0 : pendingNotices;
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

  useEffect(() => {
    if (member?.viewAs || tab !== 'notices' || noticesSeen || pendingNotices === 0) return;
    setNoticesSeen(true);
    void post('/members/notifications/read').catch(() => {});
  }, [member?.viewAs, tab, noticesSeen, pendingNotices]);

  if (memberLoading && !member) return <div className="page"><Loading /></div>;
  if (!member) return <SignIn />;

  const signOut = member.viewAs ? null : (
    <button
      type="button"
      className={`btn-link ${styles.signOut}`}
      disabled={logout.pending}
      onClick={async () => {
        await logout.run();
        setMember(null);
      }}
    >
      登出
    </button>
  );

  if (!member.profileComplete) {
    return (
      <div className="page">
        <div className={styles.head}>
          <h1 className="page-title">填寫選手資料</h1>
          {signOut}
        </div>
        <p className="page-lede">報名前需要一個選手名稱，之後可以隨時修改。</p>
        <ProfileSwitcher />
        <ProfileForm
          member={member}
          onSaved={(m) => {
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
    <div className="page">
      <div className={styles.head}>
        <h1 className="page-title">我的</h1>
        {signOut}
      </div>
      <ProfileSwitcher />
      <div className="tabs" role="tablist" aria-label="個人功能" onKeyDown={onTabKeyDown}>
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
              {item.id === 'notices' && unread > 0 && (
                <span className={styles.tabMark}>
                  <span className="visually-hidden">，未讀 </span>
                  {unread}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {tab === 'checkin' && (
        <div className={styles.panel} role="tabpanel" id="account-panel-checkin" aria-labelledby="account-tab-checkin">
          <section className={styles.pass} aria-labelledby="pass-title">
            <img className={styles.qr} src="/api/members/me/qr" alt={`${member.displayName} 的報到碼`} width={176} height={176} />
            <div className={styles.passText}>
              <div className={styles.passHead}>
                <Avatar src={member.avatarUrl} name={member.displayName} size={44} titleFrameId={member.titleFrameId} customFrameId={member.equippedFrameId} frame={wornTeamFrame(member.teamFrame, member.teamFrameRank)} />
                <h2 id="pass-title" className={styles.passName}>
                  <Nickname name={member.displayName} title={member.title} />
                </h2>
              </div>
              <p className="num">選手編號 {member.memberNo}</p>
              {member.team && (
                <p>
                  {member.team.name}
                  {member.isCaptain && '　隊長'}
                </p>
              )}
              <p className={styles.passHint}>比賽當天到櫃台出示報到碼，付款後完成報到。截圖也可以使用。</p>
              {offerHomeScreen && (
                <p className={styles.passHint}>
                  <button type="button" className="btn-link" onClick={() => setGuideOpen(true)}>
                    放到主畫面
                  </button>
                  ，比賽當天打開就是報到碼。
                </p>
              )}
            </div>
          </section>
          <p className={styles.passHint}>
            要領商城商品？到 <Link to="/vouchers">我的兌換券</Link> 出示領取碼。
          </p>
        </div>
      )}

      {tab === 'events' && (
        <div className={styles.panel} role="tabpanel" id="account-panel-events" aria-labelledby="account-tab-events">
          <section>
            <h2 className={styles.subhead}>即將參加</h2>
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
              <h2 className={styles.subhead}>參賽紀錄</h2>
              <EntryList entries={past} empty="還沒有完賽紀錄。" />
            </section>
          )}
        </div>
      )}

      {tab === 'notices' && (
        <div className={styles.panel} role="tabpanel" id="account-panel-notices" aria-labelledby="account-tab-notices">
          <PushToggle />
          {notices.data ? <Notifications list={notices.data} /> : notices.error ? <ErrorNote message={notices.error} /> : <Loading />}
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
          </div>
        </div>
      )}

      {tab === 'style' && (
        <div className={styles.panel} role="tabpanel" id="account-panel-style" aria-labelledby="account-tab-style">
          <div className={styles.stack}>
            <MyCustomTitles member={member} onSaved={setMember} />
            <MyRankingBars member={member} onSaved={setMember} />
            <MyAvatarFrames member={member} onSaved={setMember} />
            <div className="field">
              <span className="field-label">稱號</span>
              <span className="field-hint">成就稱號和裝飾稱號可以同時配戴：成就稱號接在名字後面，並套用專屬頭像框與暱稱特效；裝飾稱號以圖片顯示在名字下一行。</span>
              <p>
                成就稱號　{member.title ? <TitleBadge title={member.title} /> : <span className="muted">還沒配戴</span>}
              </p>
              <p>
                裝飾稱號　{member.decorationTitle ? <TitleBadge title={member.decorationTitle} /> : <span className="muted">還沒配戴</span>}
              </p>
              <p><Link to="/titles">選擇稱號</Link></p>
            </div>
          </div>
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
