import { Appearance } from './Appearance';
import { RankingBars, SeasonRankingBars } from './RankingBars';
import { AvatarFrames } from './AvatarFrames';
import { CustomTitles } from './CustomTitles';
import type { FeatureKey, StaffMe, StaffRole } from '@funplanet/shared';
import { DASHBOARD_USERNAME, STAFF_ROLE_LABELS, canViewDashboard } from '@funplanet/shared';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useLocation, useSearchParams } from 'react-router';
import { HallOfFameAdmin, HallOfFameAppearance, HallOfFameList } from './HallOfFame';
import { HallOfFameEditDialog } from './HallOfFameEditor';
import { Mark } from '../components/Logo';
import { ErrorNote, Loading } from '../components/marks';
import { post } from '../lib/api';
import { useApp } from '../lib/app';
import { useAction, useResource } from '../lib/hooks';
import { Accounts } from './Accounts';
import { Dashboard } from './Dashboard';
import { Displays } from './Displays';
import { AuditReport } from './AuditReport';
import { EventForm } from './EventForm';
import { ManageEvent } from './ManageEvent';
import { HeatScore } from './HeatScore';
import { MatchScore } from './MatchScore';
import { Members } from './Members';
import { Missions } from './Missions';
import { Overview } from './Overview';
import { IssuedVouchers } from './IssuedVouchers';
import { PointLedger } from './PointLedger';
import { Benefits } from './Benefits';
import { ChallengeRecord, ChallengesAdmin, ChallengeSettings } from './Challenges';
import { StampCardAdmin } from './StampCard';
import { ProductCategories } from './ProductCategories';
import { Products } from './Products';
import { Redemptions } from './Redemptions';
import { Shop, ShopIndex } from './Shop';
import { Betting } from './Betting';
import { RefereeList } from './RefereeList';
import { Scan } from './Scan';
import { SeasonPoints } from './SeasonPoints';
import { Leaderboards, LeaderboardsIndex, StaffBoards } from './StaffBoards';
import { Ichiban, IchibanDraws, IchibanSettingsPage } from './Ichiban';
import { SeasonSettings, Settings, VenueSettings } from './Settings';
import { SiteNoticeSettings } from './SiteNotice';
import { StaffContext, staffSees, useStaff } from './staff';
import { StaffViewBanner } from './StaffViewBanner';
import { Teams } from './Teams';
import styles from './admin.module.css';

/** Google 登入沒有完成時，回呼帶回 ?google= 的原因 */
const GOOGLE_LOGIN_ERRORS: Record<string, string> = {
  failed: 'Google 登入沒有完成，請再試一次。',
  unlinked: '這個 Google 帳號還沒有綁定工作人員帳號。請先用帳號密碼登入，到個人頁綁定 Google。',
  password: '這個帳號的密碼已被重設，請先用初始密碼登入並設定新密碼。',
  disabled: '尚未設定 Google 登入。',
};

const GOOGLE_LINK_RESULTS: Record<string, { text: string; error?: boolean }> = {
  linked: { text: 'Google 帳號已綁定，下次可以直接用 Google 登入。' },
  taken: { text: '這個 Google 帳號已經綁定其他工作人員帳號，請先在那個帳號解除綁定。', error: true },
  failed: { text: 'Google 綁定沒有完成，請再試一次。', error: true },
  disabled: { text: '尚未設定 Google 登入。', error: true },
};

function Login({ onDone }: { onDone: (me: StaffMe) => void }) {
  const { config } = useApp();
  const [params] = useSearchParams();
  const googleError = GOOGLE_LOGIN_ERRORS[params.get('google') ?? ''];
  const [form, setForm] = useState({ username: '', password: '' });
  const login = useAction(() => post<StaffMe>('/staff/auth/login', form));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const me = await login.run();
    if (me) onDone(me);
  };
  return (
    <div className={styles.gate}>
      <Mark className={styles.gateMark} />
      <h1 className={styles.gateTitle}>工作人員登入</h1>
      {googleError && <p className="notice notice-error">{googleError}</p>}
      {config.googleEnabled && (
        <>
          <a className="btn btn-outline" href="/api/staff/auth/google">
            使用 Google 登入
          </a>
          <p className={styles.gateNote}>Google 帳號要先在個人頁綁定才能登入；第一次請用帳號密碼。</p>
        </>
      )}
      <form className="form-grid" onSubmit={submit}>
        <label className="field">
          <span className="field-label">帳號</span>
          <input className="input" autoComplete="username" value={form.username} required onChange={(e) => setForm({ ...form, username: e.target.value })} />
        </label>
        <label className="field">
          <span className="field-label">密碼</span>
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            value={form.password}
            required
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
        </label>
        <button type="submit" className="btn" disabled={login.pending}>
          登入
        </button>
        {login.error && <ErrorNote message={login.error} />}
      </form>
      <p className={styles.gateFoot}>
        <Link to="/">回到選手頁面</Link>
      </p>
      <p className={styles.gateNote}>用瀏覽器的「加入主畫面」，圖示會直接打開工作台。</p>
    </div>
  );
}

function ChangePassword({ forced, onDone }: { forced: boolean; onDone: (me: StaffMe) => void }) {
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const change = useAction(() => post<StaffMe>('/staff/auth/password', { currentPassword: form.currentPassword, newPassword: form.newPassword }));
  const mismatch = form.confirm.length > 0 && form.confirm !== form.newPassword;
  return (
    <div className={forced ? styles.gate : undefined}>
      {forced && (
        <>
          <Mark className={styles.gateMark} />
          <h1 className={styles.gateTitle}>設定新密碼</h1>
          <p>第一次登入或密碼被重設後，需要先換成只有你知道的密碼。</p>
        </>
      )}
      <form
        className={styles.passwordForm}
        onSubmit={async (e) => {
          e.preventDefault();
          if (mismatch) return;
          const me = await change.run();
          if (me) {
            setForm({ currentPassword: '', newPassword: '', confirm: '' });
            onDone(me);
          }
        }}
      >
        <label className="field">
          <span className="field-label">目前密碼</span>
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            value={form.currentPassword}
            required
            onChange={(e) => setForm({ ...form, currentPassword: e.target.value })}
          />
        </label>
        <label className="field">
          <span className="field-label">新密碼</span>
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            aria-describedby="staff-password-hint"
            minLength={8}
            value={form.newPassword}
            required
            onChange={(e) => setForm({ ...form, newPassword: e.target.value })}
          />
          <span id="staff-password-hint" className="field-hint">至少 8 個字元。</span>
        </label>
        <label className="field">
          <span className="field-label">再輸入一次新密碼</span>
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            value={form.confirm}
            required
            aria-invalid={mismatch}
            onChange={(e) => setForm({ ...form, confirm: e.target.value })}
          />
          {mismatch && <span className="field-hint">兩次輸入的新密碼不同。</span>}
        </label>
        <button type="submit" className="btn" disabled={change.pending || mismatch}>
          更新密碼
        </button>
        {change.error && <ErrorNote message={change.error} />}
      </form>
    </div>
  );
}

function GoogleLink() {
  const { me, setMe } = useStaff();
  const { config } = useApp();
  const [params, setParams] = useSearchParams();
  const result = GOOGLE_LINK_RESULTS[params.get('google') ?? ''];
  const unlink = useAction(() => post<StaffMe>('/staff/auth/google/unlink'));
  if (!config.googleEnabled && !me.googleEmail) return null;
  const clearResult = () => setParams({}, { replace: true });
  return (
    <section className="section">
      <h2 className="section-title">Google 登入</h2>
      {result && <p className={result.error ? 'notice notice-error' : 'notice'}>{result.text}</p>}
      {me.googleEmail && !me.hasPassword ? (
        <p>已綁定 {me.googleEmail}。這個帳號只用 Google 登入，不能解除綁定；需要密碼請找管理員重設。</p>
      ) : me.googleEmail ? (
        <>
          <p>已綁定 {me.googleEmail}，可以在登入頁用 Google 登入。</p>
          <button
            type="button"
            className="btn btn-outline"
            disabled={unlink.pending}
            onClick={async () => {
              const m = await unlink.run();
              if (m) {
                clearResult();
                setMe(m);
              }
            }}
          >
            解除綁定
          </button>
          {unlink.error && <ErrorNote message={unlink.error} />}
        </>
      ) : (
        <>
          <p>綁定後可以用 Google 登入後台，不用每次輸入密碼。帳號密碼仍可以照常使用。</p>
          <a className="btn btn-outline" href="/api/staff/auth/google?mode=link">
            綁定 Google 帳號
          </a>
        </>
      )}
    </section>
  );
}

function Profile() {
  const { me, setMe } = useStaff();
  const [done, setDone] = useState(false);
  return (
    <div className="page">
      <h1 className="page-title">{me.displayName}</h1>
      <p className="page-lede">
        帳號 {me.username}　{STAFF_ROLE_LABELS[me.role]}
      </p>
      {me.viewAs ? (
        <p className="notice">目前是{me.viewAs.ownerName}以這個帳號的身分唯讀檢視，不能更改密碼。</p>
      ) : (
        <>
          <GoogleLink />
          {me.hasPassword && (
            <section className="section">
              <h2 className="section-title">更改密碼</h2>
              {done && <p className="notice">密碼已更新，其他裝置上的登入已登出。</p>}
              <ChangePassword
                forced={false}
                onDone={(m) => {
                  setMe(m);
                  setDone(true);
                }}
              />
            </section>
          )}
        </>
      )}
    </div>
  );
}

/** owner：只有站長本人的 admin 帳號看得到，不是所有管理員；keeper：被指定為館主的帳號也看得到 */
/** feature：功能開關關閉時不顯示 */
type NavItem = { to: string; label: string; role: StaffRole; end?: boolean; owner?: boolean; keeper?: boolean; feature?: FeatureKey };

/**
 * 導覽分兩層：上層是用途分組，下層是目前分組裡的頁面。
 * 十幾個項目攤成一列在手機上會被切掉，分組後每層最多六項，一眼看得完。
 */
const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  // 比賽當天在現場做的事
  {
    label: '賽事',
    items: [
      { to: '/admin', label: '今日賽事', role: 'referee', end: true },
      { to: '/admin/referee', label: '判分', role: 'referee' },
      { to: '/admin/challenges', label: '館主挑戰', role: 'staff', keeper: true },
      { to: '/admin/displays', label: '店內投屏', role: 'staff', feature: 'display' },
    ],
  },
  // 選手本人與他們的戰隊
  {
    label: '會員',
    items: [
      { to: '/admin/members', label: '會員清單', role: 'staff' },
      { to: '/admin/teams', label: '戰隊', role: 'staff' },
    ],
  },
  // 比賽成績累積出來的東西：積分、名次、榮譽，以及配戴在選手身上的裝飾
  {
    label: '排名榮譽',
    items: [
      { to: '/admin/points', label: '賽季積分', role: 'admin' },
      { to: '/admin/boards', label: '排行榜', role: 'staff' },
      { to: '/admin/hall-of-fame', label: '名人堂', role: 'admin' },
      { to: '/admin/appearance', label: '裝飾', role: 'admin' },
    ],
  },
  // 點數怎麼來（任務）、怎麼花（商城）
  {
    label: '點數商城',
    items: [
      { to: '/admin/shop', label: '商城', role: 'staff' },
      { to: '/admin/missions', label: '任務', role: 'staff' },
      { to: '/admin/stamp-card', label: '簽到表', role: 'admin', feature: 'stampCard' },
    ],
  },
  // 營運總覽與後台本身的管理
  {
    label: '系統',
    items: [
      { to: '/admin/dashboard', label: '儀表板', role: 'admin', owner: true },
      { to: '/admin/accounts', label: '工作人員', role: 'admin' },
      { to: '/admin/settings', label: '設定', role: 'admin' },
      { to: '/admin/audit', label: '稽核', role: 'admin' },
    ],
  },
];

/** 目前網址屬於哪個分組：找前綴最長的項目；賽事細節頁（events、matches、heats）和個人頁歸在第一組 */
function activeGroupIndex(groups: { items: NavItem[] }[], pathname: string) {
  let best = { index: 0, length: 0 };
  groups.forEach((group, index) => {
    for (const item of group.items) {
      if (item.end) continue;
      const hit = pathname === item.to || pathname.startsWith(`${item.to}/`);
      if (hit && item.to.length > best.length) best = { index, length: item.to.length };
    }
  });
  return best.index;
}

/** 橫向可捲動的列：還有內容藏在右邊（或左邊）時標記出來，讓 CSS 加漸層提示 */
function useOverflowHint<T extends HTMLElement>(key: unknown) {
  const ref = useRef<T>(null);
  const [hint, setHint] = useState({ start: false, end: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const start = el.scrollLeft > 1;
      const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
      setHint((h) => (h.start === start && h.end === end ? h : { start, end }));
    };
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener('scroll', update);
      ro.disconnect();
    };
  }, [key]);
  return { ref, start: hint.start, end: hint.end };
}

function Shell({ children }: { children: ReactNode }) {
  const { me, setMe, can } = useStaff();
  const { config } = useApp();
  const { pathname } = useLocation();
  const visible = (n: NavItem) => (can(n.role) || (n.keeper === true && me.keeperChallengeIds.length > 0)) && (!n.owner || canViewDashboard(me)) && (!n.feature || staffSees(config.features, me)[n.feature]);
  const logout = useAction(() => post('/staff/auth/logout'));
  const groups = NAV_GROUPS.map((group) => ({ ...group, items: group.items.filter(visible) })).filter((group) => group.items.length > 0);
  const current = activeGroupIndex(groups, pathname);
  // 只有一組（例如裁判）時不需要分組那一層，直接列出頁面
  const showGroups = groups.length > 1;
  const sub = useOverflowHint<HTMLDivElement>(current);
  // 手機上子項目可能比螢幕寬：換頁後把目前頁面捲進可見範圍，不會停在被裁掉的位置
  useEffect(() => {
    const row = sub.ref.current;
    const active = row?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!row || !active) return;
    const pad = 32;
    if (active.offsetLeft - pad < row.scrollLeft) row.scrollLeft = active.offsetLeft - pad;
    else if (active.offsetLeft + active.offsetWidth + pad > row.scrollLeft + row.clientWidth)
      row.scrollLeft = active.offsetLeft + active.offsetWidth + pad - row.clientWidth;
  }, [pathname, sub.ref]);
  return (
    <div className={styles.shell} data-admin-shell="">
      <header className={styles.bar}>
        <StaffViewBanner />
        <Link to="/admin" className={styles.brand}>
          <Mark className={styles.mark} />
          <span>工作台</span>
        </Link>
        <div className={styles.user}>
          <Link to="/admin/me" className={styles.userName}>
            {me.displayName}
          </Link>
          <button
            type="button"
            className="btn btn-outline btn-small"
            disabled={logout.pending}
            onClick={async () => {
              await logout.run();
              setMe(null);
            }}
          >
            {logout.pending ? '登出中…' : '登出'}
          </button>
        </div>
        <nav className={styles.nav} aria-label="工作人員導覽">
          {showGroups && (
            <div className={styles.navGroups}>
              {groups.map((group, i) => (
                <Link key={group.label} to={group.items[0]!.to} className={styles.navGroup} aria-current={i === current ? 'true' : undefined}>
                  {group.label}
                </Link>
              ))}
            </div>
          )}
          <div
            ref={sub.ref}
            className={styles.navItems}
            data-more-start={sub.start || undefined}
            data-more-end={sub.end || undefined}
            aria-label={showGroups ? groups[current]?.label : undefined}
            role={showGroups ? 'group' : undefined}
          >
            {groups[current]?.items.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end} className={styles.navLink}>
                {n.label}
                {/* 功能關閉、只有站長看得到時標示出來 */}
                {n.feature && !config.features[n.feature] && <span className={styles.navOff}>未開放</span>}
              </NavLink>
            ))}
          </div>
        </nav>
      </header>
      <main className={styles.main}>{children}</main>
    </div>
  );
}

function Guard({ role, children }: { role: StaffRole; children: ReactNode }) {
  const { can } = useStaff();
  if (!can(role)) {
    return (
      <div className="page">
        <h1 className="page-title">沒有權限</h1>
        <p>這個頁面需要{STAFF_ROLE_LABELS[role]}以上的權限。</p>
      </div>
    );
  }
  return children;
}

/** 館主帳號只開放館主挑戰的登記勝負與個人頁；其他網址一律導回館主挑戰 */
function KeeperRoutes() {
  return (
    <Routes>
      <Route path="me" element={<Profile />} />
      <Route path="challenges" element={<ChallengeGuard><ChallengesAdmin /></ChallengeGuard>}>
        <Route index element={<ChallengeRecord />} />
      </Route>
      <Route path="*" element={<Navigate to="/admin/challenges" replace />} />
    </Routes>
  );
}

/** 館主挑戰：工作人員以上，或被指定為館主的帳號 */
function ChallengeGuard({ children }: { children: ReactNode }) {
  const { me, can } = useStaff();
  if (!can('staff') && me.keeperChallengeIds.length === 0) {
    return (
      <div className="page">
        <h1 className="page-title">沒有權限</h1>
        <p>這個帳號沒有被指定為任何挑戰的館主，請洽管理員。</p>
      </div>
    );
  }
  return children;
}

function CheckInGuard({ children }: { children: ReactNode }) {
  const { canCheckIn } = useStaff();
  if (!canCheckIn) {
    return (
      <div className="page">
        <h1 className="page-title">沒有權限</h1>
        <p>這個裁判帳號沒有幫選手報到的權限，請洽管理員開放。</p>
      </div>
    );
  }
  return children;
}

function OwnerGuard({ children }: { children: ReactNode }) {
  const { me } = useStaff();
  if (!canViewDashboard(me)) {
    return (
      <div className="page">
        <h1 className="page-title">沒有權限</h1>
        <p>這個頁面只開放 {DASHBOARD_USERNAME} 帳號。</p>
      </div>
    );
  }
  return children;
}

export default function AdminApp() {
  const { config } = useApp();
  const res = useResource<StaffMe | null>('/staff/me');
  const me = res.data ?? null;

  if (res.loading && !res.data) return <Loading label="正在確認工作人員身分" />;
  if (res.error && res.status !== 401) return <ErrorNote message={res.error} onRetry={res.reload} />;
  if (!me) return <Login onDone={res.setData} />;
  if (me.mustChangePassword) return <ChangePassword forced onDone={res.setData} />;

  return (
    <StaffContext.Provider
      value={{
        me,
        setMe: res.setData,
      }}
    >
      <Shell>
        {me.role === 'keeper' ? (
          <KeeperRoutes />
        ) : (
        <Routes>
          <Route index element={<Overview />} />
          <Route path="me" element={<Profile />} />
          <Route path="dashboard" element={<OwnerGuard><Dashboard /></OwnerGuard>} />
          <Route path="referee" element={<RefereeList />} />
          <Route path="matches/:id" element={<MatchScore />} />
          <Route path="heats/:id" element={<HeatScore />} />
          <Route path="events/new" element={<Guard role="staff"><EventForm /></Guard>} />
          <Route path="events/:id" element={<ManageEvent />} />
          <Route path="events/:id/edit" element={<Guard role="staff"><EventForm /></Guard>} />
          <Route path="events/:id/scan" element={<CheckInGuard><Scan /></CheckInGuard>} />
          <Route path="members" element={<Guard role="staff"><Members /></Guard>} />
          <Route path="players" element={<Navigate to="/admin/members" replace />} />
          <Route path="teams" element={<Guard role="staff"><Teams /></Guard>} />
          <Route path="accounts" element={<Guard role="admin"><Accounts /></Guard>} />
          <Route path="points" element={<Guard role="admin"><SeasonPoints /></Guard>} />
          <Route path="boards" element={<Guard role="staff"><Leaderboards /></Guard>}>
            <Route index element={<LeaderboardsIndex />} />
            <Route path="seasons" element={<Guard role="admin"><SeasonSettings /></Guard>} />
            <Route path="claw" element={<StaffBoards key="claw" board="claw" />} />
            <Route path="ichiban" element={<Ichiban />}>
              <Route index element={<IchibanDraws />} />
              <Route path="settings" element={<Guard role="admin"><IchibanSettingsPage /></Guard>} />
            </Route>
          </Route>
          <Route path="appearance" element={<Guard role="admin"><Appearance /></Guard>}>
            <Route index element={<Navigate to="frames" replace />} />
            <Route path="frames" element={<AvatarFrames />} />
            <Route path="titles" element={<CustomTitles />} />
            <Route path="bars" element={<RankingBars />} />
            <Route path="season-bars" element={<SeasonRankingBars />} />
          </Route>
          <Route path="hall-of-fame" element={<Guard role="admin"><HallOfFameAdmin /></Guard>}>
            {/* 網址是 new 或項目 id 時，在列表上用懸浮視窗新增或編輯 */}
            <Route path=":id?" element={<HallOfFameList editDialog={(id, onChange) => <HallOfFameEditDialog id={id} onChange={onChange} />} />} />
            <Route path="appearance" element={<HallOfFameAppearance />} />
          </Route>
          <Route path="avatar-frames" element={<Navigate to="/admin/appearance/frames" replace />} />
          <Route path="titles" element={<Navigate to="/admin/appearance/titles" replace />} />
          <Route path="settings" element={<Guard role="admin"><Settings /></Guard>}>
            <Route index element={<Navigate to="notice" replace />} />
            <Route path="notice" element={<SiteNoticeSettings />} />
            <Route path="seasons" element={<Navigate to="/admin/boards/seasons" replace />} />
            <Route path="venues" element={<VenueSettings />} />
          </Route>
          <Route path="shop" element={<Guard role="staff"><Shop /></Guard>}>
            <Route index element={<ShopIndex />} />
            <Route path="products" element={<Products />} />
            <Route path="categories" element={<ProductCategories />} />
            <Route path="redemptions" element={<Redemptions />} />
            <Route path="vouchers" element={<IssuedVouchers />} />
            <Route path="ledger" element={<PointLedger />} />
            <Route path="benefits" element={<Guard role="admin"><Benefits /></Guard>} />
            <Route path="betting" element={<Guard role="admin"><Betting /></Guard>} />
          </Route>
          <Route path="redemptions" element={<Navigate to="/admin/shop/redemptions" replace />} />
          <Route path="products" element={<Navigate to="/admin/shop/products" replace />} />
          <Route path="ledger" element={<Navigate to="/admin/shop/ledger" replace />} />
          <Route path="missions" element={<Guard role="staff"><Missions /></Guard>} />
          {staffSees(config.features, me).display && <Route path="displays" element={<Guard role="staff"><Displays /></Guard>} />}
          {staffSees(config.features, me).stampCard && <Route path="stamp-card" element={<Guard role="admin"><StampCardAdmin /></Guard>} />}
          <Route path="challenges" element={<ChallengeGuard><ChallengesAdmin /></ChallengeGuard>}>
            <Route index element={<ChallengeRecord />} />
            <Route path="settings" element={<Guard role="admin"><ChallengeSettings /></Guard>} />
          </Route>
          <Route path="audit" element={<Guard role="admin"><AuditReport /></Guard>} />
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Routes>
        )}
      </Shell>
    </StaffContext.Provider>
  );
}