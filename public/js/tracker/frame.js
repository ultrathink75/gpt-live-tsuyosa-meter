// 追跡に使う小さな画像。輝度は 3 段のピラミッド、色は半分の細かさで持つ。
// DOM に触れないので、Node の試験でも同じコードを使える。

export const TRACK_SIDE = 320;

/** 元の映像の縦横比を保った、追跡用の寸法（長い辺が 320、8 の倍数） */
export function trackSize(width, height, side = TRACK_SIDE) {
  const scale = side / Math.max(width, height, 1);
  const even = n => Math.max(48, Math.round(n * scale / 8) * 8);
  return [even(width), even(height)];
}

function half(src, w, h) {
  const W = w >> 1, H = h >> 1, out = new Uint8Array(W * H);
  for (let y = 0, o = 0; y < H; y++) {
    let a = y * 2 * w, b = a + w;
    for (let x = 0; x < W; x++, a += 2, b += 2) out[o++] = (src[a] + src[a + 1] + src[b] + src[b + 1] + 2) >> 2;
  }
  return { data:out, w:W, h:H };
}

export class Frame {
  /** @param {Uint8ClampedArray|Uint8Array} rgba */
  constructor(rgba, w, h, time) {
    this.w = w; this.h = h; this.time = time;
    const n = w * h, gray = new Uint8Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) gray[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
    const one = { data:gray, w, h }, two = half(gray, w, h), three = half(two.data, two.w, two.h);
    this.levels = [one, two, three];
    const cw = two.w, ch = two.h;
    this.cw = cw; this.ch = ch;
    this.u = new Uint8Array(cw * ch);
    this.v = new Uint8Array(cw * ch);
    for (let y = 0, o = 0; y < ch; y++) {
      let j = y * 2 * w * 4;
      for (let x = 0; x < cw; x++, j += 8, o++) {
        const g = two.data[o];
        this.u[o] = Math.min(255, Math.max(0, ((rgba[j + 2] + rgba[j + 6]) >> 1) - g + 256 >> 1));
        this.v[o] = Math.min(255, Math.max(0, ((rgba[j] + rgba[j + 4]) >> 1) - g + 256 >> 1));
      }
    }
  }

  /** 前のフレームとの違い（0〜1）。場面の切り替わりの判定に使う */
  difference(other) {
    const a = this.levels[2], b = other.levels[2];
    if (a.w !== b.w || a.h !== b.h) return 1;
    let sum = 0;
    for (let i = 0; i < a.data.length; i++) sum += Math.abs(a.data[i] - b.data[i]);
    return sum / a.data.length / 255;
  }

  /** 明るさの分布の違い（0〜1）。動きには鈍く、場面の切り替わりには鋭い */
  histogramDistance(other) {
    const a = this.histogram(), b = other.histogram();
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
    return sum / 2;
  }
  histogram() {
    if (this.hist) return this.hist;
    // 4×4 の区画ごとに 8 段階の分布を取り、配置の変化も見分ける
    const { data, w, h } = this.levels[2], hist = new Float32Array(16 * 8);
    for (let y = 0, i = 0; y < h; y++) {
      const row = Math.min(3, (y * 4 / h) | 0) * 4;
      for (let x = 0; x < w; x++, i++) hist[(row + Math.min(3, (x * 4 / w) | 0)) * 8 + (data[i] >> 5)]++;
    }
    for (let i = 0; i < hist.length; i++) hist[i] /= data.length;
    return this.hist = hist;
  }
}
