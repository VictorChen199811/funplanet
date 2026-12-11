// ============================================================================
// Color Themes + Effect Presets（與 tokens.css 同步）
// 每個 Finish 只需要改主題與強度，節奏語言保持一致。
// ============================================================================

export const THEMES = {
  ion:      { name: "Ion Blue",        core: "#2f8cff", hi: "#d4ecff", mid: "#1662e0", lo: "#0a2766", deep: "#020a1f", spark: [150, 205, 255] },
  aurora:   { name: "Aurora Green",    core: "#29f0a0", hi: "#d2ffec", mid: "#0fbf7c", lo: "#03513a", deep: "#011a12", spark: [170, 255, 215] },
  nebula:   { name: "Nebula Purple",   core: "#9d5cff", hi: "#eadcff", mid: "#7330f0", lo: "#2a0b66", deep: "#0c021f", spark: [215, 180, 255] },
  stellar:  { name: "Stellar Gold",    core: "#ffbe2e", hi: "#fff3c8", mid: "#f59a0c", lo: "#6a3500", deep: "#1e0f00", spark: [255, 214, 130] },
  titanium: { name: "Titanium Silver", core: "#c3ccd7", hi: "#ffffff", mid: "#8d98a8", lo: "#39414d", deep: "#0c0f13", spark: [230, 236, 245] },
};

/** 打擊強度等級：控制 hit stop、震動、衝擊波與碎片數量。數字越大越重。 */
export const IMPACT = {
  light:   { hitStop: 4 / 60, shake: 10, shakeDecay: 10, rings: 1, sparks: 70,  shards: 0,  flashFrames: 1 },
  medium:  { hitStop: 6 / 60, shake: 18, shakeDecay: 8,  rings: 2, sparks: 120, shards: 14, flashFrames: 2 },
  heavy:   { hitStop: 8 / 60, shake: 28, shakeDecay: 6.5, rings: 2, sparks: 180, shards: 26, flashFrames: 3 },
  ultimate:{ hitStop: 9 / 60, shake: 34, shakeDecay: 5.5, rings: 3, sparks: 240, shards: 34, flashFrames: 3 },
};

/** 共用時間語言（秒）。所有 Finish 依此節拍，確保同一品牌節奏。 */
export const RHYTHM = {
  slamIn: 0.11,      // 主標撞入
  slamSettle: 0.22,  // 彈簧回穩
  plateWipe: 0.18,   // 金屬板滑入
  stagger: 1 / 60,   // 逐字間隔一格
  sheen: 0.55,       // 金屬掃光
  exit: 0.32,        // 退場（比進場短 40–50%）
};

export const PRESETS = {
  sparks: {
    rail:    { speed: [6, 16], drag: 3.2, gravity: 9, life: [0.18, 0.42], width: [1.2, 2.6], streak: 0.028 },
    impact:  { speed: [14, 38], drag: 4.5, gravity: 7, life: [0.22, 0.6], width: [1.4, 3.4], streak: 0.022 },
    ember:   { speed: [0.8, 3.2], drag: 1.4, gravity: -0.6, life: [0.8, 1.6], width: [1.2, 2.2], streak: 0.06 },
  },
  shockwave: {
    primary:   { r0: 30, r1: 980, dur: 0.42, width0: 46, width1: 1.5, squash: 0.36 },
    secondary: { r0: 20, r1: 620, dur: 0.5, width0: 22, width1: 1, squash: 0.36 },
  },
};
