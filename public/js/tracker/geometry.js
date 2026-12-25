// 枠の変換と、揺れをならす計算。

export const toPixels = (b, w, h) => ({ x:b.x * w, y:b.y * h, w:b.w * w, h:b.h * h });
export const toUnit = (b, w, h) => ({ x:b.x / w, y:b.y / h, w:b.w / w, h:b.h / h });

/** MediaPipe の枠を 0〜1 にそろえる。画素で返ってきた場合も受け止める */
export function frameBox(r, source) {
  if (!r) return null;
  const width = source.videoWidth || source.displayWidth || source.width || 1, height = source.videoHeight || source.displayHeight || source.height || 1;
  const pixels = Math.max(Math.abs(r.right), Math.abs(r.bottom)) > 2, kx = pixels ? 1 / width : 1, ky = pixels ? 1 / height : 1;
  const box = { x:r.left * kx, y:r.top * ky, w:(r.right - r.left) * kx, h:(r.bottom - r.top) * ky };
  return Object.values(box).every(Number.isFinite) && box.w > 0.004 && box.h > 0.004 ? box : null;
}

/** ゆっくりした動きでは震えを抑え、速い動きには遅れず付いていく（One Euro フィルター） */
export class Smooth {
  constructor(minCutoff = 1.4, beta = 7) { this.minCutoff = minCutoff; this.beta = beta; this.value = null; }
  next(target, dt) {
    if (this.value === null || !(dt > 0)) { this.value = target; this.speed = 0; return target; }
    const mix = cutoff => { const r = 2 * Math.PI * cutoff * dt; return r / (r + 1); };
    const speed = (target - (this.raw ?? target)) / dt;
    this.raw = target;
    this.speed += (speed - this.speed) * mix(1);
    return this.value += (target - this.value) * mix(this.minCutoff + this.beta * Math.abs(this.speed));
  }
}
