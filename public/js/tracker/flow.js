// 標準の追跡エンジン。特徴点の動き（lucas.js）で細かく動かし、見た目の照合（filter.js）でずれを直す。
// 種類を問わず追え、どのブラウザでも動く。枠は画素の {x,y,w,h}。
import { trackPoint } from "./lucas.js";
import { CorrelationFilter, Spectrum } from "./filter.js";
import { change, look } from "./look.js";

const GRID = 6;
// 係数は、公開の評価用動画 3 本（david・dudek・faceocc2）の正解の枠と比べて決めた（docs/tracking.md）
export const TUNE = {
  rate: 0.018,          // 1 コマ（1/30 秒）あたりの覚え直しの速さ
  anchorRate: 0.0015,   // 最初の見た目を忘れる速さ
  sure: 0.45,           // 平均に対する確からしさ。これより低いと覚え直さない
  weak: 0.28,           // これより低い状態が続いたら見失いとする
  sharp: 5,             // 山の鋭さの下限
  patience: 0.45,       // 見失いと決めるまでの秒数
  flowScale: 0.5,       // 特徴点の広がりから求めた大きさの変化を、どれだけ信じるか
  scaleStep: 1.05,      // 見た目の照合で比べる大きさの差
  cutLikeness: 0.45,    // 1 コマのあいだに、枠の中の絵柄がここまで似なくなり、
  cutChange: 0.16,      // 明るさと色もこれだけ変わったら、そこだけ場面が切り替わったとみなす（部屋の中のテレビなど）
  backPeak: 0.6,        // 切り替わりで消した相手を「戻った」と認める確からしさと、
  backSharp: 13,        // 山の鋭さ
};

const median = (list, n = list.length) => {
  if (!n) return 0;
  const a = list.subarray ? list.slice(0, n).sort() : list.slice(0, n).sort((x, y) => x - y);
  return n % 2 ? a[n >> 1] : (a[n / 2 - 1] + a[n / 2]) / 2;
};
const forward = new Float32Array(2), backward = new Float32Array(2);
const xs = new Float32Array(GRID * GRID), ys = new Float32Array(GRID * GRID), us = new Float32Array(GRID * GRID), vs = new Float32Array(GRID * GRID);
const errors = new Float32Array(GRID * GRID), kept = new Uint8Array(GRID * GRID), ratios = new Float32Array(GRID ** 4);

/** 範囲の中の点を前後のコマで追い、動きと大きさの変化の中央値を返す */
export function flowOf(prev, next, box, inner = 0.8, guess = null) {
  let n = 0;
  const x0 = box.x + box.w * (1 - inner) / 2, y0 = box.y + box.h * (1 - inner) / 2;
  for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) {
    // 四隅は背景のことが多いので、だ円の内側だけを使う
    const ex = (i + 0.5) / GRID * 2 - 1, ey = (j + 0.5) / GRID * 2 - 1;
    if (ex * ex + ey * ey > 1.05) continue;
    const x = x0 + box.w * inner * (i + 0.5) / GRID, y = y0 + box.h * inner * (j + 0.5) / GRID;
    if (trackPoint(prev, next, x, y, guess, forward) < 0) continue;
    const u = forward[0], v = forward[1];
    if (trackPoint(next, prev, x + u, y + v, [-u, -v], backward) < 0) continue;
    xs[n] = x; ys[n] = y; us[n] = u; vs[n] = v;
    errors[n++] = Math.hypot(u + backward[0], v + backward[1]);
  }
  if (n < 5) return null;
  const limit = Math.max(0.3, Math.min(3, median(errors, n) * 1.5));
  let m = 0;
  for (let i = 0; i < n; i++) if (errors[i] <= limit) { xs[m] = xs[i]; ys[m] = ys[i]; us[m] = us[i]; vs[m] = vs[i]; m++; }
  if (m < 5) return null;
  const dx = median(us, m), dy = median(vs, m);
  // ばらつきが大きい点は、別の物か誤りとみなして外す
  for (let i = 0; i < m; i++) errors[i] = Math.hypot(us[i] - dx, vs[i] - dy);
  const spread = median(errors, m), near = Math.max(0.6, spread * 2.5);
  let q = 0;
  for (let i = 0; i < m; i++) kept[i] = errors[i] <= near ? (q++, 1) : 0;
  let r = 0;
  for (let i = 0; i < m; i++) if (kept[i]) for (let j = i + 1; j < m; j++) if (kept[j]) {
    const before = Math.hypot(xs[i] - xs[j], ys[i] - ys[j]);
    if (before < Math.max(6, (box.w + box.h) * 0.12)) continue;
    ratios[r++] = Math.hypot(xs[i] + us[i] - xs[j] - us[j], ys[i] + vs[i] - ys[j] - vs[j]) / before;
  }
  return { dx, dy, scale:r >= 6 ? median(ratios, r) : 1, spread, count:q, share:q / n };
}

const AROUND = [[1, 0], [-1, 0], [0, -1], [0, 1], [1, -1], [-1, -1], [1, 1], [-1, 1]];
// 切り出しの置き場。1 コマの処理の中だけで使い回す
const seen = new Spectrum(), resized = new Spectrum();

const moveBox = (box, dx, dy, scale = 1) => {
  const w = box.w * scale, h = box.h * scale;
  return { x:box.x + box.w / 2 + dx - w / 2, y:box.y + box.h / 2 + dy - h / 2, w, h };
};

class Track {
  constructor(id, box, frame) {
    this.id = id;
    this.reset(box, frame);
  }
  reset(box, frame) {
    this.box = { ...box };
    this.start = { w:box.w, h:box.h };
    seen.read(frame, box);
    this.filter = new CorrelationFilter(box, seen);
    this.anchor = new CorrelationFilter(box, seen);
    this.expected = 0.8;
    this.score = 1;
    this.weakFor = 0;
    this.lost = this.cut = false;
    this.lostFor = 0;
    this.velocity = [0, 0];
    this.beat = 0;
    this.search = 0;
    this.look = look(frame, this.box);
  }
  /** 2 つのフィルターの答えを合わせる。anchor は最初の姿、filter は最近の姿 */
  match(frame, box) {
    seen.read(frame, box);
    const a = this.filter.locate(seen), b = this.anchor.locate(seen);
    const far = Math.hypot(a.dx - b.dx, a.dy - b.dy) > (box.w + box.h) * 0.12;
    if (far) return a.peak >= b.peak * 0.9 ? a : b;
    const wa = Math.max(0.01, a.peak), wb = Math.max(0.01, b.peak) * 0.6, s = wa + wb;
    return { dx:(a.dx * wa + b.dx * wb) / s, dy:(a.dy * wa + b.dy * wb) / s, peak:Math.max(a.peak, b.peak), sharp:Math.max(a.sharp, b.sharp) };
  }
  step(prev, frame, camera, dt) {
    if (this.lost) return this.find(frame, dt, camera);
    const flow = flowOf(prev, frame, this.box, 0.8, this.velocity);
    let box = this.box;
    const size = (box.w + box.h) / 2;
    if (flow && flow.share > 0.3) {
      const scale = Math.min(1.06, Math.max(0.94, 1 + (flow.scale - 1) * TUNE.flowScale));
      box = moveBox(box, flow.dx, flow.dy, scale);
      this.velocity = [flow.dx, flow.dy];
    } else {
      const [dx, dy] = camera ? [camera.dx, camera.dy] : [0, 0];
      box = moveBox(box, dx, dy);
      this.velocity = [0, 0];
    }
    const c = change(this.look, look(frame, box));
    if (c.likeness < TUNE.cutLikeness && c.amount > TUNE.cutChange) { this.cut = true; this.lose(); return; }
    let found = this.match(frame, box);
    // 大きさは 1 コマおきに、少し大きい場合と小さい場合を比べる
    this.beat++;
    const other = this.beat % 2 ? TUNE.scaleStep : 1 / TUNE.scaleStep, alternative = this.filter.locate(resized.read(frame, box, other));
    let scale = 1;
    if (alternative.peak > found.peak * 1.02 && alternative.sharp > TUNE.sharp) { scale = 1 + (other - 1) * 0.5; found = alternative; }
    const relative = found.peak / this.expected;
    if (relative > TUNE.weak && found.sharp > TUNE.sharp) {
      const pull = Math.min(1, Math.max(0.35, relative));
      box = moveBox(box, found.dx * pull, found.dy * pull, scale);
    }
    const grown = box.w / this.start.w;
    if (grown > 6 || grown < 1 / 6 || box.w < 6 || box.h < 6) { this.lose(); return; }
    this.box = box;
    this.score += (Math.min(1, Math.max(0, relative)) - this.score) * 0.3;
    if (relative > TUNE.sure && found.sharp > TUNE.sharp) {
      const k = Math.min(2, dt * 30);
      this.expected += (found.peak - this.expected) * 0.02 * k;
      seen.read(frame, box);
      this.filter.learn(seen, 1 - (1 - TUNE.rate) ** k);
      if (relative > 0.8) this.anchor.learn(seen, 1 - (1 - TUNE.anchorRate) ** k);
      this.weakFor = 0;
    } else if (relative < TUNE.weak || found.sharp < TUNE.sharp) {
      this.weakFor += dt;
      if (this.weakFor > TUNE.patience) this.lose();
    } else this.weakFor = Math.max(0, this.weakFor - dt);
    // 中心が画面の外へ出たら見失い
    const cx = this.box.x + this.box.w / 2, cy = this.box.y + this.box.h / 2;
    if (cx < -size * 0.1 || cy < -size * 0.1 || cx > frame.w + size * 0.1 || cy > frame.h + size * 0.1) this.lose();
    this.look = look(frame, this.box);
  }
  lose() {
    this.lost = true;
    this.lostFor = 0;
    this.score = 0;
    this.search = 0;
    this.velocity = [0, 0];
  }
  /** 切り替わりで消した相手が、同じ姿で戻ったか。光の点滅や、すばやい動きで一瞬だけ見失ったときに使う。reach は離れてよい距離 */
  returns(frame, reach) {
    const size = this.box.w + this.box.h;
    let box = this.box, found = this.match(frame, box);
    // すばやく動いた相手は、まわりの 8 か所を 1 コマに 2 か所ずつ見る
    for (let i = 0; reach > 0.5 && i < 2; i++) {
      const [u, v] = AROUND[this.search++ % 8], next = moveBox(this.box, u * this.box.w * 0.8, v * this.box.h * 0.8), other = this.match(frame, next);
      if (other.peak > found.peak) { found = other; box = next; }
    }
    // 離れた所で見つかったら、そこを中心に見直してから決める
    if (Math.hypot(found.dx, found.dy) > size * 0.06 && found.peak > this.expected * 0.35) { box = moveBox(box, found.dx, found.dy); found = this.match(frame, box); }
    box = moveBox(box, found.dx, found.dy);
    if (found.peak < this.expected * TUNE.backPeak || found.sharp < TUNE.backSharp || Math.hypot(box.x - this.box.x, box.y - this.box.y) > size * reach) return false;
    this.box = box;
    this.lost = this.cut = false;
    this.weakFor = this.lostFor = 0;
    this.score = 0.8;
    this.look = look(frame, this.box);
    return true;
  }
  /** 見失ったあと、最後の場所の近くから順に画面全体を探す */
  find(frame, dt, camera) {
    this.lostFor += dt;
    if (camera) this.box = moveBox(this.box, camera.dx, camera.dy);
    const { w, h } = this.box, cx = this.box.x + w / 2, cy = this.box.y + h / 2;
    const sx = Math.max(12, w * 0.7), sy = Math.max(12, h * 0.7), places = [];
    for (let y = h / 2; y < frame.h + sy / 2; y += sy) for (let x = w / 2; x < frame.w + sx / 2; x += sx) places.push([Math.min(x, frame.w - w / 3), Math.min(y, frame.h - h / 3)]);
    places.sort((a, b) => Math.hypot(a[0] - cx, a[1] - cy) - Math.hypot(b[0] - cx, b[1] - cy));
    places.unshift([cx, cy]);
    let best = null;
    for (let i = 0; i < 5; i++) {
      const [x, y] = places[this.search++ % places.length], at = { x:x - w / 2, y:y - h / 2, w, h };
      seen.read(frame, at);
      const r = this.anchor.locate(seen), q = this.filter.locate(seen), m = r.peak > q.peak ? r : q;
      if (!best || m.peak > best.peak) best = { ...m, at };
    }
    if (best.peak < this.expected * 0.5 || best.sharp < TUNE.sharp * 1.3) return;
    const box = moveBox(best.at, best.dx, best.dy), again = this.match(frame, box);
    if (again.peak < this.expected * 0.6 || again.sharp < TUNE.sharp * 1.5) return;
    this.box = moveBox(box, again.dx, again.dy);
    this.lost = false;
    this.weakFor = 0;
    this.score = 0.6;
    this.look = look(frame, this.box);
  }
}

export class FlowTracker {
  constructor() { this.tracks = new Map(); this.frame = null; }
  /** frame の時点の box から追い始める。frame は最後に update へ渡したコマ、または次に渡すコマ */
  add(id, box, frame = this.frame) {
    this.tracks.set(id, new Track(id, box, frame));
    if (!this.frame) this.frame = frame;
  }
  remove(id) { this.tracks.delete(id); }
  clear() { this.tracks.clear(); }
  update(frame) {
    const prev = this.frame;
    this.frame = frame;
    if (!prev || prev === frame || !this.tracks.size || prev.w !== frame.w || prev.h !== frame.h) return;
    const dt = Math.min(0.5, Math.max(0.005, (frame.time - prev.time) / 1000));
    // カメラ自体の動き。画面全体の点から求める
    const camera = flowOf(prev, frame, { x:0, y:0, w:frame.w, h:frame.h }, 0.92);
    for (const track of this.tracks.values()) track.step(prev, frame, camera, dt);
  }
  /** @returns {{id:any, box:{x:number,y:number,w:number,h:number}, score:number, lost:boolean, lostFor:number, cut:boolean}[]} */
  results() {
    return [...this.tracks.values()].map(t => ({ id:t.id, box:t.box, score:t.score, lost:t.lost, lostFor:t.lostFor, cut:t.cut }));
  }
}
