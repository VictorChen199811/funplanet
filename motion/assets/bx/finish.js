// ============================================================================
// Finish 引擎（純文字版）：撞擊、定格、震動、衝擊波全部由主標文字驅動。
//
// 共用時間結構：
//   0 → TI      蓄力：各 Finish 的招牌預備動作（斬痕、離子環、縱深推進、試探擊）
//   TI          主標最後一個字落地 = 撞擊。第 1 格白閃、接著反相衝擊格、銳利定格
//   REL=TI+HS   釋放：方向性震動、衝擊波、火花 / 碎片、底板砸入、後座力彈簧
//   REL+0.12…   FINISH、得分牌、資訊層、比分條、計分器翻轉
//   DUR-0.58    退場（比進場短、一次乾淨的動作）
// ============================================================================
import { getVars, applyBackgroundMode, registerComposition, makeTimeWarp, cameraShake,
         clamp, lerp, range, ease, hash01, splitChars, fitText, loadImage, buildReady } from "./core.js";
import { THEMES, IMPACT, RHYTHM, PRESETS } from "./presets.js";
import { FX2D } from "./fx2d.js";
import { SVGFX } from "./svgfx.js";

export const FINISH_DEFAULT_VARS = {
  winnerName: "KAITO SHIN", opponentName: "LEON VALE",
  scoreBefore: 1, scoreAfter: 4, opponentScore: 2, points: 3,
  matchLabel: "MATCH 07 · GRAND FINAL", eventName: "BX OPEN SERIES 2026",
  eventLogo: "", transparent: false,
};

// 粒子座標：1 單位 = 100 px，y 朝上（讓重力方向自然）
const U = 100;
const project = (x, y) => ({ x: x * U, y: -y * U, s: U });
const at = (sx, sy, z = 0) => [sx / U, -sy / U, z];

// ---------------------------------------------------------------------------
// 招牌動作：每個 Finish 只差在這裡
// ---------------------------------------------------------------------------
const SIGNATURES = {
  // 金：從左側高速衝入的斬擊，字由左往右砸進來；釋放後長斜斬 + 右緣極限區閃光
  xtreme: {
    TI: 0.62, slam: 0.12, dir: [1, 0.25],
    charFrom: (i, n) => ({ x: -320 - i * 34, scale: 1.7, filter: "blur(18px)", opacity: 0 }),
    build({ svg, fx, C, TI, REL, theme, IMP, HS }) {
      const y = C.y + 10;
      svg.slash({ at: TI - 0.34, dur: 0.4, useReal: true, width: 34, hold: 0.45, from: () => ({ x: -200, y: y + 30 }), to: () => ({ x: C.x, y }) })
         .focusLines({ at: TI, dur: HS + 0.06, center: () => C, count: 72, seed: 31, inner: 330, outer: 1800, color: theme.hi })
         .shockwave({ at: REL, dur: 0.46, useReal: true, center: () => ({ x: C.x, y: C.y + 120 }), r0: 60, r1: 1250, width0: 56, width1: 1.5, squash: 0.3 })
         .shockwave({ at: REL + 0.07, dur: 0.56, useReal: true, center: () => ({ x: C.x, y: C.y + 120 }), r0: 30, r1: 800, width0: 20, width1: 1, squash: 0.3, color: theme.hi })
         .slash({ at: REL, dur: 0.26, useReal: true, width: 16, hold: 0.32, from: () => ({ x: C.x - 1300, y: C.y + 620 }), to: () => ({ x: C.x + 1200, y: C.y - 560 }) });
      // 衝刺時沿斬痕噴出的火花（向後、向上）
      fx.sparks({ at: TI - 0.3, span: 0.28, count: 120, origin: (b) => at(lerp(-80, C.x, range(b, TI - 0.3, TI)), y + 24), dir: [-1, 0.6, 0.3], spread: 0.6, preset: PRESETS.sparks.rail, seed: 101, speedMul: 1.6 })
        .sparks({ at: TI, span: 0.012, count: IMP.sparks, origin: at(C.x + 260, C.y), dir: [1, 0.45, 0.2], spread: 1.0, preset: PRESETS.sparks.impact, seed: 104, speedMul: 1.5 })
        .sparks({ at: TI, span: 0.02, count: 90, origin: at(C.x, C.y), dir: [-0.5, 1, 0.3], spread: 0.9, preset: PRESETS.sparks.impact, seed: 105, speedMul: 0.9 })
        .shards({ at: TI, count: IMP.shards, origin: at(C.x + 300, C.y), dir: [1, 0.5, 0.3], spread: 0.8, speed: [8, 26], size: [6, 18], drag: 1.3, gravity: 16, seed: 106,
          colors: { face: theme.hi, edge: "#ffffff", dark: theme.deep } })
        .sparks({ at: TI + 0.1, span: 1.3, count: 54, origin: (b) => at(C.x + (hash01(Math.floor(b * 997), 9) - 0.5) * 900, C.y + 160), dir: [0.2, 1, 0], spread: 0.9, preset: PRESETS.sparks.ember, seed: 108, alpha: 0.7 })
        .flash({ at: TI, dur: 0.3, origin: at(C.x, C.y), radius: 520, streak: 1500, streakAngle: -0.04, color: theme.spark });
      // 極限區：0.3 秒後右緣的第二次閃光
      const zone = TI + 0.3;
      fx.sparks({ at: zone, span: 0.02, count: 100, origin: at(1880, C.y - 40), dir: [-0.6, 1, 0], spread: 0.9, preset: PRESETS.sparks.impact, seed: 109, speedMul: 1.1 })
        .flash({ at: zone, dur: 0.26, origin: at(1880, C.y - 40), radius: 320, streak: 760, streakAngle: Math.PI / 2, color: theme.spark });
      return [{ at: zone + HS, amp: 10, rot: 0.3, decay: 9, freq: 24, seed: 13, dir: [1, -0.4] }];
    },
  },

  // 藍：三道離子環在字外圍旋轉、減速、收束，字以 Y 軸翻轉落定；釋放後環化成衝擊波，定場時慢轉
  spin: {
    TI: 0.72, slam: 0.16, dir: [1, 0.1],
    charFrom: (i, n) => ({ rotationY: -110, scale: 1.35, filter: "blur(10px)", opacity: 0, transformPerspective: 900 }),
    build({ svg, fx, C, TI, REL, DUR, theme, IMP, HS }) {
      const NS = "http://www.w3.org/2000/svg";
      const g = document.createElementNS(NS, "g"); svg.svg.appendChild(g);
      const arcs = [0, 1, 2].map((i) => {
        const p = document.createElementNS(NS, "path");
        p.setAttribute("fill", "none"); p.setAttribute("stroke", i === 0 ? "#ffffff" : theme.core); p.setAttribute("stroke-linecap", "round");
        g.appendChild(p); return p;
      });
      // 角度 = ∫ω dt，ω 指數衰減（像陀螺失速）；半徑收束到字上
      const angle = (t) => (14 / 2.2) * (1 - Math.exp(-2.2 * t));
      svg.custom((t) => {
        const pre = 1 - range(t, TI - 0.04, TI);
        const post = range(t, REL + 0.2, REL + 0.5) * (1 - range(t, DUR - 0.6, DUR - 0.35));
        const vis = Math.max(clamp(range(t, 0, 0.15)) * pre, post * 0.8);
        g.setAttribute("opacity", vis);
        if (vis <= 0) return;
        const shrink = t < REL ? lerp(1.5, 1, ease.p3in(range(t, 0, TI))) : 1.12;
        const a = t < REL ? angle(t) : angle(TI) + (t - REL) * 0.9;
        arcs.forEach((p, i) => {
          const rx = 560 * shrink * (1 + i * 0.1), ry = rx * 0.24;
          const a0 = a * (i % 2 ? -1 : 1) + i * 2.1, len = 1.6 - i * 0.35;
          const pt = (q) => `${C.x + Math.cos(q) * rx},${C.y + Math.sin(q) * ry}`;
          p.setAttribute("d", `M ${pt(a0)} A ${rx} ${ry} 0 0 1 ${pt(a0 + len)}`);
          p.setAttribute("stroke-width", 4 - i);
        });
      });
      svg.focusLines({ at: TI, dur: HS + 0.04, center: () => C, count: 56, seed: 41, inner: 320, outer: 1700, color: theme.hi })
         .shockwave({ at: REL, dur: 0.5, useReal: true, center: () => C, r0: 560, r1: 1500, width0: 26, width1: 1, squash: 0.24 })
         .shockwave({ at: REL + 0.08, dur: 0.6, useReal: true, center: () => C, r0: 300, r1: 1100, width0: 10, width1: 1, squash: 0.24, color: theme.hi });
      // 沿環切線甩出的火花
      fx.sparks({ at: TI, span: 0.012, count: IMP.sparks, origin: at(C.x + 520, C.y + 40), dir: [0.2, 0.6, 1], spread: 1.0, preset: PRESETS.sparks.impact, seed: 202, speedMul: 1.1 })
        .sparks({ at: TI, span: 0.012, count: 60, origin: at(C.x - 520, C.y - 40), dir: [-0.2, 0.6, -1], spread: 1.0, preset: PRESETS.sparks.impact, seed: 203, speedMul: 1.0 })
        .flash({ at: TI, dur: 0.24, origin: at(C.x, C.y), radius: 380, streak: 1300, streakAngle: 0, color: theme.spark });
      return [];
    },
  },

  // 綠：字從縱深高速推到眼前（小 → 大），撞擊後火花與斬痕朝右上方「越界」飛出
  over: {
    TI: 0.42, slam: 0.14, dir: [0.6, -0.8],
    charFrom: (i, n) => ({ scale: 0.22, y: -60, filter: "blur(16px)", opacity: 0 }),
    build({ svg, fx, C, TI, REL, theme, IMP, HS }) {
      svg.focusLines({ at: 0.05, dur: TI - 0.05, center: () => C, count: 40, seed: 52, inner: 520, outer: 1700, color: theme.mid })
         .focusLines({ at: TI, dur: HS + 0.05, center: () => C, count: 60, seed: 51, inner: 300, outer: 1700, color: theme.hi })
         .shockwave({ at: REL, dur: 0.42, useReal: true, center: () => ({ x: C.x, y: C.y + 120 }), r0: 60, r1: 1000, width0: 40, width1: 1.2, squash: 0.28 })
         .slash({ at: REL, dur: 0.24, useReal: true, width: 14, hold: 0.3, from: () => ({ x: C.x - 300, y: C.y + 260 }), to: () => ({ x: 1980, y: -60 }) });
      fx.sparks({ at: TI, span: 0.012, count: IMP.sparks, origin: at(C.x + 200, C.y), dir: [0.7, 1, 0], spread: 0.8, preset: PRESETS.sparks.impact, seed: 302, speedMul: 1.4 })
        .shards({ at: TI, count: IMP.shards, origin: at(C.x + 260, C.y), dir: [0.7, 1, 0.2], spread: 0.7, speed: [8, 22], size: [6, 16], drag: 1.4, gravity: 16, seed: 304,
          colors: { face: theme.hi, edge: "#ffffff", dark: theme.deep } })
        .flash({ at: TI, dur: 0.26, origin: at(C.x, C.y), radius: 420, streak: 1200, streakAngle: 0.05, color: theme.spark });
      const out = TI + 0.24; // 越界點：右上角的落點閃光
      fx.sparks({ at: out, span: 0.02, count: 70, origin: at(1840, 110), dir: [-0.4, -1, 0], spread: 0.9, preset: PRESETS.sparks.impact, seed: 305, speedMul: 0.8 })
        .flash({ at: out, dur: 0.22, origin: at(1840, 110), radius: 240, streak: 520, streakAngle: 0, color: theme.spark });
      return [{ at: out + HS, amp: 6, rot: 0.2, decay: 10, freq: 22, seed: 23, dir: [0.4, -1] }];
    },
  },

  // 紫：先一次試探擊（小閃、輕震）→ 散落的字從四方收合成字 → 命中 → 六道放射斬 + 碎片爆裂
  burst: {
    TI: 0.82, slam: 0.2, dir: [1, 0.2],
    charFrom: (i, n) => ({
      x: (hash01(i, 71) - 0.5) * 900, y: (hash01(i, 72) - 0.5) * 520, rotation: (hash01(i, 73) - 0.5) * 120,
      scale: 1.8, filter: "blur(12px)", opacity: 0,
    }),
    build({ svg, fx, C, TI, REL, theme, IMP, HS }) {
      const TC = 0.3;
      svg.shockwave({ at: TC, dur: 0.3, useReal: true, center: () => C, r0: 40, r1: 420, width0: 14, width1: 1, squash: 0.3 })
         .focusLines({ at: TI, dur: HS + 0.06, center: () => C, count: 80, seed: 71, inner: 340, outer: 1800, color: theme.hi })
         .shockwave({ at: REL, dur: 0.46, useReal: true, center: () => C, r0: 60, r1: 1300, width0: 58, width1: 1.5, squash: 0.3 })
         .shockwave({ at: REL + 0.06, dur: 0.56, useReal: true, center: () => C, r0: 30, r1: 820, width0: 22, width1: 1, squash: 0.3, color: theme.hi });
      for (let i = 0; i < 6; i++) {
        const a = -Math.PI / 2 + (i / 6) * Math.PI * 2 + 0.26, len = i % 2 ? 620 : 1000;
        svg.slash({ at: REL + (i % 3) / 60, dur: 0.22, useReal: true, width: i % 2 ? 10 : 18, hold: 0.35,
          from: () => C, to: () => ({ x: C.x + Math.cos(a) * len, y: C.y + Math.sin(a) * len * 0.72 }) });
      }
      fx.sparks({ at: TC, span: 0.012, count: 60, origin: at(C.x, C.y), dir: [0.3, 1, 0.4], spread: 1.0, preset: PRESETS.sparks.impact, seed: 401, speedMul: 0.6 })
        .flash({ at: TC, dur: 0.14, origin: at(C.x, C.y), radius: 200, streak: 520, streakAngle: 0.2, color: theme.spark })
        .sparks({ at: TI, span: 0.012, count: IMP.sparks, origin: at(C.x, C.y), dir: [0, 1, 0], spread: 2.2, preset: PRESETS.sparks.impact, seed: 403, speedMul: 1.3 })
        .shards({ at: TI, count: IMP.shards + 10, origin: at(C.x, C.y), dir: [0, 1, 0], spread: 2.4, speed: [8, 24], size: [7, 22], drag: 1.3, gravity: 14, seed: 405,
          colors: { face: theme.hi, edge: "#ffffff", dark: theme.deep } })
        .sparks({ at: TI + 0.1, span: 1.1, count: 50, origin: (b) => at(C.x + (hash01(Math.floor(b * 997), 3) - 0.5) * 900, C.y + 140), dir: [0, 1, 0], spread: 1, preset: PRESETS.sparks.ember, seed: 406, alpha: 0.7 })
        .flash({ at: TI, dur: 0.32, origin: at(C.x, C.y), radius: 560, streak: 1500, streakAngle: -0.1, color: theme.spark });
      return [{ at: TC, amp: 9, rot: 0.35, decay: 11, freq: 24, seed: 61, dir: [1, 0.2] }];
    },
  },
};

function hudMarkup(cfg) {
  return `
  <div id="shakeHud">
    <div id="plate" class="bx-plate"></div>
    <div id="plateEdge"></div>
    <div id="jp" class="bx-jp" data-layout-ignore>${cfg.jp}</div>
    <div id="matchLine"><div id="matchRule"></div><div id="matchText" class="bx-label" data-var-text="matchLabel"></div></div>
    <div id="hero">
      <div id="heroDepth" class="bx-metal-depth" data-layout-ignore aria-hidden="true">${cfg.word}</div>
      <div id="heroChars">${cfg.word}</div>
      <div id="heroSheen" class="bx-sheen" data-layout-allow-occlusion>${cfg.word}</div>
    </div>
    <div id="finishRow">
      <div id="pts"><div id="ptsBg" class="bx-plate--accent"></div>
        <div id="ptsText"><span id="ptsNum"></span><span id="ptsUnit">PTS</span></div></div>
      <div id="finishWord" class="bx-steel-text">${cfg.sub ?? "FINISH"}</div>
    </div>
    <div id="heroRule"></div>
    <div id="eventText" class="bx-micro" data-var-text="eventName"></div>
    <div id="score" class="bx-score">
      <div id="scoreBg"></div><div id="scoreWin"></div>
      <div id="winTag" class="bx-micro" data-layout-ignore>WINNER</div>
      <div id="logoBox"><img id="logoImg" alt="" />
        <svg id="logoMark" width="64" height="64" viewBox="0 0 64 64"><path d="M6 10 L24 10 L32 24 L40 10 L58 10 L41 32 L58 54 L40 54 L32 40 L24 54 L6 54 L23 32 Z" fill="var(--c-core)"/></svg></div>
      <div id="winName" class="name" data-var-text="winnerName"></div>
      <div id="winScore" class="digits"><span class="bx-roll"><span id="winRoll"></span></span></div>
      <div id="scoreDash"></div>
      <div id="oppScore" class="digits"><span id="oppDigit"></span></div>
      <div id="oppName" class="name" data-var-text="opponentName"></div>
    </div>
  </div>
  <div id="impactFrame" data-layout-allow-occlusion></div>
  <div id="impactTint" data-layout-allow-occlusion></div>
  <div id="flash" data-layout-allow-occlusion></div>`;
}

function stageMarkup(cfg) {
  return `
  <div class="bx-stage-bg"></div>
  <div id="beam" class="bx-stage-only"></div>
  <div id="shakeStage">
    <div id="bgWord" class="bx-stage-only" data-layout-ignore aria-hidden="true">${cfg.word}</div>
    <canvas id="fx" width="1920" height="1080"></canvas>
    <svg id="svgfx" width="1920" height="1080" viewBox="0 0 1920 1080"></svg>
  </div>
  <div class="vignette bx-stage-only"></div>`;
}

/**
 * cfg: { id, duration, theme, impact, signature, word, sub, jp, points, varDefaults, onReady }
 */
export function runFinish(cfg) {
  const theme = THEMES[cfg.theme];
  const IMP = IMPACT[cfg.impact];
  const SIG = SIGNATURES[cfg.signature];
  const DUR = cfg.duration;
  const vars = getVars({ ...FINISH_DEFAULT_VARS, points: cfg.points ?? 1, ...(cfg.varDefaults ?? {}) });
  const alpha = applyBackgroundMode(vars);
  document.getElementById("stage-fx").innerHTML = stageMarkup(cfg);
  document.getElementById("hud").innerHTML = hudMarkup(cfg);

  async function build() {
    const logoImg = await loadImage(vars.eventLogo);
    await document.fonts.ready;
    const $ = (id) => document.getElementById(id);

    // ---------- 字卡資料與版面 ----------
    $("matchText").textContent = vars.matchLabel;
    $("eventText").textContent = vars.eventName;
    $("winName").textContent = vars.winnerName;
    $("oppName").textContent = vars.opponentName;
    $("oppDigit").textContent = vars.opponentScore;
    $("ptsNum").textContent = "+" + vars.points;
    fitText($("winName"), 360, 40, 22);
    fitText($("oppName"), 330, 32, 18);
    if (logoImg) { $("logoImg").src = logoImg.src; $("logoImg").style.display = "block"; $("logoMark").style.display = "none"; }
    const roll = $("winRoll");
    for (let v = vars.scoreBefore; v <= vars.scoreAfter; v++) { const sp = document.createElement("span"); sp.textContent = v; roll.appendChild(sp); }
    const rollSteps = Math.max(0, vars.scoreAfter - vars.scoreBefore);
    const chars = splitChars($("heroChars"));
    chars.forEach((c) => c.classList.add("bx-metal"));
    // 沒有陀螺後，主標就是主角：放大到接近畫面寬度的 70%
    const heroSize = fitText($("heroChars"), cfg.heroMaxWidth ?? 1340, 300, 140);
    for (const id of ["heroDepth", "heroSheen"]) $(id).style.fontSize = heroSize + "px";
    chars.forEach((c) => (c.style.fontSize = heroSize + "px"));
    const heroRect = $("heroChars").getBoundingClientRect();
    const contentW = Math.max(heroRect.width, $("finishRow").getBoundingClientRect().width);
    const plateW = Math.round(contentW + 190);
    $("plate").style.width = plateW + "px";
    $("heroRule").style.width = Math.round(plateW * 0.75) + "px";
    const C = { x: heroRect.left + heroRect.width / 2, y: heroRect.top + heroRect.height / 2 }; // 撞擊點 = 主標中心
    document.documentElement.style.setProperty("--bx-cx", C.x + "px");
    document.documentElement.style.setProperty("--bx-cy", C.y + "px");

    // ---------- 時間 ----------
    const TI = SIG.TI, HS = IMP.hitStop, REL = TI + HS;
    const simTime = makeTimeWarp([{ at: TI, hold: HS }]);
    const fx = new FX2D($("fx"), { project, theme });
    const svg = new SVGFX($("svgfx"), theme);
    const extraShakes = SIG.build({ svg, fx, C, TI, REL, DUR, theme, IMP, HS });
    const [dx, dy] = SIG.dir;
    const shakes = [
      { at: REL, amp: IMP.shake, rot: 0.9, decay: IMP.shakeDecay, freq: 19, seed: 11, dir: [dx, dy] },
      ...extraShakes,
    ];

    // ---------- GSAP 時間軸 ----------
    const tl = gsap.timeline({ paused: true });
    gsap.set(["#plate", "#plateEdge"], { clipPath: "inset(0% 100% 0% 0%)" });
    gsap.set(chars, { opacity: 0 });
    gsap.set(["#heroDepth", "#heroSheen", "#finishWord", "#jp", "#matchText", "#eventText", "#pts", "#score"], { opacity: 0 });
    gsap.set(["#heroRule", "#matchRule"], { scaleX: 0 });

    // 主標：最後一個字剛好在 TI 落地（每字差一格）
    const n = chars.length;
    chars.forEach((c, i) => {
      const start = TI - SIG.slam - (n - 1 - i) * RHYTHM.stagger;
      tl.fromTo(c, { ...SIG.charFrom(i, n), transformOrigin: "50% 60%" },
        { opacity: 1, x: 0, y: 0, scale: 1, rotation: 0, rotationY: 0, filter: "blur(0px)", duration: SIG.slam, ease: "expo.out" }, start);
    });
    // 釋放：底板從力的反側砸入、整字後座力（一次性彈簧，之後完全靜止）
    tl.fromTo("#plate", { clipPath: "inset(0% 100% 0% 0%)" }, { clipPath: "inset(0% 0% 0% 0%)", duration: RHYTHM.plateWipe, ease: "expo.out" }, REL)
      .fromTo("#plateEdge", { clipPath: "inset(100% 0% 0% 0%)" }, { clipPath: "inset(0% 0% 0% 0%)", duration: 0.14, ease: "expo.out" }, REL + 0.03)
      .fromTo("#heroChars", { x: 0, scale: 1.05, transformOrigin: "50% 50%" }, { x: -14 * dx, scale: 1, duration: 0.06, ease: "power2.out" }, REL)
      .to("#heroChars", { x: 0, duration: 0.32, ease: "elastic.out(1, 0.55)" }, REL + 0.06)
      .fromTo("#heroDepth", { opacity: 0, x: 0, y: 0 }, { opacity: 1, x: 8, y: 11, duration: 0.16, ease: "power3.out" }, REL + 0.08)
      .fromTo("#finishWord", { opacity: 0, x: 150, scaleX: 1.35, transformOrigin: "0% 50%", filter: "blur(10px)" },
        { opacity: 1, x: 0, scaleX: 1, filter: "blur(0px)", duration: 0.2, ease: "expo.out" }, REL + 0.12)
      .fromTo("#pts", { opacity: 0, clipPath: "inset(0% 0% 100% 0%)" }, { opacity: 1, clipPath: "inset(0% 0% 0% 0%)", duration: 0.12, ease: "power4.out" }, REL + 0.2)
      .fromTo("#ptsNum", { scale: 1.9 }, { scale: 1, duration: 0.16, ease: "expo.out" }, REL + 0.2)
      .fromTo("#heroRule", { scaleX: 0 }, { scaleX: 1, duration: 0.34, ease: "expo.out" }, REL + 0.18)
      .fromTo("#heroSheen", { opacity: 1, backgroundPosition: "130% 0" }, { opacity: 1, backgroundPosition: "-30% 0", duration: RHYTHM.sheen, ease: "power2.inOut" }, REL + 0.3)
      .fromTo("#matchRule", { scaleX: 0 }, { scaleX: 1, duration: 0.22, ease: "expo.out" }, REL + 0.3)
      .fromTo("#matchText", { opacity: 0, x: -14 }, { opacity: 1, x: 0, duration: 0.2, ease: "power3.out" }, REL + 0.34)
      .fromTo("#jp", { opacity: 0, x: -24 }, { opacity: 1, x: 0, duration: 0.3, ease: "expo.out" }, REL + 0.3)
      .fromTo("#eventText", { opacity: 0 }, { opacity: 1, duration: 0.2, ease: "power2.out" }, REL + 0.44)
      .fromTo("#score", { opacity: 0, y: 46, clipPath: "inset(0% 100% 0% 0%)" },
        { opacity: 1, y: 0, clipPath: "inset(0% 0% 0% 0%)", duration: 0.26, ease: "expo.out" }, REL + 0.36)
      .fromTo("#winRoll", { y: 0 }, { y: -76 * rollSteps, duration: 0.3, ease: "power3.inOut" }, REL + 0.62)
      .fromTo("#winRoll", { filter: "blur(0px)" }, { filter: "blur(3px)", duration: 0.15, ease: "power2.in", yoyo: true, repeat: 1 }, REL + 0.62)
      .fromTo("#scoreWin", { opacity: 0.4 }, { opacity: 1, duration: 0.08, ease: "power2.out" }, REL + 0.9)
      .to("#scoreWin", { opacity: 0.55, duration: 0.4, ease: "power2.out" }, REL + 0.98);

    const X = DUR - 0.58;
    tl.to(chars, { x: 120 * Math.sign(dx || 1), opacity: 0, filter: "blur(10px)", duration: 0.2, ease: "power3.in", stagger: { each: 0.012, from: "end" } }, X + 0.04)
      .to(["#heroDepth", "#heroSheen"], { opacity: 0, duration: 0.12, ease: "power2.in" }, X + 0.04)
      .to("#finishRow", { x: -80, opacity: 0, filter: "blur(8px)", duration: 0.18, ease: "power3.in" }, X)
      .to(["#heroRule", "#matchRule"], { scaleX: 0, transformOrigin: "100% 50%", duration: 0.18, ease: "power3.in" }, X)
      .to(["#matchText", "#eventText", "#jp"], { opacity: 0, duration: 0.14, ease: "power2.in" }, X)
      .to(["#plate", "#plateEdge"], { clipPath: "inset(0% 0% 0% 100%)", duration: 0.24, ease: "power3.in" }, X + 0.1)
      .to("#score", { y: 60, opacity: 0, duration: 0.22, ease: "power3.in" }, X + 0.06);

    // ---------- render(t)：粒子、向量、震動、定格閃光、背景層 ----------
    const shakeHud = $("shakeHud"), shakeStage = $("shakeStage"), flash = $("flash");
    const impactFrame = $("impactFrame"), impactTint = $("impactTint"), beam = $("beam"), bgWord = $("bgWord");
    const fxCanvas = $("fx"), svgEl = $("svgfx");
    function render(t) {
      const tau = simTime(t);
      fx.draw(tau, t);
      svg.draw(t, tau);
      const sh = cameraShake(t, shakes);
      shakeHud.style.transform = `translate(${sh.x}px, ${sh.y}px) rotate(${sh.r * 0.4}deg)`;
      shakeStage.style.transform = `translate(${sh.x * 1.3}px, ${sh.y * 1.3}px) rotate(${sh.r * 0.6}deg)`; // 背景震得比字多 → 景深
      // 背景鏤空字：極慢反向漂移，撞擊時被推一下
      const push = t < REL ? 0 : 60 * ease.expoOut(range(t, REL, REL + 0.5));
      bgWord.style.transform = `translateX(${-t * 24 - push * Math.sign(dx || 1)}px)`;
      bgWord.style.opacity = clamp(range(t, REL - 0.02, REL + 0.25)) * (1 - range(t, DUR - 0.5, DUR - 0.2));
      // 撞擊後主標背後的光束：瞬間點亮、緩慢衰減
      beam.style.opacity = t < TI ? 0 : Math.exp(-(t - TI) * 2.4) * 0.9 + 0.12 * (1 - range(t, DUR - 0.5, DUR - 0.2));
      // 定格：第 1 格白閃 → 反相衝擊格 → 銳利定格
      const f = Math.floor((t - TI) * 60 + 1e-6);
      const inStop = t >= TI && t < REL;
      flash.style.opacity = inStop && f === 0 ? (alpha ? 0.55 : 0.92) : (t >= REL && t < REL + 1 / 60 ? 0.25 : 0);
      const imp = !alpha && inStop && f >= 1 && f < IMP.flashFrames ? 1 : 0;
      impactFrame.style.opacity = imp; impactTint.style.opacity = imp;
      const out = 1 - ease.p2in(range(t, DUR - 0.38, DUR - 0.04));
      fxCanvas.style.opacity = out; svgEl.style.opacity = out;
    }
    registerComposition({ id: cfg.id, tl, duration: DUR, render });
    cfg.onReady?.(tl);
  }
  return buildReady(cfg.id, build());
}
