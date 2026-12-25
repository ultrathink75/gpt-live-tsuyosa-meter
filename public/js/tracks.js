// 追跡の窓口。映像のコマを受け取り、被写体の枠を保ち続ける。
// 判定には 1〜2 秒かかるので、撮った瞬間の枠から「いま」まで早送りして追いつかせる。
import { FlowTracker } from "./tracker/flow.js";
import { Smooth, toPixels, toUnit } from "./tracker/geometry.js";
import { iou } from "./board.js";

const LOG_MS = 9000, LOG_STEP = 70;     // 早送り用に溜めるコマ
const GONE_S = 1.6;                      // 見失ってから、表示を消すまでの秒数
const CUT_HISTOGRAM = 0.38, CUT_DIFFERENCE = 0.16;   // 公開動画で測ると、続きのコマは最大 0.26／0.13、場面の切り替わりは最小 0.52／0.24
const GHOST_MS = 900;                    // 切り替わりで消した相手を、同じ場所に戻ってくるか見張る時間。画面が光っただけなら、測り直さずに戻せる
const SLICE_MS = 7;                      // 早送りで 1 回に使う時間。画面の動きを止めない

const breathe = () => new Promise(resolve => setTimeout(resolve, 0));

export class Tracks {
  /**
   * @param {{onLeave?:(id:string)=>void, onReturn?:(id:string)=>void, onFallback?:(reason:"slow"|"broken")=>void, now?:()=>number}} options
   *   onLeave は表示を消すとき、onReturn は場面が元に戻って追跡を続けられたとき、onFallback は高精度のエンジンをやめたとき
   */
  constructor({ onLeave = () => {}, onReturn = () => {}, onFallback = () => {}, now = () => performance.now() } = {}) {
    this.onLeave = onLeave; this.onReturn = onReturn; this.onFallback = onFallback; this.now = now;
    this.flow = new FlowTracker();
    this.mask = null;
    this.log = [];
    this.last = null;
    this.items = new Map();     // 被写体の ID → { box, smooth, seen, lost, score }
    this.joining = new Map();   // 早送り中
    this.ghosts = new Map();    // 切り替わりで消した相手 → { track, item, at, reach }
    this.cutAt = -Infinity;
    this.ms = 0;
  }
  get engine() { return this.mask ? "mask" : "flow"; }
  get size() { return this.items.size + this.joining.size; }

  /** 高精度のエンジンに切り替える。追っている相手は、いまの枠のまま引き継ぐ */
  useMask(engine) {
    this.mask = engine;
    try { for (const [id, item] of this.items) engine.add(id, item.box); } catch { return this.dropMask("broken"); }
    this.flow.clear();
  }
  dropMask(reason = "") {
    const old = this.mask;
    this.mask = null;
    if (!old) return;
    if (this.last) for (const [id, item] of this.items) if (!item.lost) this.flow.add(id, toPixels(item.box, this.last.w, this.last.h), this.last);
    this.flow.frame = this.last;
    old.close();
    if (reason) this.onFallback(reason);
  }

  /**
   * 新しいコマ。pin を付けたコマは、早送りの出発点として必ず残す。
   * @param {import("./tracker/frame.js").Frame} frame
   * @param {{pin?:boolean, source?:any}} options source は高精度エンジンに渡す元の映像
   */
  push(frame, { pin = false, source = null } = {}) {
    const prev = this.last;
    if (prev && (prev.w !== frame.w || prev.h !== frame.h)) this.reset();
    else if (prev && frame.time - prev.time < 900 && frame.histogramDistance(prev) > CUT_HISTOGRAM && frame.difference(prev) > CUT_DIFFERENCE) this.cut(frame);
    this.last = frame;
    const tail = this.log.at(-1);
    if (pin || !tail || frame.time - tail.time >= LOG_STEP) this.log.push(frame);
    while (this.log.length > 1 && frame.time - this.log[0].time > LOG_MS) this.log.shift();
    const started = this.now();
    if (this.mask) {
      const engine = this.mask;
      if (source) void engine.update(source, frame.time).then(done => {
        if (!done || this.mask !== engine) return;
        this.settle(frame.time);
        // 1 秒に 8 コマを切るほど遅い端末では、標準のほうが滑らかに付いていける
        if (engine.count > 40 && engine.ms > 125) this.dropMask("slow");
      }, () => { if (this.mask === engine) this.dropMask("broken"); });
    } else {
      this.flow.update(frame);
      this.settle(frame.time);
      if (this.ghosts.size) this.#haunt(frame);
    }
    this.ms += (this.now() - started - this.ms) * 0.08;
  }

  settle(time) {
    const { w, h } = this.last, results = this.mask ? this.mask.results() : this.flow.results().map(r => ({ ...r, box:toUnit(r.box, w, h) }));
    for (const r of results) {
      const item = this.items.get(r.id);
      if (!item) continue;
      if (r.cut) { this.#ghost(r.id, time, 1); continue; }
      const dt = item.seen === null ? 0 : (time - item.seen) / 1000;
      if (!r.lost) {
        item.seen = time;
        const s = item.smooth;
        const cx = s.cx.next(r.box.x + r.box.w / 2, dt), cy = s.cy.next(r.box.y + r.box.h / 2, dt), bw = s.w.next(r.box.w, dt), bh = s.h.next(r.box.h, dt);
        item.box = { x:cx - bw / 2, y:cy - bh / 2, w:bw, h:bh };
      }
      item.raw = r.box; item.lost = r.lost; item.score = r.score;
      if (r.lost && r.lostFor > GONE_S) this.drop(r.id, true);
    }
    // 2 つの枠が同じ相手に重なったら、確かなほうだけを残す
    const list = [...this.items].filter(([, i]) => !i.lost);
    for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
      if (!this.items.has(list[a][0]) || !this.items.has(list[b][0]) || iou(list[a][1].box, list[b][1].box) < 0.72) { list[b][1].overlap = 0; continue; }
      const weak = list[a][1].score < list[b][1].score - 0.1 || (Math.abs(list[a][1].score - list[b][1].score) <= 0.1 && list[a][1].since > list[b][1].since) ? list[a] : list[b];
      weak[1].overlap = (weak[1].overlap ?? 0) + 1;
      if (weak[1].overlap > 12) this.drop(weak[0], true);
    }
  }

  /** 撮影した瞬間に、だれがどこにいたか。判定結果との照合に使う */
  positions() { return new Map([...this.items].filter(([, i]) => !i.lost).map(([id, i]) => [id, i.box])); }

  /**
   * time の時点で box にいた相手を追い始める。追いついたら true、途中で見失ったら false。
   * すでに追っている相手なら、枠を取り直してずれを消す。
   */
  async anchor(id, box, time) {
    const token = {};
    this.joining.set(id, token);
    const stale = () => this.joining.get(id) !== token;
    try {
      const start = this.log.reduce((best, f, i) => Math.abs(f.time - time) < Math.abs(this.log[best].time - time) ? i : best, 0), from = this.log[start];
      if (!from || Math.abs(from.time - time) > 400 || this.cutAt > time) return false;
      const runner = new FlowTracker();
      runner.add(id, toPixels(box, from.w, from.h), from);
      runner.frame = from;
      let at = from.time, sliceAt = this.now();
      while (runner.frame !== this.last) {
        const next = this.log.find(f => f.time > at) ?? this.last;
        runner.update(next);
        at = next.time;
        if (this.now() - sliceAt > SLICE_MS) { await breathe(); sliceAt = this.now(); }
        if (stale() || this.cutAt > time) return false;
      }
      const track = runner.tracks.get(id);
      if (track.lost) return false;
      const { w, h } = this.last, unit = toUnit(track.box, w, h), old = this.items.get(id);
      try { this.mask?.add(id, unit); } catch { this.dropMask("broken"); }
      if (!this.mask) this.flow.tracks.set(id, track);
      this.ghosts.delete(id);
      // 取り直した枠へは、いきなり飛ばず滑らかに寄せる
      const smooth = old?.smooth ?? { cx:new Smooth(), cy:new Smooth(), w:new Smooth(0.9, 2.5), h:new Smooth(0.9, 2.5) };
      this.items.set(id, { box:old?.box ?? unit, raw:unit, smooth, seen:old?.seen ?? null, since:old?.since ?? this.last.time, lost:false, score:1, overlap:0 });
      if (!old) this.settle(this.last.time);
      return true;
    } finally { if (!stale()) this.joining.delete(id); }
  }

  /** 表示はすぐに消すが、見た目は少しのあいだ覚えておく */
  #ghost(id, time, reach) {
    const track = this.flow.tracks.get(id), item = this.items.get(id);
    if (track && item && !this.mask) this.ghosts.set(id, { track, item, at:time, reach });
    this.items.delete(id);
    this.flow.remove(id);
    this.onLeave(id);
  }
  #haunt(frame) {
    for (const [id, g] of this.ghosts) {
      if (frame.time - g.at > GHOST_MS || this.items.has(id)) { this.ghosts.delete(id); continue; }
      // 遠くまで探すのは最初だけ。長く探すと、次の場面の似た相手に付いてしまう
      if (!g.track.returns(frame, frame.time - g.at < 260 ? g.reach : 0.15)) continue;
      this.ghosts.delete(id);
      const box = toUnit(g.track.box, frame.w, frame.h);
      if ([...this.items.values()].some(i => iou(i.box, box) > 0.5)) continue;
      this.items.set(id, { ...g.item, seen:frame.time, lost:false, score:0.8, overlap:0 });
      this.flow.tracks.set(id, g.track);
      this.onReturn(id);
    }
  }

  drop(id, notify = false) {
    this.joining.delete(id);
    this.ghosts.delete(id);
    this.flow.remove(id);
    this.mask?.remove(id);
    if (this.items.delete(id) && notify) this.onLeave(id);
  }
  /** 画面全体の場面が切り替わった。追っていた枠はすべて無効になる */
  cut(frame) {
    this.cutAt = frame.time;
    for (const [id, item] of [...this.items]) { if (!item.lost) this.#ghost(id, frame.time, 0.15); }
    const kept = this.ghosts;
    this.ghosts = new Map();
    this.reset(false);
    this.ghosts = kept;
  }
  reset(forget = true) {
    const ids = [...this.items.keys()];
    this.joining.clear();
    this.ghosts.clear();
    this.items.clear();
    this.flow.clear();
    this.flow.frame = null;
    this.mask?.clear();
    this.log = [];
    if (forget) this.last = null;
    for (const id of ids) this.onLeave(id);
  }
  /** 描画に使う枠 */
  view() { return [...this.items].map(([id, i]) => ({ id, box:i.box, lost:i.lost, score:i.score })); }
}
