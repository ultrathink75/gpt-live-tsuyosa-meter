// 高精度の追跡エンジン。Google の MediaPipe MaskTracker（EdgeTAM）を、この端末の中だけで動かす。
// 使えるのは WebGPU と WebAssembly の JSPI がそろったブラウザだけ。使えなければ flow.js のまま続ける。
import { frameBox } from "./geometry.js";

const VENDOR = "/vendor/mediapipe/";
const CACHE = "tsuyosa-model";

export function maskSupport() {
  const missing = [];
  if (!globalThis.navigator?.gpu) missing.push("WebGPU");
  if (typeof WebAssembly !== "object" || !("Suspending" in WebAssembly)) missing.push("WebAssembly JSPI");
  return { ok:!missing.length, missing };
}

/** モデルが端末に残っているか */
export const modelKept = async url => !!await (await globalThis.caches?.open(CACHE).catch(() => null))?.match(url).catch(() => null);

/** モデル（約 37MB）を取り、次からは端末に残した物を使う */
export async function loadModel({ url, bytes }, { onProgress = () => {}, signal } = {}) {
  const store = await globalThis.caches?.open(CACHE).catch(() => null);
  const kept = await store?.match(url).catch(() => null);
  if (kept) { const data = new Uint8Array(await kept.arrayBuffer()); if (data.length === bytes) return data; }
  const res = await fetch(url, { signal, cache:"no-store" });
  if (!res.ok || !res.body) throw new Error("モデルを取得できませんでした。");
  const data = new Uint8Array(bytes), reader = res.body.getReader();
  let at = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > bytes) throw new Error("モデルの大きさが合いません。");
    data.set(value, at); at += value.length;
    onProgress(at / bytes);
  }
  if (at !== bytes) throw new Error("モデルを最後まで取得できませんでした。");
  if (store) {
    for (const old of await store.keys().catch(() => [])) if (!old.url.endsWith(url)) await store.delete(old).catch(() => {});
    await store.put(url, new Response(data.slice(), { headers:{ "Content-Type":"application/octet-stream" } })).catch(() => {});
  }
  return data;
}

export class MaskEngine {
  static async create(model, options) {
    const { ok, missing } = maskSupport();
    if (!ok) throw new Error(missing.join(" と ") + " が使えません。");
    const [data, vision] = await Promise.all([loadModel(model, options), import(VENDOR + "vision_bundle.mjs")]);
    const fileset = await vision.FilesetResolver.forMaskTracker(VENDOR + "wasm");
    const tracker = await vision.MaskTracker.createFromOptions(fileset, { baseOptions:{ modelAssetBuffer:data, delegate:"GPU" }, maskType:"NONE" });
    return new MaskEngine(tracker);
  }
  constructor(tracker) {
    this.tracker = tracker;
    this.kind = "mask";
    this.objects = new Map();   // 被写体の ID → { number, box, score, lostFor, time }
    this.serial = 0;
    this.busy = false;
    this.last = 0;
    this.ms = 0;
    this.count = 0;
    this.closed = false;
  }
  has(id) { return this.objects.has(id); }
  add(id, box) {
    const selection = { box:{ left:Math.max(0, box.x), top:Math.max(0, box.y), right:Math.min(1, box.x + box.w), bottom:Math.min(1, box.y + box.h) } };
    const old = this.objects.get(id);
    if (old) this.tracker.updateObject(old.number, selection);
    else this.tracker.addObject(++this.serial, selection);
    this.objects.set(id, { number:old?.number ?? this.serial, box:{ ...box }, score:1, lostFor:0, time:null });
  }
  remove(id) {
    const o = this.objects.get(id);
    if (!o) return;
    this.objects.delete(id);
    try { this.tracker.removeObject(o.number); } catch { /* すでに消えている */ }
  }
  clear() {
    this.objects.clear();
    try { this.tracker.reset(); } catch { /* 次の add でやり直す */ }
  }
  /** 前のコマの処理が終わっていなければ、そのコマは飛ばす */
  async update(source, time) {
    if (this.busy || !this.objects.size) return false;
    this.busy = true;
    const started = performance.now(), stamp = this.last = Math.max(Math.round(time), this.last + 1);
    try {
      const { objects } = await this.tracker.trackForVideo(source, stamp);
      const found = new Map(objects.map(o => [o.id, o]));
      for (const o of this.objects.values()) {
        const r = found.get(o.number), dt = o.time === null ? 0 : Math.max(0, time - o.time) / 1000;
        o.time = time;
        const box = r && r.score > 0 ? frameBox(r.boundingBox, source) : null;
        if (box) { o.box = box; o.lostFor = 0; o.score = Math.min(1, Math.max(0.3, r.iouPrediction ?? 1)); }
        else { o.lostFor += dt; o.score = 0; }
      }
      this.count++;
      this.ms += (performance.now() - started - this.ms) * (this.count < 10 ? 0.5 : 0.1);
      return true;
    } finally { this.busy = false; }
  }
  results() { return [...this.objects].map(([id, o]) => ({ id, box:o.box, score:o.score, lost:o.lostFor > 0, lostFor:o.lostFor })); }
  close() { this.closed = true; this.objects.clear(); try { this.tracker.close(); } catch { /* 解放済み */ } }
}
