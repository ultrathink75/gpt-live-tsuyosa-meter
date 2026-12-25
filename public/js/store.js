// 撮影した画像の控え。まず端末に置き、R2 へ届いたら端末から消す。通信が切れても撮影は失われない。
import { Emitter } from "./emitter.js";

const NAME = "tsuyosa", STORE = "captures";
const wrap = request => new Promise((resolve, reject) => { request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath:"id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("blocked"));
  });
}
/** 端末の保存領域を使えないときは、開いているあいだだけ覚えておく */
class Memory {
  constructor() { this.map = new Map(); }
  async put(v) { this.map.set(v.id, v); }
  async get(id) { return this.map.get(id); }
  async all() { return [...this.map.values()]; }
  async delete(id) { this.map.delete(id); }
}
class Disk {
  constructor(db) { this.db = db; }
  #store(mode) { return this.db.transaction(STORE, mode).objectStore(STORE); }
  put(v) { return wrap(this.#store("readwrite").put(v)); }
  get(id) { return wrap(this.#store("readonly").get(id)); }
  all() { return wrap(this.#store("readonly").getAll()); }
  delete(id) { return wrap(this.#store("readwrite").delete(id)); }
}

/** 出来事: change（件数や状態が変わった） */
export class CaptureStore extends Emitter {
  /** @param {{upload?:((item:object)=>Promise<any>)|null}} options upload がなければ端末だけに残す */
  constructor({ upload = null } = {}) { super(); this.upload = upload; this.ready = openDatabase().then(db => new Disk(db)).catch(() => new Memory()); this.running = false; this.persistent = true; void this.ready.then(s => { this.persistent = s instanceof Disk; }); }

  /** @param {{id:string, meta:object, image:Blob, thumb:Blob}} capture */
  async add(capture) {
    const item = { ...capture, state:this.upload ? "pending" : "local", tries:0 };
    try { await (await this.ready).put(item); }
    catch { this.ready = Promise.resolve(new Memory()); this.persistent = false; await (await this.ready).put(item); }
    this.emit("change");
    void this.flush();
  }
  async list() { return (await (await this.ready).all()).sort((a, b) => b.meta.takenAt - a.meta.takenAt); }
  async remove(ids) { const s = await this.ready; for (const id of ids) await s.delete(id); this.emit("change"); }

  /** 送れていない物を順に送る。途中で通信が切れたら、次の機会に続きから送る */
  async flush() {
    if (!this.upload || this.running) return;
    this.running = true;
    clearTimeout(this.timer);
    try {
      const store = await this.ready;
      for (const item of (await store.all()).filter(i => i.state === "pending").sort((a, b) => a.meta.takenAt - b.meta.takenAt)) {
        try {
          await this.upload(item);
          await store.delete(item.id);
          this.failed = null;
          this.emit("change");
        } catch (e) {
          // 内容を受け付けてもらえない物は、端末に残したまま送るのをやめる
          if ([400, 409, 413, 415].includes(e?.status) || e?.body?.local) { await store.put({ ...item, state:"local" }); this.emit("change"); continue; }
          this.failed = e;
          this.emit("change");
          this.timer = setTimeout(() => void this.flush(), e?.status === 429 ? 3_600_000 : e?.login ? 300_000 : 20_000);
          return;
        }
      }
    } finally { this.running = false; }
  }
}

export function captureForm({ meta, image, thumb }) {
  const form = new FormData();
  form.set("meta", JSON.stringify(meta)); form.set("image", image, "image.jpg"); form.set("thumb", thumb, "thumb.jpg");
  return form;
}
