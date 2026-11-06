import type { StaffMe, StaffRole } from '@funplanet/shared';
import { createContext, useContext } from 'react';

const RANK: Record<StaffRole, number> = { referee: 0, staff: 1, admin: 2 };

export const atLeast = (me: StaffMe, role: StaffRole) => RANK[me.role] >= RANK[role];

interface StaffState {
  me: StaffMe;
  setMe: (me: StaffMe | null) => void;
}

export const StaffContext = createContext<StaffState | null>(null);

export function useStaff(): StaffState & { can: (role: StaffRole) => boolean } {
  const value = useContext(StaffContext);
  if (!value) throw new Error('useStaff 必須在工作人員頁面內使用');
  return { ...value, can: (role) => atLeast(value.me, role) };
}
