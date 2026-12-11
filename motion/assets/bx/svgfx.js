// ============================================================================
// SVG FX：衝擊波、斬擊、集中線
// 全部以向量繪製，保持銳利邊緣；每個效果都是 draw(t) 的純函式。
// ============================================================================
import { hash01, clamp, lerp, ease } from "./core.js";

const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, parent) => {
  const n = document.createElementNS(NS, tag);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(n);
  return n;
};

export class SVGFX {
  constructor(svg, theme) {
    this.svg = svg;
    this.theme = theme;
    this.items = [];
    const defs = el("defs", {}, svg);
    this.defs = defs;
    // 斬擊用的漸層：白熱中心 → 主題色邊緣
    const lg = el("linearGradient", { id: "bx-slash-grad", x1: "0", y1: "0", x2: "1", y2: "0" }, defs);
    el("stop", { offset: "0", "stop-color": theme.core, "stop-opacity": "0" }, lg);
    el("stop", { offset: "0.55", "stop-color": theme.hi, "stop-opacity": "0.9" }, lg);
    el("stop", { offset: "1", "stop-color": "#ffffff", "stop-opacity": "1" }, lg);
  }

  /**
   * 地面衝擊波：透視橢圓。center: ()=>{x,y} 螢幕座標（可隨鏡頭移動）
   * o: { at, dur, r0, r1, width0, width1, squash, color, useReal }
   */
  shockwave(o) {
    const g = el("g", { opacity: 0 }, this.svg);
    const thick = el("ellipse", { fill: "none", stroke: o.color ?? this.theme.core }, g);
    const edge = el("ellipse", { fill: "none", stroke: "#ffffff" }, g);
    const inner = el("ellipse", { fill: "none", stroke: o.color ?? this.theme.hi, "stroke-dasharray": "2 18" }, g);
    this.items.push((t, simT) => {
      const tt = o.useReal ? t : simT;
      const k = (tt - o.at) / o.dur;
      if (k <= 0 || k >= 1) { g.setAttribute("opacity", 0); return; }
      const c = o.center();
      const e = ease.expoOut(k);
      const r = lerp(o.r0, o.r1, e);
      const sq = o.squash ?? 0.36;
      const w = lerp(o.width0, o.width1, ease.p2out(k));
      const fade = Math.pow(1 - k, 1.4);
      g.setAttribute("opacity", fade);
      for (const [n, rr, ww, op] of [[thick, r, w, 0.55], [edge, r * 1.004, Math.max(1, w * 0.12), 1], [inner, r * 0.82, Math.max(1, w * 0.25), 0.6]]) {
        n.setAttribute("cx", c.x); n.setAttribute("cy", c.y);
        n.setAttribute("rx", rr); n.setAttribute("ry", rr * sq);
        n.setAttribute("stroke-width", ww);
        n.setAttribute("stroke-opacity", op);
      }
    });
    return this;
  }

  /**
   * 斬擊：沿 from→to 的錐形刃。頭部先到、尾部追上，形成銳利的斬痕。
   * o: { at, dur, from:()=>{x,y}, to:()=>{x,y}, width, useReal, hold }
   */
  slash(o) {
    const g = el("g", { opacity: 0 }, this.svg);
    const body = el("polygon", { fill: "url(#bx-slash-grad)" }, g);
    const core = el("polygon", { fill: "#ffffff" }, g);
    this.items.push((t, simT) => {
      const tt = o.useReal ? t : simT;
      const k = (tt - o.at) / o.dur;
      if (k <= 0 || k >= 1) { g.setAttribute("opacity", 0); return; }
      const A = o.from(), B = o.to();
      const head = ease.expoOut(clamp(k / 0.45));
      const tail = ease.p3in(clamp((k - (o.hold ?? 0.25)) / (1 - (o.hold ?? 0.25))));
      const dx = B.x - A.x, dy = B.y - A.y;
      const L = Math.hypot(dx, dy) || 1;
      const nx = -dy / L, ny = dx / L;
      const P = (s) => ({ x: A.x + dx * s, y: A.y + dy * s });
      const h = P(head), tl = P(tail), m = P(lerp(tail, head, 0.72));
      const w = o.width * (1 - tail * 0.6);
      const pts = (ww) => `${tl.x},${tl.y} ${m.x + nx * ww},${m.y + ny * ww} ${h.x},${h.y} ${m.x - nx * ww * 0.35},${m.y - ny * ww * 0.35}`;
      body.setAttribute("points", pts(w));
      core.setAttribute("points", pts(w * 0.22));
      g.setAttribute("opacity", 1);
    });
    return this;
  }

  /**
   * 集中線（漫畫衝擊線）：只在撞擊瞬間出現 2–4 格，強化焦點。
   * o: { at, dur, center:()=>{x,y}, count, seed, inner, outer, color }
   */
  focusLines(o) {
    const g = el("g", { opacity: 0 }, this.svg);
    const paths = [];
    for (let i = 0; i < o.count; i++) paths.push(el("polygon", { fill: o.color ?? "#ffffff" }, g));
    this.items.push((t) => {
      const k = (t - o.at) / o.dur;
      if (k < 0 || k >= 1) { g.setAttribute("opacity", 0); return; }
      const c = o.center();
      g.setAttribute("opacity", 1 - k * 0.6);
      for (let i = 0; i < o.count; i++) {
        const a = hash01(i, o.seed) * Math.PI * 2;
        const wa = lerp(0.004, 0.018, hash01(i, o.seed + 1));
        const r0 = o.inner * lerp(0.8, 1.5, hash01(i, o.seed + 2)) * (1 + k * 0.4);
        const r1 = o.outer;
        const p = (ang, r) => `${c.x + Math.cos(ang) * r},${c.y + Math.sin(ang) * r}`;
        paths[i].setAttribute("points", `${p(a, r0)} ${p(a - wa, r1)} ${p(a + wa, r1)}`);
        paths[i].setAttribute("opacity", lerp(0.35, 1, hash01(i, o.seed + 3)));
      }
    });
    return this;
  }

  /** 自訂項目（例如 HUD 線條） */
  custom(fn) { this.items.push(fn); return this; }

  draw(t, simT) { for (const f of this.items) f(t, simT); }
}
