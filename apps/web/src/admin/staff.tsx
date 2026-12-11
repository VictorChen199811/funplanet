import { canCheckInPlayers, canViewDashboard, type FeatureFlags, type StaffMe, type StaffRole } from '@funplanet/shared';
import { createContext, useContext } from 'react';
import { useApp } from '../lib/app';

const RANK: Record<StaffRole, number> = { keeper: -1, referee: 0, staff: 1, admin: 2 };

export const atLeast = (me: StaffMe, role: StaffRole) => RANK[me.role] >= RANK[role];

interface StaffState {
  me: StaffMe;
  setMe: (me: StaffMe | null) => void;
}

export const StaffContext = createContext<StaffState | null>(null);

export function useStaff(): StaffState & { can: (role: StaffRole) => boolean; canCheckIn: boolean } {
  const value = useContext(StaffContext);
  if (!value) throw new Error('useStaff 必須在工作人員頁面內使用');
  // 裁判要管理員開放才能幫選手報到
  return { ...value, can: (role) => atLeast(value.me, role), canCheckIn: canCheckInPlayers(value.me) };
}

/**
 * 站長在後台不受功能開關限制：功能關閉時仍看得到、可以先設定；其他帳號（包含其他管理員）照開關。
 * 站長以其他身分檢視時，me 是被檢視的帳號，所以也照開關。前台會員與投屏照開關本身。
 */
export function staffSees(features: FeatureFlags, me: StaffMe | null | undefined): FeatureFlags {
  if (!me || !canViewDashboard(me)) return features;
  return Object.fromEntries(Object.keys(features).map((key) => [key, true])) as FeatureFlags;
}

/** 後台頁面用的功能開關（套用 staffSees） */
export function useStaffFeatures(): FeatureFlags {
  const { me } = useStaff();
  return staffSees(useApp().config.features, me);
}
