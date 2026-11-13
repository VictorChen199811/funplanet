import { BUILTIN_AVATAR_FRAMES, type AvatarFrameConfig } from '@funplanet/shared';
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';

const defaults: AvatarFrameConfig[] = BUILTIN_AVATAR_FRAMES.map((frame) => ({ ...frame, enabled: true, custom: false, updatedAt: null }));
const FrameContext = createContext({ frames: defaults, update: (_frame: AvatarFrameConfig) => {} });
export function AvatarFrameProvider({ frames, children }: { frames: AvatarFrameConfig[]; children: ReactNode }) {
  const [overrides, setOverrides] = useState<Record<string, AvatarFrameConfig>>({});
  const update = useCallback((frame: AvatarFrameConfig) => setOverrides((old) => ({ ...old, [frame.id]: frame })), []);
  const merged = Array.from(new Map([...frames, ...Object.values(overrides)].map((frame) => [frame.id, frame])).values());
  return <FrameContext.Provider value={{ frames: merged, update }}>{children}</FrameContext.Provider>;
}
export const useAvatarFrames = () => useContext(FrameContext);
export { resolveAvatarFrame } from '@funplanet/shared';
