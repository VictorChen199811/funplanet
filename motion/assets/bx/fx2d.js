// ============================================================================
// Canvas FX：火花、碎片、餘燼
// 粒子在 3D 世界座標中以「線性阻力 + 重力」的封閉解運動，
// 每一格都由 (時間, seed, index) 直接算出，不需要逐格累積狀態。
// ============================================================================
import { hash01, clamp, lerp } from "./core.js";

// 線性阻力下的封閉解：v' = -k v + g
function ballistic(p0, v0, g, k, a) {
  const e = Math.exp(-k * a);
  const f = (1 - e) / k;
  return [
    p0[0] + (g[0] / k) * a + (v0[0] - g[0] / k) * f,
    p0[1] + (g[1] / k) * a + (v0[1] - g[1] / k) * f,
    p0[2] + (g[2] / k) * a + (v0[2] - g[2] / k) * f,
  ];
}

function norm(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }

/** 在方向 dir 周圍的圓錐內取樣（spread 弧度），以 hash 決定，與順序無關 */
function coneDir(dir, spread, i, seed) {
  const d = norm(dir);
  const up = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const u = norm(cross(d, up)), v = cross(d, u);
  const phi = hash01(i * 3 + 1, seed) * Math.PI * 2;
  // 偏向中心的分佈：讓噴發有明確主方向
  const th = spread * Math.pow(hash01(i * 3 + 2, seed), 1.6);
  const s = Math.sin(th), c = Math.cos(th);
  return [
    d[0] * c + (u[0] * Math.cos(phi) + v[0] * Math.sin(phi)) * s,
    d[1] * c + (u[1] * Math.cos(phi) + v[1] * Math.sin(phi)) * s,
    d[2] * c + (u[2] * Math.cos(phi) + v[2] * Math.sin(phi)) * s,
  ];
}

const rgb = (c, a) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
function heat(age01, spark) {
  // 白熱 → 主題色 → 暗紅退火
  if (age01 < 0.18) { const k = age01 / 0.18; return [lerp(255, spark[0], k), lerp(255, spark[1], k), lerp(255, spark[2], k)]; }
  const k = (age01 - 0.18) / 0.82;
  return [lerp(spark[0], spark[0] * 0.55, k), lerp(spark[1], spark[1] * 0.3, k), lerp(spark[2], spark[2] * 0.15, k)];
}

export class FX2D {
  constructor(canvas, { project, theme }) {
    this.cv = canvas;
    this.ctx = canvas.getContext("2d");
    this.project = project; // (x,y,z) => {x,y,s,z} 螢幕座標
    this.theme = theme;
    this.emitters = [];
    this.shardSets = [];
    this.flashes = [];
  }

  /**
   * emitter: { at, span, count, origin:[x,y,z] | (t)=>[x,y,z], dir, spread, preset, seed, inherit:[vx,vy,vz] }
   */
  sparks(e) { this.emitters.push(e); return this; }
  shards(s) { this.shardSets.push(s); return this; }
  flash(f) { this.flashes.push(f); return this; }

  clear() { this.ctx.clearRect(0, 0, this.cv.width, this.cv.height); }

  draw(simT, realT) {
    const ctx = this.ctx;
    this.clear();
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const e of this.emitters) this._drawEmitter(e, simT);
    ctx.restore();
    for (const s of this.shardSets) this._drawShards(s, simT);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const f of this.flashes) this._drawFlash(f, realT, simT);
    ctx.restore();
  }

  _drawEmitter(e, t) {
    const p = e.preset;
    const ctx = this.ctx;
    const spark = e.color ?? this.theme.spark;
    const g = [0, -p.gravity, 0];
    for (let i = 0; i < e.count; i++) {
      const birth = e.at + hash01(i, e.seed + 11) * (e.span ?? 0);
      const life = lerp(p.life[0], p.life[1], hash01(i, e.seed + 12));
      const a = t - birth;
      if (a <= 0 || a >= life) continue;
      const o = typeof e.origin === "function" ? e.origin(birth) : e.origin;
      const d = coneDir(e.dir, e.spread, i, e.seed);
      const sp = lerp(p.speed[0], p.speed[1], Math.pow(hash01(i, e.seed + 13), 0.7)) * (e.speedMul ?? 1);
      const inh = e.inherit ? (typeof e.inherit === "function" ? e.inherit(birth) : e.inherit) : [0, 0, 0];
      const v0 = [d[0] * sp + inh[0], d[1] * sp + inh[1], d[2] * sp + inh[2]];
      const k = p.drag;
      const head = ballistic(o, v0, g, k, a);
      const tail = ballistic(o, v0, g, k, Math.max(0, a - p.streak * (e.streakMul ?? 1)));
      const A = this.project(head[0], head[1], head[2]);
      const B = this.project(tail[0], tail[1], tail[2]);
      if (!A || !B) continue;
      const age = a / life;
      const fade = (1 - age) * (1 - age);
      const wdt = lerp(p.width[0], p.width[1], hash01(i, e.seed + 14)) * A.s * 0.012 * (1 - age * 0.5);
      const c = heat(age, spark);
      ctx.strokeStyle = rgb(c, clamp(fade * (e.alpha ?? 1)));
      ctx.lineWidth = Math.max(0.6, wdt);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(B.x, B.y);
      ctx.lineTo(A.x, A.y);
      ctx.stroke();
      // 白熱核心
      if (age < 0.35) {
        ctx.strokeStyle = rgb([255, 255, 255], clamp((0.35 - age) * 2.2 * (e.alpha ?? 1)));
        ctx.lineWidth = Math.max(0.5, wdt * 0.45);
        ctx.beginPath();
        ctx.moveTo(lerp(B.x, A.x, 0.5), lerp(B.y, A.y, 0.5));
        ctx.lineTo(A.x, A.y);
        ctx.stroke();
      }
    }
  }

  /**
   * 碎片：金屬多邊形，3D 拋物線 + 翻滾。正面金屬色，翻到側面時邊緣閃光。
   * s: { at, count, origin, dir, spread, speed:[a,b], drag, gravity, size:[a,b], seed, colors:{face,edge,dark} }
   */
  _drawShards(s, t) {
    const a = t - s.at;
    if (a <= 0) return;
    const ctx = this.ctx;
    const g = [0, -(s.gravity ?? 14), 0];
    for (let i = 0; i < s.count; i++) {
      const life = lerp(0.9, 1.6, hash01(i, s.seed + 21));
      if (a > life) continue;
      const d = coneDir(s.dir, s.spread, i, s.seed);
      const sp = lerp(s.speed[0], s.speed[1], hash01(i, s.seed + 22));
      const v0 = [d[0] * sp, d[1] * sp, d[2] * sp];
      const pos = ballistic(s.origin, v0, g, s.drag ?? 1.6, a);
      const P = this.project(pos[0], pos[1], pos[2]);
      if (!P) continue;
      const size = lerp(s.size[0], s.size[1], Math.pow(hash01(i, s.seed + 23), 2)) * P.s * 0.01;
      // 翻滾：角速度隨阻力衰減
      const w0 = lerp(8, 26, hash01(i, s.seed + 24)) * (hash01(i, s.seed + 25) > 0.5 ? 1 : -1);
      const ang = (w0 / 2.2) * (1 - Math.exp(-2.2 * a)) + hash01(i, s.seed + 26) * 6.28;
      const flip = Math.cos(ang * 1.37 + i);
      const sides = 3 + Math.floor(hash01(i, s.seed + 27) * 3);
      const fade = clamp((life - a) / 0.25);
      ctx.save();
      ctx.translate(P.x, P.y);
      ctx.rotate(ang);
      ctx.scale(1, Math.max(0.12, Math.abs(flip)));
      ctx.globalAlpha = fade;
      ctx.beginPath();
      for (let k = 0; k < sides; k++) {
        const th = (k / sides) * Math.PI * 2 + hash01(i * 7 + k, s.seed + 28) * 0.9;
        const r = size * lerp(0.45, 1, hash01(i * 9 + k, s.seed + 29));
        const x = Math.cos(th) * r * 1.5, y = Math.sin(th) * r * 0.7;
        if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
      const lit = flip > 0;
      const grad = ctx.createLinearGradient(-size, -size, size, size);
      grad.addColorStop(0, lit ? s.colors.edge : s.colors.dark);
      grad.addColorStop(0.5, lit ? s.colors.face : s.colors.dark);
      grad.addColorStop(1, s.colors.dark);
      ctx.fillStyle = grad;
      ctx.fill();
      // 翻轉到側面時的刃口反光
      const glint = Math.pow(1 - Math.abs(flip), 6);
      ctx.strokeStyle = `rgba(255,248,225,${clamp(0.25 + glint) * fade})`;
      ctx.lineWidth = 1 + glint * 2;
      ctx.stroke();
      ctx.restore();
    }
  }

  /** 撞擊閃光：極短、銳利、帶方向的光芒，不是柔焦光暈 */
  _drawFlash(f, realT, simT) {
    const tt = f.useReal ? realT : simT;
    const a = tt - f.at;
    if (a < 0 || a > f.dur) return;
    const P = this.project(f.origin[0], f.origin[1], f.origin[2]);
    if (!P) return;
    const ctx = this.ctx;
    const k = a / f.dur;
    const env = Math.pow(1 - k, 2.2);
    const c = f.color;
    // 核心
    const r = f.radius * (0.6 + 0.4 * (1 - Math.pow(1 - k, 3)));
    const grd = ctx.createRadialGradient(P.x, P.y, 0, P.x, P.y, r);
    grd.addColorStop(0, `rgba(255,255,255,${env})`);
    grd.addColorStop(0.18, rgb(c, env * 0.85));
    grd.addColorStop(1, rgb(c, 0));
    ctx.fillStyle = grd;
    ctx.beginPath(); ctx.arc(P.x, P.y, r, 0, Math.PI * 2); ctx.fill();
    // 方向性光刃（anamorphic streak）
    if (f.streak) {
      ctx.save();
      ctx.translate(P.x, P.y);
      ctx.rotate(f.streakAngle ?? 0);
      const L = f.streak * (0.7 + 0.3 * k);
      const sg = ctx.createLinearGradient(-L, 0, L, 0);
      sg.addColorStop(0, rgb(c, 0));
      sg.addColorStop(0.5, `rgba(255,255,255,${env})`);
      sg.addColorStop(1, rgb(c, 0));
      ctx.fillStyle = sg;
      const th = Math.max(1, 7 * env);
      ctx.fillRect(-L, -th / 2, L * 2, th);
      ctx.restore();
    }
  }
}
