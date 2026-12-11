import type { DisplayRankChange } from '@funplanet/shared';

/** Studio 與後台預覽用的範例資料；不會寫進資料庫 */
export const SAMPLE_RANKS: DisplayRankChange[] = [
  { userId: 1, name: '阿光', teamName: '軌道貓', avatarUrl: null, before: 3, after: 1, beforePoints: 18, afterPoints: 27 },
  { userId: 2, name: '小智', teamName: '近日點', avatarUrl: null, before: 1, after: 2, beforePoints: 24, afterPoints: 24 },
  { userId: 3, name: '奶茶', teamName: null, avatarUrl: null, before: 2, after: 3, beforePoints: 20, afterPoints: 22 },
  { userId: 4, name: 'Mika', teamName: '近日點', avatarUrl: null, before: 4, after: 4, beforePoints: 15, afterPoints: 17 },
  { userId: 5, name: '老K', teamName: null, avatarUrl: null, before: null, after: 5, beforePoints: 6, afterPoints: 14 },
  { userId: 6, name: '豆花', teamName: '軌道貓', avatarUrl: null, before: 5, after: null, beforePoints: 12, afterPoints: 12 },
];

export const SAMPLE_PLAYER = { name: '範例選手', avatarUrl: null } as const;
