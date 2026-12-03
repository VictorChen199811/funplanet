import type { TitleRef } from '@funplanet/shared';
import type { CSSProperties } from 'react';

interface TitleAppearance {
  /** 頭像框圖檔的說明 */
  label: string;
  color: string;
  ink: string;
  assetBase: string;
}

const TEAM = { color: '#9eb6ff', ink: '#304d9c' };
const ATTENDANCE = { color: '#7ddec0', ink: '#216b58' };
const PLACING = { color: '#e4c56a', ink: '#806016' };
const SILVER = { color: '#d5dee8', ink: '#536276' };
const BRONZE = { color: '#e7b08a', ink: '#874b2b' };
const BATTLE = { color: '#d2b8ff', ink: '#71419b' };
const NIGHT = { color: '#f77ee8', ink: '#8e1a7e' };
/** 賽季紀念稱號每季都有新的 id，共用同一組暱稱配色，沒有頭像框 */
const SEASON: TitleAppearance = { color: '#ffa66e', ink: '#a8460c', label: '', assetBase: '' };
/** 館主挑戰稱號由管理員替里程碑取名，id 跟著里程碑走，共用 ember 紅，沒有頭像框 */
const CHALLENGE: TitleAppearance = { color: '#ff4d6a', ink: '#b3123a', label: '', assetBase: '' };

/** Each stable title ID has its own generated transparent animation assets. */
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
  "team-points-50": { ...TEAM, label: "曲速雙翼・躍進箭光", assetBase: "/title-effects/team-points-50" },
  "team-points-100": { ...TEAM, label: "三核躍遷・重甲晶環", assetBase: "/title-effects/team-points-100" },
  "team-points-150": { ...TEAM, label: "六角反應爐・電漿爐心", assetBase: "/title-effects/team-points-150" },
  "streak-months-3": { ...ATTENDANCE, label: "三月同軌・穩定星環", assetBase: "/title-effects/streak-months-3" },
  "month-12": { ...ATTENDANCE, label: "月相冠冕・翡翠靈葉", assetBase: "/title-effects/month-12" },
  "podium-streak-2": { ...PLACING, label: "雙星連登・階上桂葉", assetBase: "/title-effects/podium-streak-2" },
  "all-finishes-1": { ...BATTLE, label: "四式徽印・全能星環", assetBase: "/title-effects/all-finishes-1" },
  "xtreme-25": { ...BATTLE, label: "四刃推進・極限雷冠", assetBase: "/title-effects/xtreme-25" },
  "burst-5": { ...BATTLE, label: "初裂雙晶・碎光星芒", assetBase: "/title-effects/burst-5" },
  "over-50": { ...BATTLE, label: "雙星飛逸・彗尾羽翼", assetBase: "/title-effects/over-50" },
  "spin-50": { ...BATTLE, label: "交錯旋環・七珠核心", assetBase: "/title-effects/spin-50" },
  "events-100": { ...ATTENDANCE, label: "雙藤纏環・翠葉行星", assetBase: "/title-effects/events-100" },
  "champion-25": { ...PLACING, label: "爆星核心・放射光芒", assetBase: "/title-effects/champion-25" },
  "xtreme-100": { ...BATTLE, label: "黑洞光環・吸積旋臂", assetBase: "/title-effects/xtreme-100" },
  "runner-up-10": { ...SILVER, label: "雙月銀弧・並蒂星芒", assetBase: "/title-effects/runner-up-10" },
  "runner-up-25": { ...SILVER, label: "無冕銀翼・滿月星冠", assetBase: "/title-effects/runner-up-25" },
  "third-10": { ...BRONZE, label: "銅甲六角・雙翼銅葉", assetBase: "/title-effects/third-10" },
  "third-25": { ...BRONZE, label: "傳說銅翼・三星銅冠", assetBase: "/title-effects/third-25" },
  "night-1": { ...NIGHT, label: "新月單環・四角星芒", assetBase: "/title-effects/night-1" },
  "night-10": { ...NIGHT, label: "雙月星核・夜翼環", assetBase: "/title-effects/night-10" },
  "night-30": { ...NIGHT, label: "狂翼荊冠・紫晶星刺", assetBase: "/title-effects/night-30" },
  "night-50": { ...NIGHT, label: "破曉日冕・晨光羽翼", assetBase: "/title-effects/night-50" },
  "night-champion-5": { ...NIGHT, label: "金月王冠・永夜雙翼", assetBase: "/title-effects/night-champion-5" }
};

export function titleAppearance(title?: TitleRef | null) {
  if (!title) return undefined;
  if (Object.hasOwn(TITLE_APPEARANCES, title.id)) return TITLE_APPEARANCES[title.id];
  if (!('category' in title)) return undefined;
  return title.category === 'season' ? SEASON : title.category === 'challenge' ? CHALLENGE : undefined;
}

export function appearanceStyle(appearance: { color: string; ink: string }): CSSProperties {
  return { '--identity-color': appearance.color, '--identity-ink': appearance.ink } as CSSProperties;
}
