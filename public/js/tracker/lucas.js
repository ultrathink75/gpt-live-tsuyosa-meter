// 特徴点の動きを求める Lucas–Kanade 法。粗い画像から順に追う。
const R = 5, SIZE = R * 2 + 1, PAD = SIZE + 2, AREA = SIZE * SIZE;
const patch = new Float32Array(PAD * PAD), gx = new Float32Array(AREA), gy = new Float32Array(AREA), base = new Float32Array(AREA);

/**
 * @returns {number} 残った明るさの差（小さいほど良い）。追えなければ -1
 */
export function trackPoint(from, to, x, y, guess, out) {
  let vx = guess ? guess[0] / 4 : 0, vy = guess ? guess[1] / 4 : 0, residual = -1;
  for (let L = 2; L >= 0; L--) {
    const a = from.levels[L], b = to.levels[L], k = 1 / (1 << L), w = a.w, h = a.h;
    const px = (x + 0.5) * k - 0.5, py = (y + 0.5) * k - 0.5;
    if (L < 2) { vx *= 2; vy *= 2; }
    const x0 = px - R - 1, y0 = py - R - 1;
    if (x0 < 0 || y0 < 0 || x0 + PAD + 1 >= w || y0 + PAD + 1 >= h) { if (L === 0) return -1; continue; }
    let ix = x0 | 0, iy = y0 | 0, fx = x0 - ix, fy = y0 - iy;
    let w00 = (1 - fx) * (1 - fy), w01 = fx * (1 - fy), w10 = (1 - fx) * fy, w11 = fx * fy, d = a.data;
    for (let j = 0, i = 0; j < PAD; j++) for (let q = 0, p = (iy + j) * w + ix; q < PAD; q++, p++, i++) {
      patch[i] = d[p] * w00 + d[p + 1] * w01 + d[p + w] * w10 + d[p + w + 1] * w11;
    }
    let xx = 0, xy = 0, yy = 0;
    for (let j = 0, i = 0; j < SIZE; j++) for (let q = 0, p = (j + 1) * PAD + 1; q < SIZE; q++, p++, i++) {
      const dx = (patch[p + 1] - patch[p - 1]) * 0.5, dy = (patch[p + PAD] - patch[p - PAD]) * 0.5;
      gx[i] = dx; gy[i] = dy; base[i] = patch[p];
      xx += dx * dx; xy += dx * dy; yy += dy * dy;
    }
    const det = xx * yy - xy * xy, low = (xx + yy - Math.sqrt((xx - yy) * (xx - yy) + 4 * xy * xy)) / 2;
    if (low < 2 * AREA || det < 1) { if (L === 0) return -1; continue; }
    d = b.data;
    for (let n = 0; n < 8; n++) {
      const qx = px + vx - R, qy = py + vy - R;
      if (qx < 0 || qy < 0 || qx + SIZE + 1 >= w || qy + SIZE + 1 >= h) { if (L === 0) return -1; break; }
      ix = qx | 0; iy = qy | 0; fx = qx - ix; fy = qy - iy;
      w00 = (1 - fx) * (1 - fy); w01 = fx * (1 - fy); w10 = (1 - fx) * fy; w11 = fx * fy;
      let bx = 0, by = 0, sum = 0;
      for (let j = 0, i = 0; j < SIZE; j++) for (let q = 0, p = (iy + j) * w + ix; q < SIZE; q++, p++, i++) {
        const e = base[i] - (d[p] * w00 + d[p + 1] * w01 + d[p + w] * w10 + d[p + w + 1] * w11);
        bx += e * gx[i]; by += e * gy[i]; sum += e < 0 ? -e : e;
      }
      residual = sum / AREA;
      const ux = (yy * bx - xy * by) / det, uy = (xx * by - xy * bx) / det;
      vx += ux; vy += uy;
      if (ux * ux + uy * uy < 0.0009) break;
    }
  }
  out[0] = vx; out[1] = vy;
  return residual;
}
