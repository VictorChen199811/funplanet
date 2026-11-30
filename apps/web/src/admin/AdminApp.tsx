import { Appearance } from './Appearance';
import { RankingBars, SeasonRankingBars } from './RankingBars';
import { AvatarFrames } from './AvatarFrames';
import { CustomTitles } from './CustomTitles';
import type { StaffMe, StaffRole } from '@funplanet/shared';
import { DASHBOARD_USERNAME, STAFF_ROLE_LABELS, canViewDashboard } from '@funplanet/shared';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, NavLink, Navigate, Route, Routes } from 'react-router';
import { HallOfFameAdmin, HallOfFameAppearance, HallOfFameList } from './HallOfFame';
import { HallOfFameEditDialog } from './HallOfFameEditor';
import { Mark } from '../components/Logo';
import { ErrorNote, Loading } from '../components/marks';
import { post } from '../lib/api';
import { useAction, useResource } from '../lib/hooks';
import { Accounts } from './Accounts';
import { Dashboard } from './Dashboard';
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
import { ProductCategories } from './ProductCategories';
import { Products } from './Products';
import { Redemptions } from './Redemptions';
import { Shop, ShopIndex } from './Shop';
import { RefereeList } from './RefereeList';
import { Scan } from './Scan';
import { SeasonPoints } from './SeasonPoints';
import { Leaderboards, LeaderboardsIndex, StaffBoards } from './StaffBoards';
import { Ichiban, IchibanDraws, IchibanSettingsPage } from './Ichiban';
import { SeasonSettings, Settings, VenueSettings } from './Settings';
import { SiteNoticeSettings } from './SiteNotice';
import { StaffContext, useStaff } from './staff';
import { StaffViewBanner } from './StaffViewBanner';
import { Teams } from './Teams';
import styles from './admin.module.css';

function Login({ onDone }: { onDone: (me: StaffMe) => void }) {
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
    </div>
  );
}

/** owner：只有站長本人的 admin 帳號看得到，不是所有管理員 */
type NavItem = { to: string; label: string; role: StaffRole; end?: boolean; owner?: boolean };

/** 導覽依用途分組，組與組之間有分隔線，十幾個項目才好找；每項仍是一次點擊 */
const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: '賽事',
    items: [
      { to: '/admin', label: '賽事', role: 'referee', end: true },
      { to: '/admin/referee', label: '判分', role: 'referee' },
      { to: '/admin/dashboard', label: '儀表板', role: 'admin', owner: true },
    ],
  },
  {
    label: '會員',
    items: [
      { to: '/admin/members', label: '會員', role: 'staff' },
      { to: '/admin/teams', label: '戰隊', role: 'staff' },
      { to: '/admin/accounts', label: '帳號', role: 'admin' },
    ],
  },
  {
    label: '積分與商城',
    items: [
      { to: '/admin/boards', label: '排行榜', role: 'staff' },
      { to: '/admin/hall-of-fame', label: '名人堂', role: 'admin' },
      { to: '/admin/points', label: '積分', role: 'admin' },
      { to: '/admin/shop', label: '商城', role: 'staff' },
      { to: '/admin/missions', label: '任務', role: 'staff' },
    ],
  },
  {
    label: '系統',
    items: [
      { to: '/admin/appearance', label: '外觀', role: 'admin' },
      { to: '/admin/settings', label: '設定', role: 'admin' },
      { to: '/admin/audit', label: '稽核', role: 'admin' },
    ],
  },
];

function Shell({ children }: { children: ReactNode }) {
  const { me, setMe, can } = useStaff();
  const visible = (n: NavItem) => can(n.role) && (!n.owner || canViewDashboard(me));
  const logout = useAction(() => post('/staff/auth/logout'));
  return (
    <div className={styles.shell}>
      <header className={styles.bar}>
        <StaffViewBanner />
        <Link to="/admin" className={styles.brand}>
          <Mark className={styles.mark} />
          <span>工作台</span>
        </Link>
        <nav className={styles.nav} aria-label="工作人員導覽">
          {NAV_GROUPS.map((group) => ({ ...group, items: group.items.filter(visible) }))
            .filter((group) => group.items.length > 0)
            .map((group) => (
              <div key={group.label} role="group" aria-label={group.label} className={styles.navGroup}>
                {group.items.map((n) => (
                  <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive ? styles.navActive : styles.navLink)}>
                    {n.label}
                  </NavLink>
                ))}
              </div>
            ))}
        </nav>
        <div className={styles.user}>
          <Link to="/admin/me">{me.displayName}</Link>
          <button
            type="button"
            className="btn-link"
            onClick={async () => {
              await logout.run();
              setMe(null);
            }}
          >
            登出
          </button>
        </div>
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
          </Route>
          <Route path="redemptions" element={<Navigate to="/admin/shop/redemptions" replace />} />
          <Route path="products" element={<Navigate to="/admin/shop/products" replace />} />
          <Route path="ledger" element={<Navigate to="/admin/shop/ledger" replace />} />
          <Route path="missions" element={<Guard role="staff"><Missions /></Guard>} />
          <Route path="audit" element={<Guard role="admin"><AuditReport /></Guard>} />
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Routes>
      </Shell>
    </StaffContext.Provider>
  );
}