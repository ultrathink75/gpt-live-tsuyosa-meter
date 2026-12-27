// 字幕。話し手ごとに文字を足していき、間があいたら新しい行にする。
import { wantsTipsy } from "../shared/tipsy.js";

const GAP = 1600, KEEP = 6500, HEARD_MS = 45_000;

export class Captions {
  constructor(root) { this.root = root; this.lines = { you:null, ai:null }; this.heardLog = []; this.saidLog = []; this.shown = true; this.mode = "power"; }
  /** @param {{who:"you"|"ai", text:string}} piece */
  add({ who, text }, now = performance.now()) {
    if (!text) return;
    const log = who === "you" ? this.heardLog : this.saidLog;
    log.push({ text, now }); while (log.length && now - log[0].now > HEARD_MS) log.shift();
    let line = this.lines[who];
    // 間があいたとき、または長くなって文が切れたところで、新しい行にする
    if (!line || now - line.at > GAP || (line.text.length > 36 && /[。！？.!?]\s*$/u.test(line.text))) { line?.element?.remove(); line = this.lines[who] = { text:"", at:now, element:null }; }
    line.text = (line.text + text).replace(/^\s+/, "").slice(-160);
    line.at = now;
    if (!this.root || !this.shown || !line.text.trim()) return;
    if (!line.element) { line.element = document.createElement("p"); line.element.className = "caption caption-" + who; line.element.append(document.createElement("span")); who === "ai" ? this.root.append(line.element) : this.root.prepend(line.element); }
    line.element.firstChild.textContent = line.text;
  }
  /** 直前の発言。名乗りの確認と、「測って」の聞き取りに使う */
  heard(ms = 20_000, now = performance.now()) { return this.heardLog.filter(h => now - h.now < ms).map(h => h.text).join("").slice(-400); }
  /** 直前の発言を、間があいたところで分けて返す。酔っ払い度の、話の手がかりに使う */
  utterances(now = performance.now()) {
    const out = [];
    for (const h of this.heardLog) { if (now - h.now > HEARD_MS) continue; const last = out.at(-1); if (last && h.now - last.to <= GAP) { last.text += h.text; last.to = h.now; } else out.push({ text:h.text, from:h.now, to:h.now }); }
    return out;
  }
  /** アプリの声が最近話した言葉。マイクに回り込んだ分を、発言から除くために使う */
  said(now = performance.now()) { return this.saidLog.filter(h => now - h.now < HEARD_MS).map(h => h.text).join(""); }
  #recent(now) { return this.heardLog.filter(h => now - h.now < 7000 && !h.used); }
  /** 「測って」と頼む発言が、まだ計測に使われずに残っているか */
  asking(now = performance.now()) { return (this.mode === "tipsy" ? wantsTipsy : wantsMeasure)(this.#recent(now).map(h => h.text).join("")); }
  /** 頼まれていたら true。1 回の発言で何度も測り直さないよう、使った発言には印を付ける */
  requested(now = performance.now()) {
    const asked = this.asking(now);
    if (asked) for (const h of this.#recent(now)) h.used = true;
    return asked;
  }
  tick(now = performance.now()) { for (const who of ["you", "ai"]) { const line = this.lines[who]; if (line && now - line.at > KEEP) { line.element?.remove(); this.lines[who] = null; } } }
  show(on) { this.shown = on; if (!on) this.clear(); }
  /** 会話が終わった。次の会話で、前の発言を根拠にしない */
  forget() { this.heardLog = []; this.saidLog = []; }
  clear() { for (const who of ["you", "ai"]) { this.lines[who]?.element?.remove(); this.lines[who] = null; } }
  text() { return ["you", "ai"].map(who => this.lines[who]?.text.trim()).filter(Boolean); }
}
export const wantsMeasure = text => /戦闘力|測っ|測定|計測|はかっ|はかり直|測り直|もう(?:一|1|いっ)(?:回|度)|power\s*level|measure|scan/iu.test(text);
