import { ENTRY_STATUS_LABELS, type Member, type MemberEntry, type Notification } from '@funplanet/shared';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Avatar } from '../components/Avatar';
import { ErrorNote, Loading, StatusMark } from '../components/marks';
import { api, del, patch, post, put } from '../lib/api';
import { useApp } from '../lib/app';
import { formatDay, formatTime } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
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
  const [form, setForm] = useState({ displayName: member.displayName, bio: member.bio, instagram: member.instagram });
  const save = useAction(() => patch<Member>('/members/me', form));
  const [saved, setSaved] = useState(false);

  return (
    <form
      className="form-grid"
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
        <Avatar src={member.avatarUrl} name={member.displayName} size={56} />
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

function Notifications() {
  const list = useResource<Notification[]>('/members/notifications');
  const unread = list.data?.some((n) => !n.readAt);
  useEffect(() => {
    if (unread) void post('/members/notifications/read').catch(() => {});
  }, [unread]);

  if (!list.data) return list.error ? <ErrorNote message={list.error} /> : null;
  if (list.data.length === 0) return <p className="muted">目前沒有通知。</p>;
  return (
    <ul className={styles.notes}>
      {list.data.map((n) => (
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

function CaptainPanel({ member, onSaved }: { member: Member; onSaved: (m: Member) => void }) {
  const team = member.team!;
  const [name, setName] = useState(team.name);
  const rename = useAction(() => patch<Member>('/members/captain/team', { name }));
  const upload = useAction((file: File) => {
    const body = new FormData();
    body.append('logo', file);
    return api<Member>('/members/captain/team/logo', { method: 'POST', body });
  });

  return (
    <div className="form-grid">
      <form
        className={styles.inline}
        onSubmit={async (e) => {
          e.preventDefault();
          const m = await rename.run();
          if (m) onSaved(m);
        }}
      >
        <label className="field">
          <span className="field-label">戰隊名稱</span>
          <input className="input" value={name} maxLength={24} required onChange={(e) => setName(e.target.value)} />
        </label>
        <button type="submit" className="btn btn-outline" disabled={rename.pending || name.trim() === team.name}>
          更改名稱
        </button>
      </form>
      {rename.error && <ErrorNote message={rename.error} />}
      <div className="field">
        <span className="field-label">戰隊標誌</span>
        <span className="field-hint">PNG、JPG 或 WebP，2MB 以內，建議正方形。</span>
        <div className="cluster">
          {team.logoUrl && <img className={styles.teamLogo} src={team.logoUrl} alt="" />}
          <label className="btn btn-outline btn-small">
            {upload.pending ? '上傳中' : '上傳標誌'}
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
        </div>
      </div>
      {upload.error && <ErrorNote message={upload.error} />}
    </div>
  );
}

export function AccountPage() {
  const { member, memberLoading, setMember } = useApp();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const entries = useResource<MemberEntry[]>(member ? '/members/me/entries' : null);
  const logout = useAction(() => post('/members/logout'));
  const next = safeNext(params.get('next'));

  if (memberLoading && !member) return <div className="page"><Loading /></div>;
  if (!member) return <SignIn />;

  if (!member.profileComplete) {
    return (
      <div className="page">
        <h1 className="page-title">填寫選手資料</h1>
        <p className="page-lede">報名前需要一個選手名稱，之後可以隨時修改。</p>
        <ProfileForm
          member={member}
          onSaved={(m) => {
            setMember(m);
            if (next) navigate(next);
          }}
        />
      </div>
    );
  }

  const upcoming = (entries.data ?? []).filter(
    (e) => e.status !== 'cancelled' && (e.eventState === 'registration' || e.eventState === 'check_in' || e.eventState === 'running'),
  );
  const past = (entries.data ?? []).filter((e) => !upcoming.includes(e));

  return (
    <div className="page">
      <h1 className="page-title">我的</h1>

      <section className={styles.pass} aria-labelledby="pass-title">
        <img className={styles.qr} src="/api/members/me/qr" alt={`${member.displayName} 的報到碼`} width={176} height={176} />
        <div className={styles.passText}>
          <div className={styles.passHead}>
            <Avatar src={member.avatarUrl} name={member.displayName} size={44} />
            <h2 id="pass-title" className={styles.passName}>
              {member.displayName}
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
        </div>
      </section>

      <section className="section">
        <h2 className="section-title">即將參加</h2>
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
        <section className="section">
          <h2 className="section-title">參賽紀錄</h2>
          <EntryList entries={past} empty="還沒有完賽紀錄。" />
        </section>
      )}

      <section className="section">
        <h2 className="section-title">通知</h2>
        <PushToggle />
        <Notifications />
      </section>

      <section className="section">
        <h2 className="section-title">戰隊</h2>
        <TeamField member={member} onSaved={setMember} />
      </section>

      {member.isCaptain && member.team && (
        <section className="section">
          <h2 className="section-title">管理戰隊</h2>
          <CaptainPanel member={member} onSaved={setMember} />
        </section>
      )}

      <section className="section">
        <h2 className="section-title">選手資料</h2>
        <div className={styles.stack}>
          <AvatarField member={member} onSaved={setMember} />
          <ProfileForm member={member} onSaved={setMember} />
        </div>
      </section>

      <section className="section">
        <button
          type="button"
          className="btn-link"
          disabled={logout.pending}
          onClick={async () => {
            await logout.run();
            setMember(null);
          }}
        >
          登出
        </button>
      </section>
    </div>
  );
}
