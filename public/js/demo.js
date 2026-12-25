// 体験モード。GPT-Live と判定モデルの代わりをして、本物と同じ計測・追跡・撮影の流れを動かす。料金はかからない。
import { Emitter } from "./emitter.js";
import { Scene, describeScene } from "./scene.js";

const sleep = ms => new Promise(r => setTimeout(r, ms));

export class DemoLink extends Emitter {
  constructor(canvas) { super(); this.scene = new Scene(canvas); this.state = "idle"; this.usage = { seconds:0 }; this.scale = 1; }
  get live() { return this.state === "live"; }
  #set(state) { this.state = state; this.emit("state", { state, message:"" }); }

  /** 舞台を 1 コマ描く。GPT-Live の代わりに、様子が変わったことに気づいて計測を頼む */
  draw(now) {
    this.startedAt ??= now;
    const t = now - this.startedAt;
    this.now = this.scene.draw(t);
    if (!this.live) return;
    const { person:p, cat:c, tv } = this.now, n = v => v > 0.5 ? 1 : 0;
    const look = [p.on && this.scene.actors.person?.box.w > 0.1 && !p.walking ? `p${n(p.hold)}${n(p.guard)}${n(p.hit)}` : "", c.on && !c.walking ? `c${n(c.arch)}` : "", tv > 0.9 ? "t" : ""].join("|");
    if (look !== this.look) { this.look = look; this.changedAt = now; this.told = false; }
    // 気づくまでに少し間があるのも、本物に合わせる
    else if (!this.told && now - this.changedAt > (look.includes("1|") && n(p.hit) ? 60 : 520)) { this.told = true; if (look.replaceAll("|", "")) this.emit("delegation", { id:"demo-" + Math.round(now) }); }
  }
  async open() { this.#set("connecting"); await sleep(700); if (this.state !== "connecting") return; this.#set("live"); }
  close() { this.state = "idle"; this.emit("state", { state:"idle", message:"" }); this.emit("ended", { reason:"user", message:"" }); }
  closeWith() { this.close(); }
  abandon() { this.state = "idle"; }
  send() { return true; }
  think() { return true; }
  instruct() { return true; }
  replaceVideo() {}
  replaceMic() {}
  /** 声の代わりに、字幕だけを少しずつ出す */
  say(content) {
    const text = content.replace(/^計測の結果: /, "").replace(/特徴と数値を、ひとことで伝えてください。$/, "");
    void (async () => { await sleep(500); for (const piece of text.match(/.{1,4}/gsu) ?? []) { if (!this.live) return; this.emit("transcript", { who:"ai", text:piece }); await sleep(95); } })();
    return true;
  }
  truth() { return describeScene(this.scene, this.now); }
  /** 判定モデルの代わり。舞台の答えに、本物らしい遅れとわずかなずれを加える */
  async scan({ shot }) {
    await sleep(850 + Math.random() * 500);
    return { subjects:shot.truth.map(s => ({ ...s, box:s.box.map(v => Math.round(Math.min(999, Math.max(0, v + (Math.random() - 0.5) * 12)))) })) };
  }
}
