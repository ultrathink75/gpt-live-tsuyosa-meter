// 相関フィルター。被写体の見た目を覚え、「どこにいるか」と「どれくらい確かか」を返す。
// 種類を知らなくても、最初の枠だけで追える。
import { N, fft2, ifft2 } from "./fft.js";

const SAMPLES = N * 2;            // 切り出しは 64×64、特徴は 2×2 ごとに集めて 32×32
const BINS = 8;
export const CHANNELS = 1 + BINS + 2;   // 明るさ、輪郭の向き 8、色 2
const CELLS = N * N;
const LAMBDA = 0.01;

const hann = new Float32Array(CELLS);
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
  hann[y * N + x] = (0.5 - 0.5 * Math.cos(2 * Math.PI * (x + 0.5) / N)) * (0.5 - 0.5 * Math.cos(2 * Math.PI * (y + 0.5) / N));
}

const patch = new Float32Array((SAMPLES + 2) * (SAMPLES + 2));
const orientationX = new Float32Array(BINS), orientationY = new Float32Array(BINS);
for (let b = 0; b < BINS; b++) { orientationX[b] = Math.cos(2 * Math.PI * b / BINS); orientationY[b] = Math.sin(2 * Math.PI * b / BINS); }

function sample({ data, w, h }, x, y) {
  x = x < 0 ? 0 : x > w - 1.001 ? w - 1.001 : x;
  y = y < 0 ? 0 : y > h - 1.001 ? h - 1.001 : y;
  const ix = x | 0, iy = y | 0, fx = x - ix, fy = y - iy, p = iy * w + ix;
  const a = data[p] + (data[p + 1] - data[p]) * fx, b = data[p + w] + (data[p + w + 1] - data[p + w]) * fx;
  return a + (b - a) * fy;
}

/** 枠のまわりの余白を含む切り出し範囲。背景との違いも覚えるために広めに取る */
export function searchWindow(box) {
  const pad = (box.w + box.h) / 2;
  return { w:box.w + pad, h:box.h + pad };
}

/** 特徴を取り出す。戻り値は channel ごとに 32×32 */
export function extract(frame, cx, cy, ww, wh, out = new Float32Array(CELLS * CHANNELS)) {
  const step = Math.max(ww, wh) / SAMPLES;
  const level = step > 3 ? 2 : step > 1.5 ? 1 : 0, image = frame.levels[level], scale = 1 / (1 << level);
  const S = SAMPLES + 2, sx = ww / SAMPLES * scale, sy = wh / SAMPLES * scale;
  const x0 = (cx - ww / 2) * scale + sx * -0.5 - 0.5 * (1 - scale), y0 = (cy - wh / 2) * scale + sy * -0.5 - 0.5 * (1 - scale);
  for (let y = 0, i = 0; y < S; y++) for (let x = 0; x < S; x++, i++) patch[i] = sample(image, x0 + x * sx, y0 + y * sy);
  out.fill(0);
  let mean = 0;
  for (let y = 0; y < SAMPLES; y++) for (let x = 0; x < SAMPLES; x++) {
    const i = (y + 1) * S + x + 1, cell = (y >> 1) * N + (x >> 1);
    const gx = patch[i + 1] - patch[i - 1], gy = patch[i + S] - patch[i - S];
    out[cell] += patch[i]; mean += patch[i];
    const m = Math.sqrt(gx * gx + gy * gy);
    if (m < 1) continue;
    // 向きは隣り合う 2 つの区分へ分けて入れる
    let a = Math.atan2(gy, gx) * (BINS / (2 * Math.PI));
    if (a < 0) a += BINS;
    const b0 = a | 0, f = a - b0;
    out[CELLS * (1 + b0 % BINS) + cell] += m * (1 - f);
    out[CELLS * (1 + (b0 + 1) % BINS) + cell] += m * f;
  }
  mean /= SAMPLES * SAMPLES;
  let variance = 0;
  for (let c = 0; c < CELLS; c++) { const v = out[c] / 4 - mean; out[c] = v; variance += v * v; }
  const gain = 0.5 / (Math.sqrt(variance / CELLS) + 8);
  for (let c = 0; c < CELLS; c++) out[c] *= gain;
  // 輪郭の強さは、まわりの明暗に左右されないよう区画ごとにそろえる
  for (let c = 0; c < CELLS; c++) {
    let sum = 0;
    for (let b = 1; b <= BINS; b++) { const v = out[CELLS * b + c]; sum += v * v; }
    const k = 1 / (Math.sqrt(sum) + 24);
    for (let b = 1; b <= BINS; b++) out[CELLS * b + c] *= k;
  }
  const cu = { data:frame.u, w:frame.cw, h:frame.ch }, cv = { data:frame.v, w:frame.cw, h:frame.ch };
  const base = CELLS * (1 + BINS);
  for (let y = 0, c = 0; y < N; y++) for (let x = 0; x < N; x++, c++) {
    const px = (cx - ww / 2 + (x + 0.5) * ww / N) / 2 - 0.5, py = (cy - wh / 2 + (y + 0.5) * wh / N) / 2 - 0.5;
    out[base + c] = (sample(cu, px, py) - 128) / 40;
    out[base + CELLS + c] = (sample(cv, px, py) - 128) / 40;
  }
  for (let k = 0; k < CHANNELS; k++) for (let c = 0; c < CELLS; c++) out[k * CELLS + c] *= hann[c];
  return out;
}

/** 実数の 2 チャンネルを 1 回の変換にまとめて、全チャンネルの周波数成分を得る */
const workR = new Float64Array(CELLS), workI = new Float64Array(CELLS);
function spectrum(features, re, im) {
  for (let k = 0; k < CHANNELS; k += 2) {
    const pair = k + 1 < CHANNELS;
    for (let c = 0; c < CELLS; c++) { workR[c] = features[k * CELLS + c]; workI[c] = pair ? features[(k + 1) * CELLS + c] : 0; }
    fft2(workR, workI);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const p = y * N + x, q = ((N - y) % N) * N + (N - x) % N;
      re[k * CELLS + p] = (workR[p] + workR[q]) / 2; im[k * CELLS + p] = (workI[p] - workI[q]) / 2;
      if (pair) { re[(k + 1) * CELLS + p] = (workI[p] + workI[q]) / 2; im[(k + 1) * CELLS + p] = (workR[q] - workR[p]) / 2; }
    }
  }
}

// 枠の大きさに応じた、中心だけが高い目標の形
function target(box, window) {
  const re = new Float64Array(CELLS), im = new Float64Array(CELLS);
  const sx = Math.max(0.8, box.w / window.w * N * 0.1), sy = Math.max(0.8, box.h / window.h * N * 0.1);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const dx = (x + N / 2) % N - N / 2, dy = (y + N / 2) % N - N / 2;
    re[y * N + x] = Math.exp(-0.5 * (dx * dx / (sx * sx) + dy * dy / (sy * sy)));
  }
  fft2(re, im);
  return { re, im };
}

const features = new Float32Array(CELLS * CHANNELS);

/** 切り出した範囲の周波数成分。同じ範囲を 2 つのフィルターで使い回す */
export class Spectrum {
  constructor() {
    this.re = new Float32Array(CELLS * CHANNELS);
    this.im = new Float32Array(CELLS * CHANNELS);
    this.w = this.h = 0;
  }
  read(frame, box, scale = 1) {
    const window = searchWindow(box);
    this.w = window.w * scale; this.h = window.h * scale;
    spectrum(extract(frame, box.x + box.w / 2, box.y + box.h / 2, this.w, this.h, features), this.re, this.im);
    return this;
  }
}

export class CorrelationFilter {
  constructor(box, spec) {
    this.goal = target(box, searchWindow(box));
    this.numR = new Float32Array(CELLS * CHANNELS);
    this.numI = new Float32Array(CELLS * CHANNELS);
    this.den = new Float32Array(CELLS);
    this.learn(spec, 1);
  }
  learn(spec, rate) {
    const { re, im } = this.goal, keep = 1 - rate, sum = workR.fill(0), specR = spec.re, specI = spec.im, { numR, numI, den } = this;
    for (let k = 0; k < CHANNELS; k++) for (let c = 0, p = k * CELLS; c < CELLS; c++, p++) {
      const a = specR[p], b = specI[p], g = re[c], q = im[c];
      numR[p] = keep * numR[p] + rate * (g * a + q * b);
      numI[p] = keep * numI[p] + rate * (g * b - q * a);
      sum[c] += a * a + b * b;
    }
    for (let c = 0; c < CELLS; c++) den[c] = keep * den[c] + rate * sum[c];
  }
  /** 切り出しの中のどこにいるか。dx, dy は画素、peak は確からしさ（1 前後が最良）、sharp は山の鋭さ */
  locate(spec) {
    const { numR, numI, den } = this, specR = spec.re, specI = spec.im;
    workR.fill(0); workI.fill(0);
    for (let k = 0; k < CHANNELS; k++) for (let c = 0, p = k * CELLS; c < CELLS; c++, p++) {
      const a = numR[p], b = numI[p], x = specR[p], y = specI[p];
      workR[c] += a * x + b * y; workI[c] += a * y - b * x;
    }
    for (let c = 0; c < CELLS; c++) { const k = 1 / (den[c] + LAMBDA * CELLS); workR[c] *= k; workI[c] *= k; }
    ifft2(workR, workI);
    let best = 0;
    for (let c = 1; c < CELLS; c++) if (workR[c] > workR[best]) best = c;
    const px = best % N, py = best / N | 0, at = (x, y) => workR[((y + N) % N) * N + (x + N) % N];
    const peak = workR[best];
    const refine = (a, b, c) => { const d = a - 2 * b + c; return d < -1e-9 ? Math.max(-0.5, Math.min(0.5, 0.5 * (a - c) / d)) : 0; };
    const fx = refine(at(px - 1, py), peak, at(px + 1, py)), fy = refine(at(px, py - 1), peak, at(px, py + 1));
    // 山の周囲を除いた平均とばらつきに対する高さ
    let mean = 0, square = 0, n = 0;
    for (let y = 0, c = 0; y < N; y++) {
      const nearY = Math.abs((y - py + N + N / 2) % N - N / 2) <= 5;
      for (let x = 0; x < N; x++, c++) {
        if (nearY && Math.abs((x - px + N + N / 2) % N - N / 2) <= 5) continue;
        const v = workR[c]; mean += v; square += v * v; n++;
      }
    }
    mean /= n;
    const sharp = (peak - mean) / (Math.sqrt(Math.max(1e-12, square / n - mean * mean)) + 1e-6);
    const wrap = v => v > N / 2 ? v - N : v;
    return { dx:(wrap(px) + fx) * spec.w / N, dy:(wrap(py) + fy) * spec.h / N, peak, sharp };
  }
}
