// 始まりの画面の文字盤。戦闘力は 1 から 10 億までの対数目盛りで、数字の間隔も実際の対数に合わせている。酔っ払い度は 0 から 100 の等間隔。
const NS = "http://www.w3.org/2000/svg", FROM = -225, SWEEP = 270;
// steps は大きな目盛りの間の数、inner は間の細かい目盛りの位置、zones は色の付く範囲
const SCALES = {
  power: { steps:9, inner:Array.from({ length:8 }, (_, i) => Math.log10(i + 2)), amber:2, red:4,
    labels:{ ja:["1", "10", "百", "千", "万", "10万", "100万", "千万", "億", "10億"], en:["1", "10", "100", "1K", "10K", "100K", "1M", "10M", "100M", "1B"] }, sub:{ ja:"戦闘力を測る計器", en:"Power level gauge" } },
  tipsy: { steps:10, inner:Array.from({ length:9 }, (_, i) => (i + 1) / 10), amber:4, red:8,
    labels:{ ja:Array.from({ length:11 }, (_, i) => String(i * 10)), en:Array.from({ length:11 }, (_, i) => String(i * 10)) }, sub:{ ja:"酔っ払い度で遊ぶ計器", en:"Tipsiness, just for fun" } },
};
const el = (name, attributes = {}, text) => { const e = document.createElementNS(NS, name); for (const [k, v] of Object.entries(attributes)) e.setAttribute(k, v); if (text !== undefined) e.textContent = text; return e; };
// 0 より下は、針を休ませる位置。目盛りの 1 と名前に針が重ならないようにする
export const REST = -0.27;
export const dialAngle = (at, steps = SCALES.power.steps) => FROM + SWEEP * Math.min(steps + 0.1, Math.max(REST, at)) / steps;
const polar = (r, deg) => { const a = deg * Math.PI / 180; return [r * Math.cos(a), r * Math.sin(a)]; };
const arc = (r, a, b) => { const [x0, y0] = polar(r, a), [x1, y1] = polar(r, b); return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${b - a > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`; };

export class Dial {
  constructor(root) {
    this.svg = el("svg", { viewBox:"-200 -200 400 400", class:"dial-face", "aria-hidden":"true" });
    this.svg.append(el("circle", { r:196, class:"dial-rim" }), el("circle", { r:188, class:"dial-plate" }));
    this.svg.append(this.scale = el("g"));
    const [px, py] = polar(159, dialAngle(REST) - 2.6);
    this.svg.append(el("circle", { cx:px.toFixed(1), cy:py.toFixed(1), r:3, class:"dial-stop" }));
    this.name = el("text", { y:-42, class:"dial-name" });
    this.sub = el("text", { y:82, class:"dial-sub" });
    this.needle = el("g", { class:"dial-needle" });
    this.needle.append(el("path", { d:"M-34 -5.2L-8 -4L142 -1.1L152 0L142 1.1L-8 4L-34 5.2A6 6 0 0 1 -34 -5.2Z" }));
    this.svg.append(this.name, this.sub, this.needle, el("circle", { r:12.5, class:"dial-hub" }), el("circle", { r:4.2, class:"dial-pin" }));
    root.append(this.svg);
    this.value = this.goal = REST; this.speed = 0; this.lang = "ja";
    this.setMode("power");
  }
  /** 測るものに合わせて、目盛りを引き直す */
  setMode(mode) {
    this.mode = mode;
    const { steps, inner, amber, red } = SCALES[mode], angle = at => dialAngle(at, steps);
    const tick = (at, r0, r1) => { const a = angle(at), [x0, y0] = polar(r0, a), [x1, y1] = polar(r1, a); return `M${x0.toFixed(2)} ${y0.toFixed(2)}L${x1.toFixed(2)} ${y1.toFixed(2)}`; };
    let minor = "", middle = "", major = "";
    for (let d = 0; d <= steps; d++) {
      major += tick(d, 150, 172);
      if (d < steps) inner.forEach((at, i) => { if (i === (inner.length === 8 ? 3 : 4)) middle += tick(d + at, 155, 168); else minor += tick(d + at, 157, 165); });
    }
    this.labels = Array.from({ length:steps + 1 }, (_, d) => { const [x, y] = polar(125, angle(d)); return el("text", { x:x.toFixed(1), y:(y + 5).toFixed(1), class:"dial-label" + (d >= red ? " hot" : "") }); });
    this.scale.replaceChildren(el("path", { d:arc(150, angle(amber), angle(red)), class:"dial-zone zone-amber" }), el("path", { d:arc(150, angle(red), angle(steps)), class:"dial-zone zone-red" }),
      el("path", { d:minor, class:"dial-minor" }), el("path", { d:middle, class:"dial-middle" }), el("path", { d:major, class:"dial-major" }), ...this.labels);
    this.setLanguage(this.lang);
    this.#place();
  }
  setLanguage(lang) {
    this.lang = lang;
    const { labels, sub } = SCALES[this.mode];
    labels[lang].forEach((l, i) => { this.labels[i].textContent = l; });
    this.name.textContent = lang === "en" ? "Tsuyosa Meter" : "ツヨサ計";
    this.name.classList.toggle("latin", lang === "en");
    this.sub.textContent = sub[lang];
  }
  #place() { this.needle.setAttribute("transform", `rotate(${dialAngle(this.value, SCALES[this.mode].steps).toFixed(2)})`); }
  /** 針を動かす。ばねの付いた針のように、少し行き過ぎてから止まる */
  to(goal) { this.goal = goal; if (this.frame) return; let last = performance.now(); const step = now => { const dt = Math.min(0.032, (now - last) / 1000); last = now; this.speed += ((this.goal - this.value) * 90 - this.speed * 11) * dt; this.value += this.speed * dt; this.#place(); if (Math.abs(this.goal - this.value) < 0.002 && Math.abs(this.speed) < 0.01) { this.value = this.goal; this.#place(); this.frame = 0; } else this.frame = requestAnimationFrame(step); }; this.frame = requestAnimationFrame(step); }
  /** 電源を入れたときの自己点検。端まで振れて戻る */
  check(still = false) { if (still) return; this.to(SCALES[this.mode].steps); setTimeout(() => this.to(REST), 620); }
}
