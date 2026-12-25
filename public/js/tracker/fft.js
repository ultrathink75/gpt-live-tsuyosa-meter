// 32×32 の複素フーリエ変換。相関フィルター（filter.js）が使う。
export const N = 32;
const BITS = 5;
const cos = new Float64Array(N / 2), sin = new Float64Array(N / 2), reverse = new Uint8Array(N);
for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / N); sin[i] = Math.sin(2 * Math.PI * i / N); }
for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < BITS; b++) if (i >> b & 1) r |= 1 << (BITS - 1 - b); reverse[i] = r; }

const lineR = new Float64Array(N), lineI = new Float64Array(N);

function transform(re, im, start, stride, sign) {
  for (let i = 0; i < N; i++) { const p = start + reverse[i] * stride; lineR[i] = re[p]; lineI[i] = im[p]; }
  for (let size = 2; size <= N; size <<= 1) {
    const halfSize = size >> 1, step = N / size;
    for (let i = 0; i < N; i += size) {
      for (let j = 0, k = 0; j < halfSize; j++, k += step) {
        const wr = cos[k], wi = sign * sin[k], a = i + j, b = a + halfSize;
        const xr = lineR[b] * wr - lineI[b] * wi, xi = lineR[b] * wi + lineI[b] * wr;
        lineR[b] = lineR[a] - xr; lineI[b] = lineI[a] - xi;
        lineR[a] += xr; lineI[a] += xi;
      }
    }
  }
  for (let i = 0; i < N; i++) { const p = start + i * stride; re[p] = lineR[i]; im[p] = lineI[i]; }
}

export function fft2(re, im) {
  for (let y = 0; y < N; y++) transform(re, im, y * N, 1, -1);
  for (let x = 0; x < N; x++) transform(re, im, x, N, -1);
}
export function ifft2(re, im) {
  for (let y = 0; y < N; y++) transform(re, im, y * N, 1, 1);
  for (let x = 0; x < N; x++) transform(re, im, x, N, 1);
  const k = 1 / (N * N);
  for (let i = 0; i < re.length; i++) { re[i] *= k; im[i] *= k; }
}
