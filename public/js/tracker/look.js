// 枠の中の絵柄を 12×12 点で覚え、次のコマと比べる。部屋の中のテレビのように、画面の一部だけが切り替わったことを見分ける。
const GRID = 12, COUNT = GRID * GRID;

function sample({ data, w, h }, x, y) {
  x = x < 0 ? 0 : x > w - 1.001 ? w - 1.001 : x;
  y = y < 0 ? 0 : y > h - 1.001 ? h - 1.001 : y;
  const ix = x | 0, iy = y | 0, fx = x - ix, fy = y - iy, p = iy * w + ix;
  const a = data[p] + (data[p + 1] - data[p]) * fx, b = data[p + w] + (data[p + w + 1] - data[p + w]) * fx;
  return a + (b - a) * fy;
}

export function look(frame, box) {
  const step = Math.max(box.w, box.h) / GRID, level = step > 5 ? 2 : step > 2.2 ? 1 : 0, image = frame.levels[level], k = 1 / (1 << level), off = 0.5 * (1 - k);
  const u = { data:frame.u, w:frame.cw, h:frame.ch }, v = { data:frame.v, w:frame.cw, h:frame.ch }, out = new Float32Array(COUNT * 3);
  for (let j = 0, n = 0; j < GRID; j++) for (let i = 0; i < GRID; i++, n += 3) {
    const x = box.x + box.w * (0.06 + 0.88 * (i + 0.5) / GRID), y = box.y + box.h * (0.06 + 0.88 * (j + 0.5) / GRID);
    out[n] = sample(image, x * k - off, y * k - off);
    out[n + 1] = sample(u, x / 2 - 0.25, y / 2 - 0.25);
    out[n + 2] = sample(v, x / 2 - 0.25, y / 2 - 0.25);
  }
  return out;
}

/** likeness は絵柄の似かた（-1〜1。明るさ全体の変化には左右されない）、amount は明るさと色の変化（0〜） */
export function change(a, b) {
  let meanA = 0, meanB = 0;
  for (let n = 0; n < a.length; n += 3) { meanA += a[n]; meanB += b[n]; }
  meanA /= COUNT; meanB /= COUNT;
  let both = 0, inA = 0, inB = 0, amount = 0;
  for (let n = 0; n < a.length; n += 3) {
    const p = a[n] - meanA, q = b[n] - meanB;
    both += p * q; inA += p * p; inB += q * q;
    amount += Math.abs(a[n] - b[n]) + Math.abs(a[n + 1] - b[n + 1]) + Math.abs(a[n + 2] - b[n + 2]);
  }
  const still = COUNT * 36;   // のっぺりした絵柄どうしを「似ていない」と読み違えないための下駄
  return { likeness:both / Math.sqrt((inA + still) * (inB + still)), amount:amount / COUNT / 255 };
}
