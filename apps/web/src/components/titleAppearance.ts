import type { TitleRef } from '@funplanet/shared';
import type { CSSProperties } from 'react';

interface TitleAppearance {
  /** 頭像框圖檔的說明；還沒有專屬頭像框的稱號不填 */
  label?: string;
  color: string;
  ink: string;
  assetBase?: string;
}

const TEAM = { color: '#9eb6ff', ink: '#304d9c' };
const ATTENDANCE = { color: '#7ddec0', ink: '#216b58' };
const PLACING = { color: '#e4c56a', ink: '#806016' };
const BATTLE = { color: '#d2b8ff', ink: '#71419b' };

/** Each stable title ID has its own generated transparent animation assets.
 *  The later titles only have a nickname colour until their avatar frame art is made. */
export const TITLE_APPEARANCES: Readonly<Record<string, TitleAppearance>> = {
  "captain": {
    "label": "艦橋徽翼・領航星芒",
    "color": "#9eb6ff",
    "ink": "#304d9c",
    "assetBase": "/title-effects/captain"
  },
  "team-points-5": {
    "label": "雙翼推進・尾焰流線",
    "color": "#9eb6ff",
    "ink": "#304d9c",
    "assetBase": "/title-effects/team-points-5"
  },
  "team-points-10": {
    "label": "三重引擎・加速光束",
    "color": "#9eb6ff",
    "ink": "#304d9c",
    "assetBase": "/title-effects/team-points-10"
  },
  "team-points-15": {
    "label": "引力雙環・核心脈動",
    "color": "#9eb6ff",
    "ink": "#304d9c",
    "assetBase": "/title-effects/team-points-15"
  },
  "events-1": {
    "label": "著陸座標・地平線",
    "color": "#7ddec0",
    "ink": "#216b58",
    "assetBase": "/title-effects/events-1"
  },
  "events-10": {
    "label": "道館艙門・訊號刻度",
    "color": "#7ddec0",
    "ink": "#216b58",
    "assetBase": "/title-effects/events-10"
  },
  "events-30": {
    "label": "居民星環・環行弧光",
    "color": "#7ddec0",
    "ink": "#216b58",
    "assetBase": "/title-effects/events-30"
  },
  "events-50": {
    "label": "古老星冠・極光流彩",
    "color": "#7ddec0",
    "ink": "#216b58",
    "assetBase": "/title-effects/events-50"
  },
  "month-8": {
    "label": "八相月軌・週期光點",
    "color": "#7ddec0",
    "ink": "#216b58",
    "assetBase": "/title-effects/month-8"
  },
  "podium-1": {
    "label": "初登階台・一階金線",
    "color": "#e4c56a",
    "ink": "#806016",
    "assetBase": "/title-effects/podium-1"
  },
  "podium-5": {
    "label": "新芽桂冠・雙葉金線",
    "color": "#e4c56a",
    "ink": "#806016",
    "assetBase": "/title-effects/podium-5"
  },
  "podium-10": {
    "label": "完整桂冠・榮耀葉脈",
    "color": "#e4c56a",
    "ink": "#806016",
    "assetBase": "/title-effects/podium-10"
  },
  "podium-20": {
    "label": "殿堂星冠・金色天幕",
    "color": "#e4c56a",
    "ink": "#806016",
    "assetBase": "/title-effects/podium-20"
  },
  "champion-1": {
    "label": "初冠單星・新芽桂葉",
    "color": "#e4c56a",
    "ink": "#806016",
    "assetBase": "/title-effects/champion-1"
  },
  "champion-3": {
    "label": "三星收藏・延伸桂葉",
    "color": "#e4c56a",
    "ink": "#806016",
    "assetBase": "/title-effects/champion-3"
  },
  "champion-10": {
    "label": "恆星加冕・完整桂冠",
    "color": "#e4c56a",
    "ink": "#806016",
    "assetBase": "/title-effects/champion-10"
  },
  "runner-up-3": {
    "label": "銀月摘星・月弧微光",
    "color": "#d5dee8",
    "ink": "#536276",
    "assetBase": "/title-effects/runner-up-3"
  },
  "third-3": {
    "label": "銅鑄六角・三枚銅印",
    "color": "#e7b08a",
    "ink": "#874b2b",
    "assetBase": "/title-effects/third-3"
  },
  "xtreme-10": {
    "label": "極限軌道・疾速雙線",
    "color": "#d2b8ff",
    "ink": "#71419b",
    "assetBase": "/title-effects/xtreme-10"
  },
  "xtreme-50": {
    "label": "王者電弧・極限電光",
    "color": "#d2b8ff",
    "ink": "#71419b",
    "assetBase": "/title-effects/xtreme-50"
  },
  "burst-20": {
    "label": "爆裂晶片・碎光切面",
    "color": "#d2b8ff",
    "ink": "#71419b",
    "assetBase": "/title-effects/burst-20"
  },
  "over-20": {
    "label": "擊飛彗尾・上揚流星",
    "color": "#d2b8ff",
    "ink": "#71419b",
    "assetBase": "/title-effects/over-20"
  },
  "spin-20": {
    "label": "持久旋環・無盡迴圈",
    "color": "#d2b8ff",
    "ink": "#71419b",
    "assetBase": "/title-effects/spin-20"
  },
  "team-points-50": TEAM,
  "team-points-100": TEAM,
  "team-points-150": TEAM,
  "streak-months-3": ATTENDANCE,
  "month-12": ATTENDANCE,
  "podium-streak-2": PLACING,
  "all-finishes-1": BATTLE,
  "xtreme-25": BATTLE,
  "burst-5": BATTLE,
  "over-50": BATTLE,
  "spin-50": BATTLE
};

export function titleAppearance(title?: TitleRef | null) {
  return title && Object.hasOwn(TITLE_APPEARANCES, title.id) ? TITLE_APPEARANCES[title.id] : undefined;
}

export function appearanceStyle(appearance: { color: string; ink: string }): CSSProperties {
  return { '--identity-color': appearance.color, '--identity-ink': appearance.ink } as CSSProperties;
}
