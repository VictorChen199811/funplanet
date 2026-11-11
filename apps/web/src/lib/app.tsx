import { useAvatarFrames } from '../components/avatarFrameConfig';
import type { Member, PublicConfig } from '@funplanet/shared';
import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { useResource } from './hooks';

interface AppState {
  config: PublicConfig;
  member: Member | null;
  memberLoading: boolean;
  setMember: (m: Member | null) => void;
  reloadMember: () => Promise<void>;
}

const AppContext = createContext<AppState | null>(null);

export function AppProvider({ config, children }: { config: PublicConfig; children: ReactNode }) {
  const me = useResource<Member | null>('/members/me');
  const member = me.data ?? null;
  const { update } = useAvatarFrames();
  useEffect(() => { member?.avatarFrames.forEach(update); }, [member, update]);
  const setData = me.setData;
  const setMember = useCallback((m: Member | null) => setData(m), [setData]);

  const value = useMemo<AppState>(
    () => ({ config, member, memberLoading: me.loading, setMember, reloadMember: me.reload }),
    [config, member, me.loading, setMember, me.reload],
  );
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppState {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp 必須在 AppProvider 內使用');
  return value;
}
