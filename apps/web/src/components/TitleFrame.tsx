import type { TitleRef } from '@funplanet/shared';
import { AvatarFrame } from './AvatarFrame';
import { resolveAvatarFrame, useAvatarFrames } from './avatarFrameConfig';

export function TitleFrame({ title, animated = true }: { title: TitleRef; animated?: boolean }) {
  const { frames } = useAvatarFrames();
  const frame = resolveAvatarFrame(frames, undefined, title.id);
  return frame ? <AvatarFrame frame={frame} animated={animated} titleId={title.id} /> : null;
}
