// 被写体を囲む「角丸の輪」。輪そのものが目盛りになるので、輪に沿った位置から座標と外向きを求められるようにする。

/** 下の中央（flip なら上の中央）から時計回りに一周する輪。at(s) の s は 0〜1 */
export class Ring {
  constructor(x, y, w, h, radius, flip = false) {
    const r = Math.min(radius, w / 2, h / 2);
    Object.assign(this, { x, y, w, h, r, flip });
    const line = (x0, y0, x1, y1) => ({ length:Math.hypot(x1 - x0, y1 - y0), at:t => [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, ...outward(x0, y0, x1, y1)] });
    const outward = (x0, y0, x1, y1) => { const l = Math.hypot(x1 - x0, y1 - y0) || 1; return [(y1 - y0) / l, -(x1 - x0) / l]; };
    const arc = (cx, cy, from) => ({ length:Math.PI / 2 * r, at:t => { const a = from + Math.PI / 2 * t; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r, Math.cos(a), Math.sin(a)]; } });
    const l = x, t = y, R = x + w, b = y + h, cx = x + w / 2, q = Math.PI / 2;
    this.parts = [
      line(cx, b, l + r, b), arc(l + r, b - r, q), line(l, b - r, l, t + r), arc(l + r, t + r, q * 2),
      line(l + r, t, R - r, t), arc(R - r, t + r, q * 3), line(R, t + r, R, b - r), arc(R - r, b - r, 0), line(R - r, b, cx, b),
    ];
    this.length = this.parts.reduce((sum, p) => sum + p.length, 0);
  }
  at(s) {
    let d = Math.min(1, Math.max(0, s)) * this.length;
    let last;
    for (const p of this.parts) { last = p; if (d <= p.length) break; d -= p.length; }
    const point = last.at(last.length ? Math.min(1, d / last.length) : 0);
    // 点対称の形なので、上から始める輪は半回転させるだけでよい
    return this.flip ? [this.x * 2 + this.w - point[0], this.y * 2 + this.h - point[1], -point[2], -point[3]] : point;
  }
  /** s0 から s1 までの線を、path に加える。角は細かく刻む */
  trace(ctx, s0, s1, offset = 0) {
    const steps = Math.max(2, Math.ceil(Math.abs(s1 - s0) * this.length / 4));
    for (let i = 0; i <= steps; i++) {
      const [x, y, nx, ny] = this.at(s0 + (s1 - s0) * i / steps), px = x + nx * offset, py = y + ny * offset;
      if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
    }
  }
}

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const mix = (a, b, t) => a + (b - a) * t;
export const span = (now, from, length) => clamp((now - from) / length, 0, 1);
export const easeOut = t => 1 - (1 - t) ** 3;
export const easeInOut = t => t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
/** 少し行き過ぎてから戻る。針の動きに使う */
export const settle = t => t <= 0 ? 0 : t >= 1 ? 1 : 1 - Math.cos(t * Math.PI * 2.2) * Math.exp(-t * 5.2) * (1 - t);
