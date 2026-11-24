export interface AvatarFrameDefinition {
  id: string;
  name: string;
  kind: 'title' | 'team' | 'custom';
  staticUrl: string;
  animatedUrl: string | null;
}

export interface AvatarFrameConfig extends AvatarFrameDefinition {
  enabled: boolean;
  custom: boolean;
  updatedAt: string | null;
}

/** Stable IDs shared by the API and every avatar surface. */
export const BUILTIN_AVATAR_FRAMES: readonly AvatarFrameDefinition[] = [
  {
    "id": "captain",
    "name": "艦長",
    "kind": "title",
    "staticUrl": "/title-effects/captain/frame.png",
    "animatedUrl": "/title-effects/captain/frame.gif"
  },
  {
    "id": "team-points-5",
    "name": "戰隊推進器",
    "kind": "title",
    "staticUrl": "/title-effects/team-points-5/frame.png",
    "animatedUrl": "/title-effects/team-points-5/frame.gif"
  },
  {
    "id": "team-points-10",
    "name": "戰隊主引擎",
    "kind": "title",
    "staticUrl": "/title-effects/team-points-10/frame.png",
    "animatedUrl": "/title-effects/team-points-10/frame.gif"
  },
  {
    "id": "team-points-15",
    "name": "戰隊引力核心",
    "kind": "title",
    "staticUrl": "/title-effects/team-points-15/frame.png",
    "animatedUrl": "/title-effects/team-points-15/frame.gif"
  },
  {
    "id": "events-1",
    "name": "初次著陸",
    "kind": "title",
    "staticUrl": "/title-effects/events-1/frame.png",
    "animatedUrl": "/title-effects/events-1/frame.gif"
  },
  {
    "id": "events-10",
    "name": "道館常客",
    "kind": "title",
    "staticUrl": "/title-effects/events-10/frame.png",
    "animatedUrl": "/title-effects/events-10/frame.gif"
  },
  {
    "id": "events-30",
    "name": "星球居民",
    "kind": "title",
    "staticUrl": "/title-effects/events-30/frame.png",
    "animatedUrl": "/title-effects/events-30/frame.gif"
  },
  {
    "id": "events-50",
    "name": "星球原住民",
    "kind": "title",
    "staticUrl": "/title-effects/events-50/frame.png",
    "animatedUrl": "/title-effects/events-50/frame.gif"
  },
  {
    "id": "month-8",
    "name": "這個月住在道館",
    "kind": "title",
    "staticUrl": "/title-effects/month-8/frame.png",
    "animatedUrl": "/title-effects/month-8/frame.gif"
  },
  {
    "id": "podium-1",
    "name": "初登頒獎台",
    "kind": "title",
    "staticUrl": "/title-effects/podium-1/frame.png",
    "animatedUrl": "/title-effects/podium-1/frame.gif"
  },
  {
    "id": "podium-5",
    "name": "頒獎台熟面孔",
    "kind": "title",
    "staticUrl": "/title-effects/podium-5/frame.png",
    "animatedUrl": "/title-effects/podium-5/frame.gif"
  },
  {
    "id": "podium-10",
    "name": "頒獎台常駐",
    "kind": "title",
    "staticUrl": "/title-effects/podium-10/frame.png",
    "animatedUrl": "/title-effects/podium-10/frame.gif"
  },
  {
    "id": "podium-20",
    "name": "頒獎台是我家",
    "kind": "title",
    "staticUrl": "/title-effects/podium-20/frame.png",
    "animatedUrl": "/title-effects/podium-20/frame.gif"
  },
  {
    "id": "champion-1",
    "name": "第一座獎盃",
    "kind": "title",
    "staticUrl": "/title-effects/champion-1/frame.png",
    "animatedUrl": "/title-effects/champion-1/frame.gif"
  },
  {
    "id": "champion-3",
    "name": "金牌收藏家",
    "kind": "title",
    "staticUrl": "/title-effects/champion-3/frame.png",
    "animatedUrl": "/title-effects/champion-3/frame.gif"
  },
  {
    "id": "champion-10",
    "name": "恆星",
    "kind": "title",
    "staticUrl": "/title-effects/champion-10/frame.png",
    "animatedUrl": "/title-effects/champion-10/frame.gif"
  },
  {
    "id": "runner-up-3",
    "name": "差一步摘星",
    "kind": "title",
    "staticUrl": "/title-effects/runner-up-3/frame.png",
    "animatedUrl": "/title-effects/runner-up-3/frame.gif"
  },
  {
    "id": "third-3",
    "name": "老銅學",
    "kind": "title",
    "staticUrl": "/title-effects/third-3/frame.png",
    "animatedUrl": "/title-effects/third-3/frame.gif"
  },
  {
    "id": "xtreme-10",
    "name": "極限衝刺",
    "kind": "title",
    "staticUrl": "/title-effects/xtreme-10/frame.png",
    "animatedUrl": "/title-effects/xtreme-10/frame.gif"
  },
  {
    "id": "xtreme-50",
    "name": "極限之王",
    "kind": "title",
    "staticUrl": "/title-effects/xtreme-50/frame.png",
    "animatedUrl": "/title-effects/xtreme-50/frame.gif"
  },
  {
    "id": "burst-20",
    "name": "爆裂專家",
    "kind": "title",
    "staticUrl": "/title-effects/burst-20/frame.png",
    "animatedUrl": "/title-effects/burst-20/frame.gif"
  },
  {
    "id": "over-20",
    "name": "擊飛專家",
    "kind": "title",
    "staticUrl": "/title-effects/over-20/frame.png",
    "animatedUrl": "/title-effects/over-20/frame.gif"
  },
  {
    "id": "spin-20",
    "name": "轉到最後",
    "kind": "title",
    "staticUrl": "/title-effects/spin-20/frame.png",
    "animatedUrl": "/title-effects/spin-20/frame.gif"
  },
  {
    "id": "team-points-50",
    "name": "戰隊曲速引擎",
    "kind": "title",
    "staticUrl": "/title-effects/team-points-50/frame.png",
    "animatedUrl": "/title-effects/team-points-50/frame.gif"
  },
  {
    "id": "team-points-100",
    "name": "戰隊躍遷核心",
    "kind": "title",
    "staticUrl": "/title-effects/team-points-100/frame.png",
    "animatedUrl": "/title-effects/team-points-100/frame.gif"
  },
  {
    "id": "team-points-150",
    "name": "戰隊永恆動力爐",
    "kind": "title",
    "staticUrl": "/title-effects/team-points-150/frame.png",
    "animatedUrl": "/title-effects/team-points-150/frame.gif"
  },
  {
    "id": "streak-months-3",
    "name": "穩定軌道",
    "kind": "title",
    "staticUrl": "/title-effects/streak-months-3/frame.png",
    "animatedUrl": "/title-effects/streak-months-3/frame.gif"
  },
  {
    "id": "month-12",
    "name": "道館地縛靈",
    "kind": "title",
    "staticUrl": "/title-effects/month-12/frame.png",
    "animatedUrl": "/title-effects/month-12/frame.gif"
  },
  {
    "id": "podium-streak-2",
    "name": "連續登台",
    "kind": "title",
    "staticUrl": "/title-effects/podium-streak-2/frame.png",
    "animatedUrl": "/title-effects/podium-streak-2/frame.gif"
  },
  {
    "id": "all-finishes-1",
    "name": "全能選手",
    "kind": "title",
    "staticUrl": "/title-effects/all-finishes-1/frame.png",
    "animatedUrl": "/title-effects/all-finishes-1/frame.gif"
  },
  {
    "id": "xtreme-25",
    "name": "極限推進",
    "kind": "title",
    "staticUrl": "/title-effects/xtreme-25/frame.png",
    "animatedUrl": "/title-effects/xtreme-25/frame.gif"
  },
  {
    "id": "burst-5",
    "name": "第一次爆裂",
    "kind": "title",
    "staticUrl": "/title-effects/burst-5/frame.png",
    "animatedUrl": "/title-effects/burst-5/frame.gif"
  },
  {
    "id": "over-50",
    "name": "場外送客",
    "kind": "title",
    "staticUrl": "/title-effects/over-50/frame.png",
    "animatedUrl": "/title-effects/over-50/frame.gif"
  },
  {
    "id": "spin-50",
    "name": "陀螺儀",
    "kind": "title",
    "staticUrl": "/title-effects/spin-50/frame.png",
    "animatedUrl": "/title-effects/spin-50/frame.gif"
  },
  {
    "id": "events-100",
    "name": "星球之魂",
    "kind": "title",
    "staticUrl": "/title-effects/events-100/frame.png",
    "animatedUrl": "/title-effects/events-100/frame.gif"
  },
  {
    "id": "champion-25",
    "name": "超新星",
    "kind": "title",
    "staticUrl": "/title-effects/champion-25/frame.png",
    "animatedUrl": "/title-effects/champion-25/frame.gif"
  },
  {
    "id": "xtreme-100",
    "name": "極限奇點",
    "kind": "title",
    "staticUrl": "/title-effects/xtreme-100/frame.png",
    "animatedUrl": "/title-effects/xtreme-100/frame.gif"
  },
  {
    "id": "runner-up-10",
    "name": "永遠的銀月",
    "kind": "title",
    "staticUrl": "/title-effects/runner-up-10/frame.png",
    "animatedUrl": "/title-effects/runner-up-10/frame.gif"
  },
  {
    "id": "runner-up-25",
    "name": "無冕之月",
    "kind": "title",
    "staticUrl": "/title-effects/runner-up-25/frame.png",
    "animatedUrl": "/title-effects/runner-up-25/frame.gif"
  },
  {
    "id": "third-10",
    "name": "銅牆鐵壁",
    "kind": "title",
    "staticUrl": "/title-effects/third-10/frame.png",
    "animatedUrl": "/title-effects/third-10/frame.gif"
  },
  {
    "id": "third-25",
    "name": "青銅傳說",
    "kind": "title",
    "staticUrl": "/title-effects/third-25/frame.png",
    "animatedUrl": "/title-effects/third-25/frame.gif"
  },
  {
    "id": "team-rank-1",
    "name": "冠軍金框",
    "kind": "team",
    "staticUrl": "/team-frames/gold/frame.png",
    "animatedUrl": "/team-frames/gold/frame.gif"
  },
  {
    "id": "team-rank-2",
    "name": "亞軍銀框",
    "kind": "team",
    "staticUrl": "/team-frames/silver/frame.png",
    "animatedUrl": "/team-frames/silver/frame.gif"
  },
  {
    "id": "team-rank-3",
    "name": "季軍銅框",
    "kind": "team",
    "staticUrl": "/team-frames/bronze/frame.png",
    "animatedUrl": "/team-frames/bronze/frame.gif"
  }
];

export function resolveAvatarFrame(frames: readonly AvatarFrameConfig[], preferredId?: string, titleId?: string) {
  return frames.find((frame) => frame.id === preferredId && frame.enabled)
    ?? frames.find((frame) => frame.id === titleId && frame.enabled);
}

export interface AvatarFrameRecipient {
  userId: number;
  memberNo: string;
  displayName: string;
  grantedAt: string;
}
