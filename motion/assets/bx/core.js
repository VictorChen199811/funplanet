// ============================================================================
// Beyblade X Motion System — core utilities
// 所有函式都是「時間的純函式」：同一個 t 永遠得到同一個畫面，
// 讓 HyperFrames 可以任意跳格、倒帶、平行渲染。
// ============================================================================

export const FPS = 60;
export const W = 1920;
export const H = 1080;

// ---------- Seeded randomness ----------
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** 以 index 取得穩定亂數（不依賴呼叫順序） */
export function hash01(i, seed = 0) {
  let h = Math.imul((i | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(seed | 0, 0xc2b2ae35);
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d); h ^= h >>> 15; h = Math.imul(h, 0x846ca68b); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

// ---------- Math ----------
export const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, k) => a + (b - a) * k;
export const invLerp = (a, b, v) => clamp((v - a) / (b - a));
export const smooth = (k) => { k = clamp(k); return k * k * (3 - 2 * k); };
export const range = (t, a, b) => clamp((t - a) / (b - a));

// ---------- Easing（與 GSAP 命名一致，可在 render(t) 內使用） ----------
export const ease = {
  linear: (k) => k,
  p2in: (k) => k * k,
  p3in: (k) => k * k * k,
  p4in: (k) => k * k * k * k,
  p2out: (k) => 1 - (1 - k) * (1 - k),
  p3out: (k) => 1 - Math.pow(1 - k, 3),
  p4out: (k) => 1 - Math.pow(1 - k, 4),
  expoOut: (k) => (k >= 1 ? 1 : 1 - Math.pow(2, -10 * k)),
  expoIn: (k) => (k <= 0 ? 0 : Math.pow(2, 10 * k - 10)),
  p2inOut: (k) => (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2),
  p3inOut: (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2),
};

/** 封閉解阻尼彈簧：0→1，zeta = 阻尼比（0.7–0.85 為高級感） */
export function spring(t, { zeta = 0.75, freq = 6 } = {}) {
  if (t <= 0) return 0;
  const w = 2 * Math.PI * freq;
  if (zeta >= 1) return 1 - (1 + w * t) * Math.exp(-w * t);
  const wd = w * Math.sqrt(1 - zeta * zeta);
  return 1 - Math.exp(-zeta * w * t) * (Math.cos(wd * t) + ((zeta * w) / wd) * Math.sin(wd * t));
}

// ---------- Hit Stop：把真實時間映射成「物理模擬時間」 ----------
/**
 * stops: [{ at, hold }]。在 [at, at+hold) 期間模擬時間凍結。
 * 回傳 simTime(t)。打擊停頓只凍結物理，鏡頭震動與文字仍使用真實時間。
 */
export function makeTimeWarp(stops) {
  const s = [...stops].sort((a, b) => a.at - b.at);
  return function simTime(t) {
    let lost = 0;
    for (const { at, hold } of s) {
      if (t <= at) break;
      if (t < at + hold) return at - lost;
      lost += hold;
    }
    return t - lost;
  };
}

// ---------- Camera Shake：多個衝擊脈衝疊加，指數衰減 ----------
/**
 * impulses: [{ at, amp(px), rot(deg), decay, freq, seed, dir:[x,y] }]
 * 方向性：dir 指定主震方向（例如撞擊推力方向），垂直分量較小。
 */
export function cameraShake(t, impulses) {
  let x = 0, y = 0, r = 0, z = 0;
  for (const im of impulses) {
    const dt = t - im.at;
    if (dt < 0) continue;
    const env = Math.exp(-dt * (im.decay ?? 8));
    if (env < 0.002) continue;
    const f = im.freq ?? 22;
    const sd = im.seed ?? 1;
    const p1 = hash01(1, sd) * 6.283, p2 = hash01(2, sd) * 6.283, p3 = hash01(3, sd) * 6.283;
    // 兩個不相關頻率混合，避免看起來像規則正弦
    const n1 = Math.sin(dt * f * 6.283 + p1) * 0.7 + Math.sin(dt * f * 1.73 * 6.283 + p2) * 0.3;
    const n2 = Math.sin(dt * f * 1.21 * 6.283 + p2) * 0.6 + Math.sin(dt * f * 2.31 * 6.283 + p3) * 0.4;
    const n3 = Math.sin(dt * f * 0.83 * 6.283 + p3);
    const d = im.dir ?? [1, 0.35];
    const len = Math.hypot(d[0], d[1]) || 1;
    const dx = d[0] / len, dy = d[1] / len;
    const a = (im.amp ?? 20) * env;
    // 主方向 n1、垂直方向 n2 * 0.35
    x += (dx * n1 - dy * n2 * 0.35) * a;
    y += (dy * n1 + dx * n2 * 0.35) * a;
    r += n3 * (im.rot ?? 0.6) * env;
    z += (im.zoom ?? 0) * env * Math.max(0, Math.cos(dt * f * 3.14));
  }
  return { x, y, r, z };
}

// ---------- Variables（外部資料注入） ----------
/**
 * 優先序：HyperFrames 變數 > ?vars=<json> 查詢字串 > window.BX_VARS > 預設值
 * 讓同一個 composition 能被 HyperFrames 批次渲染、也能被 Web 賽事系統嵌入。
 */
export function getVars(defaults) {
  const out = { ...defaults };
  // <html data-composition-variables> 宣告的預設值（一般瀏覽器 / 嵌入播放時也生效）
  try {
    const decl = JSON.parse(document.documentElement.dataset.compositionVariables || "[]");
    for (const d of decl) if (d && d.id && d.default !== undefined) out[d.id] = d.default;
  } catch (_) {}
  try {
    const hf = window.__hyperframes?.getVariables?.();
    if (hf) Object.assign(out, hf);
  } catch (_) {}
  try {
    if (window.BX_VARS) Object.assign(out, window.BX_VARS);
    const q = new URLSearchParams(location.search).get("vars");
    if (q) Object.assign(out, JSON.parse(q));
  } catch (_) {}
  return out;
}
export function parseJSONVar(v, fallback) {
  if (v == null) return fallback;
  if (typeof v !== "string") return v;
  try { return JSON.parse(v); } catch (_) { return fallback; }
}

// ---------- Background mode (stage / alpha) ----------
export function applyBackgroundMode(vars) {
  const alpha = vars.transparent === true || vars.transparent === "true" ||
    new URLSearchParams(location.search).get("alpha") === "1";
  document.documentElement.dataset.bg = alpha ? "alpha" : "stage";
  return alpha;
}

// ---------- Composition registration ----------
/**
 * 把 GSAP timeline 與「時間純函式」render(t) 綁在一起：
 *  - HyperFrames：hf-seek 事件逐格呼叫 render(t)
 *  - 純 GSAP 播放 / 嵌入播放器：timeline 的 onUpdate 也會呼叫 render(t)
 */
export function registerComposition({ id, tl, duration, render }) {
  let last = -1;
  const draw = (t) => {
    if (t === last) return;
    last = t;
    render(t);
  };
  // 代理 tween：讓 timeline 長度正確，並在一般播放時驅動 render
  const proxy = { t: 0 };
  tl.fromTo(proxy, { t: 0 }, {
    t: duration, duration, ease: "none",
    onUpdate: () => draw(tl.time()),
  }, 0);
  window.addEventListener("hf-seek", (e) => draw(e.detail.time));
  window.__bx = { id, tl, duration, render: (t) => { last = -1; draw(t); } };
  draw(0);
  // 呼叫端必須接著寫：window.__timelines["<id>"] = tl;（讓 HyperFrames 靜態檢查辨識）
}

// ---------- Async asset readiness ----------
export function buildReady(key, promise) {
  window.__hf = window.__hf || {};
  window.__hf.buildReady = window.__hf.buildReady || {};
  window.__hf.buildReady[key] = promise;
  return promise;
}
export function loadImage(src) {
  return new Promise((res) => {
    if (!src) return res(null);
    const img = new Image();
    img.onload = () => (img.decode ? img.decode().then(() => res(img), () => res(img)) : res(img));
    img.onerror = () => res(null);
    img.src = src;
  });
}

// ---------- Text fitting ----------
export function fitText(el, maxWidth, maxSize, minSize = 12) {
  let size = maxSize;
  el.style.fontSize = size + "px";
  let guard = 40;
  while (el.scrollWidth > maxWidth && size > minSize && guard--) {
    size = Math.max(minSize, Math.floor(size * Math.min(0.97, maxWidth / el.scrollWidth)));
    el.style.fontSize = size + "px";
  }
  return size;
}

/** 把字串拆成逐字 span（供逐字衝擊動畫） */
export function splitChars(el) {
  const text = el.textContent;
  el.textContent = "";
  return [...text].map((ch) => {
    const s = document.createElement("span");
    s.textContent = ch === " " ? " " : ch;
    s.style.display = "inline-block";
    el.appendChild(s);
    return s;
  });
}
