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
import { MissionsPage } from './pages/Missions';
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
import { VouchersPage } from './pages/Vouchers';
import { ShopClaimPage } from './pages/ShopClaim';
import { TitlesPage } from './pages/Titles';
import styles from './App.module.css';

const AdminApp = lazy(() => import('./admin/AdminApp'));
// 館主挑戰畫面草圖，只在開發環境掛路由
const mock = (name: 'ChallengeListMock' | 'ChallengeRanksMock' | 'ChallengeLogMock' | 'PlayerChallengesMock') =>
  lazy(() => import('./mockups/ChallengesMock').then((m) => ({ default: m[name] })));
const ChallengeListMock = mock('ChallengeListMock');
const ChallengeRanksMock = mock('ChallengeRanksMock');
const ChallengeLogMock = mock('ChallengeLogMock');
const PlayerChallengesMock = mock('PlayerChallengesMock');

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
    <AppProvider config={config.data}>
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
          <Route element={<Layout />}>
            <Route index element={<HomePage />} />
            <Route path="events" element={<Navigate to="/" replace />} />
            <Route path="events/:id" element={<EventPage />} />
            <Route path="activities" element={<Navigate to="/" replace />} />
            <Route path="missions" element={<MissionsPage />} />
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
            {import.meta.env.DEV && (
              <>
                <Route path="mock/challenges" element={<Suspense><ChallengeListMock /></Suspense>} />
                <Route path="mock/challenges/:id" element={<Suspense><ChallengeRanksMock /></Suspense>} />
                <Route path="mock/challenges/:id/me" element={<Suspense><ChallengeLogMock /></Suspense>} />
                <Route path="mock/player-challenges" element={<Suspense><PlayerChallengesMock /></Suspense>} />
              </>
            )}
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AppProvider>
    </AvatarFrameProvider>
  );
}
