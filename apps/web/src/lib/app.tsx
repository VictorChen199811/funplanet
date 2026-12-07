import { useAvatarFrames } from '../components/avatarFrameConfig';
import type { Household, Member, PublicConfig } from '@funplanet/shared';
import { post } from './api';
import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { useResource } from './hooks';

interface AppState {
  config: PublicConfig;
  /** 重新讀取網站設定（例如切換功能開關後） */
  reloadConfig: () => Promise<void>;
  member: Member | null;
  memberLoading: boolean;
  setMember: (m: Member | null) => void;
  reloadMember: () => Promise<void>;
  /** 登入者與他管理的小孩；未登入時為 null */
  household: Household | null;
  reloadHousehold: () => Promise<void>;
  /** 切換操作身分後整頁重新載入，避免其他頁面留著前一個身分的資料 */
  switchProfile: (userId: number) => Promise<void>;
}

const AppContext = createContext<AppState | null>(null);

export function AppProvider({ config, reloadConfig, children }: { config: PublicConfig; reloadConfig: () => Promise<void>; children: ReactNode }) {
  const me = useResource<Member | null>('/members/me');
  const member = me.data ?? null;
  const { update } = useAvatarFrames();
  useEffect(() => { member?.avatarFrames.forEach(update); }, [member, update]);
  const setData = me.setData;
  const setMember = useCallback((m: Member | null) => setData(m), [setData]);
  const home = useResource<Household>(member ? '/members/me/household' : null);
  const household = member ? (home.data ?? null) : null;
  const switchProfile = useCallback(async (userId: number) => {
    await post<Member>('/members/me/switch', { userId });
    window.location.reload();
  }, []);

  const value = useMemo<AppState>(
    () => ({ config, reloadConfig, member, memberLoading: me.loading, setMember, reloadMember: me.reload, household, reloadHousehold: home.reload, switchProfile }),
    [config, reloadConfig, member, me.loading, setMember, me.reload, household, home.reload, switchProfile],
  );
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppState {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp 必須在 AppProvider 內使用');
  return value;
}
