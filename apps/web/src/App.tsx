import { AvatarFrameProvider } from './components/avatarFrameConfig';
import type { PublicConfig } from '@funplanet/shared';
import { lazy, Suspense, useEffect, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router';
import { Layout } from './components/Layout';
import { OrbitingMark } from './components/Logo';
import { Watermark } from './components/Watermark';
import { ErrorNote } from './components/marks';
import { AppProvider } from './lib/app';
import { applyHomeScreen } from './lib/homeScreen';
import { useResource } from './lib/hooks';
import { AccountPage } from './pages/Account';
import { ChallengeLogPage, ChallengeRanksPage, ChallengesPage } from './pages/Challenges';
import { DevelopersPage } from './pages/Developers';
import { EventPage } from './pages/Event';
import { HallOfFamePage } from './pages/HallOfFame';
import { HallOfFameEntryPage } from './pages/HallOfFameEntry';
import { HomePage } from './pages/Home';
import { PrivacyPage, TermsPage } from './pages/Legal';
import { NotFoundPage } from './pages/NotFound';
import { RankingsPage } from './pages/Rankings';
import { PlayerPage } from './pages/Player';
import { TeamPage } from './pages/Team';
import { ShopPage } from './pages/Shop';
import { StampCardPage } from './pages/StampCard';
import { VouchersPage } from './pages/Vouchers';
import { ShopClaimPage } from './pages/ShopClaim';
import { TitlesPage } from './pages/Titles';
import styles from './App.module.css';

const AdminApp = lazy(() => import('./admin/AdminApp'));
const DisplayApp = lazy(() => import('./display/DisplayApp'));

function HomeScreenManifest() {
  const { pathname } = useLocation();
  const admin = pathname === '/admin' || pathname.startsWith('/admin/');
  useEffect(() => {
    applyHomeScreen(admin);
  }, [admin]);
  return null;
}

/** 覆蓋整個頁面的載入遮罩，品牌標誌置中 */
function BootOverlay({ cosmos = false, children }: { cosmos?: boolean; children: ReactNode }) {
  return (
    <div className={styles.boot} data-cosmos={cosmos ? '' : undefined} aria-busy="true">
      <div className={styles.bootInner}>
        <OrbitingMark className={styles.bootMark} label="FUNPLANET 載入中" />
        {children}
      </div>
    </div>
  );
}

export function App() {
  const config = useResource<PublicConfig>('/dojo/config');

  if (!config.data) {
    const adminBoot = window.location.pathname === '/admin' || window.location.pathname.startsWith('/admin/');
    return (
      <BootOverlay cosmos={!adminBoot}>
        {config.error ? <ErrorNote message={config.error} onRetry={config.reload} /> : <p className={styles.bootText}>正在載入賽事</p>}
      </BootOverlay>
    );
  }

  return (
    <AvatarFrameProvider frames={config.data.avatarFrames}>
    <AppProvider config={config.data} reloadConfig={config.reload}>
      <Watermark />
      <BrowserRouter>
        <HomeScreenManifest />
        <Routes>
          <Route
            path="/admin/*"
            element={
              <Suspense
                fallback={
                  <BootOverlay>
                    <p className={styles.bootText}>正在載入工作人員頁面</p>
                  </BootOverlay>
                }
              >
                <AdminApp />
              </Suspense>
            }
          />
          {/* 店內投屏：電視用後台產生的網址開啟，不套前台外框；功能關閉時沒有這一頁 */}
          {config.data.features.display && (
            <Route
              path="/display/:token"
              element={
                <Suspense fallback={<BootOverlay><p className={styles.bootText}>正在載入投屏</p></BootOverlay>}>
                  <DisplayApp />
                </Suspense>
              }
            />
          )}
          <Route element={<Layout />}>
            <Route index element={<HomePage />} />
            <Route path="events" element={<Navigate to="/" replace />} />
            <Route path="events/:id" element={<EventPage />} />
            <Route path="activities" element={<Navigate to="/" replace />} />
            {/* 任務收進點數商城的「任務」頁籤；舊書籤轉過去 */}
            <Route path="missions" element={<Navigate to="/shop?tab=missions" replace />} />
            {/* 簽到表：功能關閉時沒有這一頁 */}
            {config.data.features.stampCard && <Route path="stamps" element={<StampCardPage />} />}
            <Route path="challenges" element={<ChallengesPage />} />
            <Route path="challenges/:id" element={<ChallengeRanksPage />} />
            <Route path="challenges/:id/me" element={<ChallengeLogPage />} />
            <Route path="rankings" element={<RankingsPage kind="players" />} />
            <Route path="hall-of-fame" element={<HallOfFamePage />} />
            <Route path="hall-of-fame/:id" element={<HallOfFameEntryPage />} />
            <Route path="hall-of-fame/:id/:placement" element={<HallOfFameEntryPage />} />
            <Route path="players/:id" element={<PlayerPage />} />
            <Route path="teams" element={<RankingsPage kind="teams" />} />
            <Route path="teams/:id" element={<TeamPage />} />
            <Route path="titles" element={<TitlesPage />} />
            <Route path="shop" element={<ShopPage />} />
            <Route path="shop/claim" element={<ShopClaimPage />} />
            <Route path="vouchers" element={<VouchersPage />} />
            <Route path="account" element={<AccountPage />} />
            <Route path="developers" element={<DevelopersPage />} />
            <Route path="privacy" element={<PrivacyPage />} />
            <Route path="terms" element={<TermsPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AppProvider>
    </AvatarFrameProvider>
  );
}
