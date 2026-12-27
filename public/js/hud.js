// 映像の上に重ねるメーター。画面・撮影・録画のどれでも、この同じ描き方を使う。
// 見た目の考え方: ホーローの銘板に濃藍の文字、被写体を囲む輪が目盛りになり、計算尺のカーソルが走る。
import { LABELS, splitDisplay } from "../shared/format.js";
import { basisOf, gaugeOf, tierOf, titleOf, traitsOf, valueOf, valueText } from "../shared/reading.js";
import { Ring, clamp, easeInOut, easeOut, mix, settle, span } from "./ring.js";

export const INK = Object.freeze({ navy:"#0F2350", blue:"#19448E", amber:"#F8B500", enamel:"#F7F8F5", red:"#E2402B", dull:"#8A93A6" });
export const DIGITS = "'Saira Extra Condensed'", TEXT = "'Zen Kaku Gothic New'";
const ROLL = 1150, APPEAR = 420, SEAL = 260;
export const METER_DONE = ROLL + 120;

const rounded = (ctx, x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };
const font = (ctx, weight, size, family = TEXT) => { ctx.font = `${weight} ${size}px ${family}, sans-serif`; };

/** 銘板に入れる文字。言語を切り替えても、同じ計測から作り直すだけで済む */
export function plateText(reading, lang) {
  const before = reading.previous, value = valueOf(reading), old = before ? valueOf(before) : null;
  return {
    title:titleOf(reading, lang), traits:traitsOf(reading, lang).join(lang === "ja" ? "・" : ", "), basis:basisOf(reading, lang), label:gaugeOf(reading).label[lang],
    value:splitDisplay(valueText(reading, lang)), previous:before ? valueText(before, lang) : "",
    trend:old == null || value == null ? 0 : Math.sign(value - old),
  };
}
export const fontSamples = reading => ["ja", "en"].map(l => { const t = plateText(reading, l); return t.title + t.traits + t.previous + t.value.prefix + t.value.suffix + t.value.text + t.label + t.basis + LABELS[l].before; }).join("");

export function fit(ctx, text, max, weight, size, min) {
  for (let s = size; s > min; s -= 0.5) { font(ctx, weight, s); if (ctx.measureText(text).width <= max) return { text, size:s }; }
  font(ctx, weight, min);
  let t = text;
  while (t.length > 1 && ctx.measureText(t + "…").width > max) t = t.slice(0, -1);
  return { text:t === text ? t : t + "…", size:min };
}

/** 数字の部分の部品と幅を求める。桁の幅はそろえておき、回転中に揺れないようにする */
function layoutValue(ctx, value, size) {
  const cells = [];
  let x = 0;
  const put = (text, weight, s, family, gap = 0, kind = "text", rise = 0) => { font(ctx, weight, s, family); const w = ctx.measureText(text).width; cells.push({ kind, text, x, w, size:s, rise }); x += w + gap; };
  if (value.text) { put(value.text, 900, size * 0.44, TEXT); return { cells, width:x }; }
  if (value.prefix) put(value.prefix, 900, size * 0.3, TEXT, size * 0.05);
  font(ctx, 800, size, DIGITS);
  const digit = Math.max(..."0123456789".split("").map(d => ctx.measureText(d).width));
  for (const { digits, unit } of value.parts) {
    for (const c of digits) {
      if (/\d/.test(c)) { cells.push({ kind:"digit", text:c, x, w:digit, size, rise:0 }); x += digit + size * 0.02; }
      else put(c, 800, size, DIGITS, size * 0.02);
    }
    if (unit) { x += size * 0.03; put(unit, 900, size * (unit.length > 1 ? 0.3 : 0.46), TEXT, size * 0.05); }
  }
  if (value.suffix) { x += size * 0.04; put(value.suffix, 900, size * 0.28, TEXT); }
  return { cells, width:x };
}

/** 数字を、機械式の計数器のように縦に回して止める */
function drawDigits(ctx, layout, x, baseline, size, elapsed, color) {
  const digits = layout.cells.filter(c => c.kind === "digit");
  const top = baseline - size * 0.74, height = size * 0.78;
  ctx.textBaseline = "alphabetic"; ctx.textAlign = "left"; ctx.fillStyle = color;
  for (const c of layout.cells) {
    if (c.kind !== "digit") {
      const isMark = /^[.,]$/.test(c.text);
      font(ctx, isMark ? 800 : 900, c.size, isMark ? DIGITS : TEXT);
      ctx.globalAlpha *= 1;
      ctx.fillText(c.text, x + c.x, baseline - (isMark ? 0 : size * 0.015));
      continue;
    }
    // 下の桁から順に止まり、いちばん上の桁が最後に決まる
    const order = digits.length - 1 - digits.indexOf(c), stop = ROLL * mix(0.55, 1, digits.length > 1 ? order / (digits.length - 1) : 1);
    const t = clamp(elapsed / stop, 0, 1), turns = 2 + order, goal = turns * 10 + Number(c.text), value = goal * easeOut(t), speed = goal * 3 * (1 - t) ** 2 / stop * 16;
    const line = size * 0.86, base = Math.floor(value), part = value - base;
    font(ctx, 800, size, DIGITS);
    ctx.save();
    ctx.beginPath(); ctx.rect(x + c.x - 1, top, c.w + 2, height); ctx.clip();
    const blur = Math.min(3, Math.floor(speed * 2.2)), alpha = ctx.globalAlpha;
    for (let b = 0; b <= blur; b++) {
      ctx.globalAlpha = alpha * (blur ? 0.62 / (b * 0.7 + 1) : 1);
      for (const k of [0, 1]) {
        const n = String((base + k) % 10), w = ctx.measureText(n).width;
        ctx.fillText(n, x + c.x + (c.w - w) / 2, baseline + (k - part) * line - b * line * 0.16 * (b % 2 ? 1 : -1));
      }
    }
    ctx.restore();
  }
}

/** 朱の検定印。撮影して記録に残したことを示す */
function drawSeal(ctx, x, y, size, t) {
  const s = mix(1.9, 1, easeOut(t));
  ctx.save();
  ctx.translate(x, y); ctx.rotate(-0.14); ctx.scale(s, s);
  ctx.globalAlpha *= Math.min(1, t * 1.6) * 0.94;
  ctx.fillStyle = "rgba(247,248,245,.86)";
  ctx.beginPath(); ctx.arc(0, 0, size / 2, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = ctx.fillStyle = INK.red;
  ctx.lineWidth = size * 0.075; ctx.stroke();
  font(ctx, 900, size * 0.6);
  ctx.textAlign = "center"; ctx.textBaseline = "alphabetic";
  ctx.fillText("検", 0, size * 0.215);
  ctx.restore();
}

/** 銘板。上に特徴、中央に数値と前回の値、下の藍の帯に持ち物と構え。酔っ払い度では、いちばん下に根拠を添える */
export function measurePlate(ctx, reading, lang, u, maxWidth) {
  const t = plateText(reading, lang), pad = 11 * u, label = 18 * u, big = 58 * u;
  font(ctx, 700, 10.5 * u);
  const caption = LABELS[lang].before;
  let beforeW = t.previous ? ctx.measureText(caption).width : 0;
  const before = t.previous ? fit(ctx, t.previous, 74 * u, 900, 17 * u, 11 * u) : null;
  if (before) { font(ctx, 900, before.size); beforeW = Math.max(beforeW, ctx.measureText(before.text).width) + 24 * u; }
  let size = big, value = layoutValue(ctx, t.value, size);
  const room = maxWidth - pad * 2 - label - beforeW;
  if (value.width > room) { size *= room / value.width; value = layoutValue(ctx, t.value, size); }
  font(ctx, 700, 12 * u);
  const traitsW = t.traits ? ctx.measureText(t.traits).width : 0;
  font(ctx, 900, 15 * u);
  const titleW = ctx.measureText(t.title).width + 14 * u;
  font(ctx, 700, 10.5 * u);
  const basisW = t.basis ? ctx.measureText(t.basis).width : 0;
  const inner = clamp(Math.max(label + value.width + beforeW + 4 * u, titleW, traitsW, basisW), 104 * u, maxWidth - pad * 2);
  const band = t.traits ? 22 * u : 0, foot = t.basis ? 17 * u : 0;
  return { t, u, lang, pad, label, size, value, before, caption, title:fit(ctx, t.title, inner - 12 * u, 900, 15 * u, 10.5 * u), band, foot, w:inner + pad * 2, h:26 * u + 46 * u + 9 * u + band + foot };
}

export function drawPlate(ctx, p, x, y, { elapsed = Infinity, seal = -1, tier = "calm" } = {}) {
  const { u, pad, w, h, t, lang } = p, bottom = y + h - p.band - p.foot, accent = tier === "extreme" ? INK.red : INK.navy;
  ctx.save();
  ctx.shadowColor = "rgba(5,14,38,.42)"; ctx.shadowBlur = 16 * u; ctx.shadowOffsetY = 5 * u;
  rounded(ctx, x, y, w, h, 7 * u); ctx.fillStyle = INK.enamel; ctx.fill();
  ctx.shadowColor = "transparent"; ctx.shadowBlur = 0; ctx.shadowOffsetY = 0;
  ctx.save(); rounded(ctx, x, y, w, h, 7 * u); ctx.clip();
  // ホーロー板のつや。上の縁だけ明るくする
  ctx.fillStyle = "#fff"; ctx.fillRect(x, y, w, 2 * u);
  ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
  if (p.band) {
    ctx.fillStyle = INK.navy; ctx.fillRect(x, bottom, w, p.band);
    const f = fit(ctx, t.traits, w - pad * 2, 700, 12 * u, 9.5 * u);
    font(ctx, 700, f.size); ctx.fillStyle = "#fff"; ctx.fillText(f.text, x + pad, bottom + p.band / 2 + f.size * 0.36);
  }
  if (p.foot) { const f = fit(ctx, t.basis, w - pad * 2, 700, 10.5 * u, 8.5 * u); font(ctx, 700, f.size); ctx.fillStyle = "#56607A"; ctx.fillText(f.text, x + pad, y + h - p.foot / 2 + f.size * 0.36); }
  ctx.restore();
  ctx.textAlign = "left"; ctx.textBaseline = "alphabetic";
  font(ctx, 900, p.title.size); ctx.fillStyle = INK.navy; ctx.fillText(p.title.text, x + pad, y + 19.5 * u);
  // 「戦闘力」「酔っ払い度」は縦書きの札にして、数字の高さにそろえる
  const top = y + 27 * u, height = 43 * u;
  ctx.fillStyle = tier === "extreme" ? INK.red : INK.blue;
  rounded(ctx, x + pad, top, 13.5 * u, height, 2 * u); ctx.fill();
  ctx.fillStyle = "#fff"; ctx.textAlign = "center";
  if (lang === "ja") { const n = [...t.label].length, s = Math.min(11, 41 / n) * u; font(ctx, 900, s); [...t.label].forEach((c, i) => ctx.fillText(c, x + pad + 6.75 * u + (c === "っ" ? s * 0.08 : 0), top + height * (i + 0.5) / n + s * 0.364)); }
  else { ctx.save(); ctx.translate(x + pad + 6.75 * u, top + height / 2); ctx.rotate(-Math.PI / 2); font(ctx, 900, Math.min(10.5, 80 / t.label.length) * u); ctx.fillText(t.label, 0, 3.8 * u); ctx.restore(); }
  drawDigits(ctx, p.value, x + pad + p.label, top + height / 2 + p.size * 0.365, p.size, elapsed, accent);
  // 前回の値。矢印で上がり下がりを示す
  if (p.before) {
    const right = x + w - pad, base = top + height - 2 * u;
    ctx.globalAlpha *= span(elapsed, ROLL * 0.7, 260);
    ctx.textAlign = "right"; ctx.fillStyle = INK.navy;
    font(ctx, 900, p.before.size); const bw = ctx.measureText(p.before.text).width; ctx.fillText(p.before.text, right, base);
    font(ctx, 700, 10.5 * u); ctx.fillStyle = "#56607A"; ctx.fillText(p.caption, right, base - p.before.size * 0.98);
    if (t.trend) {
      const s = 6.4 * u * t.trend, cx = right - bw - 10 * u, cy = base - p.before.size * 0.34;
      ctx.fillStyle = t.trend > 0 ? "#E89A00" : INK.blue;
      ctx.beginPath(); ctx.moveTo(cx, cy - s); ctx.lineTo(cx + 6 * u, cy + s * 0.7); ctx.lineTo(cx - 6 * u, cy + s * 0.7); ctx.fill();
    }
  }
  ctx.restore();
  if (seal >= 0) drawSeal(ctx, x + w - 9 * u, y + 7 * u, 27 * u, clamp(seal, 0, 1));
}

/** 被写体を囲む輪の目盛り。値が大きいほど、下から時計回りに山吹の帯が伸びる */
function drawRing(ctx, ring, m, now, u, gap) {
  const born = now - m.shownAt, open = m.stay ? 1 : easeInOut(span(born, 0, APPEAR)), start = gap / 2, length = 1 - gap, at = p => start + length * p;
  const gauge = gaugeOf(m.reading), value = valueOf(m.reading), tier = tierOf(m.reading), unknown = value == null;
  const from = gauge.position(m.from ?? 0), to = unknown ? 0 : gauge.position(value), t = span(born, 160, ROLL);
  // 値のないキャラクターでは、針が大きく振れたあと 0 に戻る
  let p = unknown ? Math.max(0, Math.sin(t * Math.PI * 3) * (1 - t) * 0.8) : mix(from, to, settle(t));
  if (t >= 1 && !unknown) p += Math.sin(now / 230 + m.phase) * 0.0016 * (tier === "extreme" ? 4 : 1);
  p = clamp(p, 0, 1);
  const lo = Math.max(at(0), 0.5 - open / 2), hi = Math.min(at(1), 0.5 + open / 2);
  // 輪は上の中央から左右に開く
  const line = (a, b, width, color, offset = 0) => { a = Math.max(a, lo); b = Math.min(b, hi); if (b <= a) return; ctx.beginPath(); ring.trace(ctx, a, b, offset); ctx.lineWidth = width; ctx.strokeStyle = color; ctx.stroke(); };
  ctx.lineCap = "butt"; ctx.lineJoin = "round";
  line(at(0), at(1), 8 * u, "rgba(8,18,46,.34)");
  line(at(0), at(1), 2.4 * u, INK.enamel);
  const ticks = Math.max(24, Math.round(ring.length * length / (7.5 * u) / 5) * 5);
  for (const pass of [0, 1]) {
    ctx.beginPath();
    for (let i = 0; i <= ticks; i++) {
      const s = at(i / ticks);
      if (s < lo || s > hi) continue;
      const [x, y, nx, ny] = ring.at(s), long = i % 5 === 0 ? 10 * u : 5.5 * u, a = 3.4 * u;
      ctx.moveTo(x + nx * a, y + ny * a); ctx.lineTo(x + nx * (a + long), y + ny * (a + long));
    }
    ctx.lineWidth = (pass ? 1.3 : 3.2) * u; ctx.strokeStyle = pass ? "rgba(255,255,255,.95)" : "rgba(8,18,46,.3)"; ctx.stroke();
  }
  if (p > 0.001) {
    const red = gauge.hot;
    line(at(0), at(Math.min(p, red)), 6.4 * u, INK.amber);
    if (p > red) line(at(red), at(p), 6.4 * u, INK.red);
    if (m.from && t >= 0.2 && Math.abs(from - to) > 0.004) { const [x, y, nx, ny] = ring.at(at(from)); ctx.beginPath(); ctx.moveTo(x - nx * 6 * u, y - ny * 6 * u); ctx.lineTo(x + nx * 6 * u, y + ny * 6 * u); ctx.lineWidth = 2 * u; ctx.strokeStyle = INK.navy; ctx.stroke(); }
  }
  // 桁の目印
  if (ring.w > 90 * u && ring.h > 90 * u) {
    ctx.textAlign = "center"; ctx.textBaseline = "middle"; font(ctx, 900, 11 * u); ctx.lineJoin = "round";
    for (const mark of gauge.marks) {
      const s = at(mark.at);
      if (s < lo || s > hi) continue;
      const [x, y, nx, ny] = ring.at(s), d = 21 * u, passed = p >= mark.at;
      ctx.lineWidth = 3.4 * u; ctx.strokeStyle = "rgba(8,18,46,.72)"; ctx.fillStyle = passed ? INK.amber : "#fff";
      ctx.strokeText(m.lang === "ja" ? mark.ja : mark.en, x + nx * d, y + ny * d); ctx.fillText(m.lang === "ja" ? mark.ja : mark.en, x + nx * d, y + ny * d);
    }
  }
  // 指針
  const s = at(p);
  if (s >= lo && s <= hi) {
    const [x, y, nx, ny] = ring.at(s), a = 4.5 * u, l = 15 * u, w = 5.6 * u;
    ctx.beginPath(); ctx.moveTo(x + nx * a * -0.4, y + ny * a * -0.4); ctx.lineTo(x + nx * l - ny * w, y + ny * l + nx * w); ctx.lineTo(x + nx * l + ny * w, y + ny * l - nx * w); ctx.closePath();
    ctx.lineWidth = 2.6 * u; ctx.strokeStyle = INK.enamel; ctx.stroke(); ctx.fillStyle = tier === "extreme" ? INK.red : INK.navy; ctx.fill();
  }
  // 値が決まった瞬間に、輪が一度だけ外へ広がる
  const pulse = span(born, ROLL + 120, 520);
  if (pulse > 0 && pulse < 1 && m.change !== "back") { ctx.globalAlpha *= (1 - pulse) * 0.8; ctx.beginPath(); ring.trace(ctx, 0, 1, easeOut(pulse) * 26 * u); ctx.lineWidth = 3 * u * (1 - pulse) + 0.5; ctx.strokeStyle = tier === "extreme" ? INK.red : INK.amber; ctx.stroke(); }
}

const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/**
 * 銘板の置き場所を決める。輪の下が基本。ほかの銘板やほかの相手に重なるなら、輪の上や内側も試す。
 * いちど決めた側は、はっきり悪くなるまで変えない（動くたびに飛び移らないように）
 */
function placePlate({ box, plate, area, u, before, plates, others }) {
  const { w, h } = plate, size = w * h, low = area.y + area.h - 4 * u - h, high = area.y + 4 * u;
  const center = clamp(box.x + box.w / 2 - w / 2, area.x + 6 * u, Math.max(area.x + 6 * u, area.x + area.w - w - 6 * u));
  let best = null;
  for (const [side, y, x] of [["bottom", box.y + box.h - 13 * u, center], ["top", box.y - h + 4 * u, center], ["inside", box.y + box.h - h - 10 * u, center]]) {
    const at = { x, y:clamp(y, high, Math.max(high, low)), w, h };
    let cost = { bottom:0, top:0.12, inside:0.2 }[side] + Math.abs(at.y - y) / h * 0.9 - (side === before ? 0.3 : 0);
    // 顔のある上のほうが隠れるのは、足元が隠れるよりずっと見にくい
    cost += overlap(at, box) / size * 0.3 + overlap(at, { x:box.x, y:box.y + 10 * u, w:box.w, h:box.h * 0.36 }) / size * 1.6;
    for (const p of plates) cost += overlap(at, p) / size * 4;
    for (const o of others) cost += overlap(at, o) / size * 1.4;
    if (!best || cost < best.cost) best = { ...at, side, cost };
  }
  return best;
}

export class Hud {
  constructor(ctx) { this.ctx = ctx; this.plates = new Map(); }

  plate(m, u, maxWidth) {
    const key = `${m.reading.id}|${m.lang}|${u.toFixed(2)}|${Math.round(maxWidth)}`, kept = this.plates.get(m.id);
    if (kept?.key === key) { kept.used = true; return kept.plate; }
    const plate = measurePlate(this.ctx, m.reading, m.lang, u, maxWidth);
    this.plates.set(m.id, { key, plate, used:true });
    return plate;
  }
  /** 使わなくなった寸法を捨てる */
  #tidy() { for (const [id, p] of this.plates) { if (!p.used) this.plates.delete(id); p.used = false; } }
  /** 書体が読み込まれたら、寸法を測り直す */
  refresh() { this.plates.clear(); }

  /**
   * @param {{now:number, area:{x:number,y:number,w:number,h:number}, safe?:{x:number,y:number,w:number,h:number}, view:{x:number,y:number,w:number,h:number,mirror?:boolean}, meters:object[], slips?:object[], scale?:number}} scene
   *   area は見えている範囲、safe はそのうち銘板を置いてよい範囲、view は映像全体が写る範囲（はみ出してもよい）。
   *   slips は、計測したときにはもう画面にいなかった相手。写しを添えた札にして、左下に出す
   */
  drawMeters({ now, area, safe = area, view, meters, slips = [], scale = 1 }) {
    const { ctx } = this, base = clamp(Math.min(area.w, area.h) / 420, 0.9, 2.6) * scale;
    const crowd = meters.length > 2 ? 0.8 : meters.length > 1 ? 0.9 : 1, placed = [];
    // 奥（小さい枠）から描き、手前の相手の銘板が隠れないようにする
    const list = meters.map(m => {
      const b = m.box, x = view.x + (view.mirror ? 1 - b.x - b.w : b.x) * view.w, y = view.y + b.y * view.h, w = b.w * view.w, h = b.h * view.h;
      const u = Math.max(base * crowd * clamp(Math.max(w, h * 0.55) / (150 * base), 0.72, 1), 0.78 * Math.max(1, base * 0.8)), margin = clamp(Math.min(w, h) * 0.05, 5 * u, 14 * u);
      return { m, u, box:{ x:x - margin, y:y - margin, w:w + margin * 2, h:h + margin * 2 } };
    }).sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h);
    // 置き場所は、札、大きい相手の順に決める。描くのは小さい（奥の）相手から
    const notes = this.#layoutSlips({ now, area:safe, slips, scale }), spots = notes.map(n => n.rect);
    for (const item of list) {
      const { m, u, box } = item, plate = item.plate = this.plate(m, u, Math.min(area.w - 14 * u, 320 * u));
      item.spot = placePlate({ box, plate, area:safe, u, before:m.side, plates:spots, others:list.filter(o => o !== item).map(o => o.box) });
      m.side = item.spot.side;
      spots.push(item.spot);
    }
    for (const { m, u, box, plate, spot } of list.toReversed()) {
      const fade = item => (item.hideAt ? 1 - span(now, item.hideAt, 260) : 1) * mix(1, 0.4, item.lostFor ? clamp(item.lostFor / 500, 0, 1) : 0), alpha = fade(m);
      if (alpha <= 0) continue;
      const gap = spot.side === "inside" ? 0.05 : clamp(plate.w * 0.94 / (2 * (box.w + box.h)), 0.06, 0.34);
      ctx.save();
      ctx.globalAlpha = alpha;
      if (tierOf(m.reading) === "extreme") { const shake = (1 - span(now, m.shownAt + ROLL, 500)) * span(now, m.shownAt + 250, 300) * 2.6 * u; ctx.translate(Math.sin(now / 17) * shake, Math.cos(now / 13) * shake); }
      drawRing(ctx, new Ring(box.x, box.y, box.w, box.h, Math.min(box.w, box.h) * 0.24, spot.side === "top"), m, now, u, gap);
      ctx.restore();
      placed.push({ m, u, plate, spot, alpha });
    }
    for (const { m, u, plate, spot, alpha } of placed) {
      const elapsed = now - m.shownAt - 120, t = m.stay ? 1 : easeOut(span(now, m.shownAt + 60, 300));
      // 少しの移動は滑らかに追い、反対側へ移るときは、相手の上を横切らずに消えて現れる
      let at = spot;
      if (m.plateAt && m.ease) {
        if (Math.hypot(spot.x - m.plateAt.x, spot.y - m.plateAt.y) > plate.h * 0.8) m.movedAt = now;
        else at = { x:m.plateAt.x + (spot.x - m.plateAt.x) * m.ease, y:m.plateAt.y + (spot.y - m.plateAt.y) * m.ease };
      }
      if (m.ease) m.plateAt = { x:at.x, y:at.y };
      ctx.save();
      ctx.globalAlpha = alpha * t * (m.movedAt ? span(now, m.movedAt, 200) : 1);
      ctx.translate(0, (1 - t) * 14 * u);
      drawPlate(ctx, plate, at.x, at.y, { elapsed, seal:m.sealAt == null || now < m.sealAt ? -1 : span(now, m.sealAt, SEAL), tier:tierOf(m.reading) });
      ctx.restore();
    }
    for (const n of notes) this.#drawSlip(n);
    this.#tidy();
    return placed.map(p => ({ id:p.m.id, side:p.spot.side, rect:{ x:p.spot.x, y:p.spot.y, w:p.plate.w, h:p.plate.h } }));
  }

  #layoutSlips({ now, area, slips, scale }) {
    const u = clamp(Math.min(area.w, area.h) / 420, 0.86, 2) * 0.86 * scale, gap = 9 * u;
    let bottom = area.y + area.h - gap;
    return slips.toReversed().map(m => {
      const plate = this.plate(m, u, Math.min(area.w * 0.62, 280 * u)), size = plate.h, t = easeOut(span(now, m.shownAt, 360)), out = m.hideAt ? span(now, m.hideAt, 320) : 0;
      const rect = { x:area.x + gap - (1 - t) * 46 * u, y:bottom - size, w:size + plate.w - 7 * u, h:size };
      bottom -= (size + gap) * (1 - easeInOut(out));
      return { m, u, plate, rect, now, alpha:t * (1 - out) };
    });
  }
  /** 撮った瞬間の切り抜きと、銘板 */
  #drawSlip({ m, u, plate, rect, now, alpha }) {
    if (alpha <= 0) return;
    const { ctx } = this, { x, y, h:size } = rect;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.shadowColor = "rgba(5,14,38,.42)"; ctx.shadowBlur = 16 * u; ctx.shadowOffsetY = 5 * u;
    rounded(ctx, x, y, size, size, 7 * u); ctx.fillStyle = INK.navy; ctx.fill();
    ctx.shadowColor = "transparent";
    if (m.picture) { ctx.save(); rounded(ctx, x + 2 * u, y + 2 * u, size - 4 * u, size - 4 * u, 5.4 * u); ctx.clip(); ctx.drawImage(m.picture, x + 2 * u, y + 2 * u, size - 4 * u, size - 4 * u); ctx.restore(); }
    drawPlate(ctx, plate, x + size - 7 * u, y, { elapsed:now - m.shownAt - 120, seal:m.sealAt == null || now < m.sealAt ? -1 : span(now, m.sealAt, SEAL), tier:tierOf(m.reading) });
    ctx.restore();
  }

  /** 映像の上端に出す断り書き。画面と録画で共通。使った高さを返す */
  drawBanner({ area, text, scale = 1 }) {
    if (!text) return 0;
    const { ctx } = this, u = clamp(Math.min(area.w, area.h) / 430, 0.78, 2.2) * scale, f = fit(ctx, text, area.w - 44 * u, 700, 12 * u, 8 * u), h = 23 * u, y = area.y + 15 * u;
    ctx.save();
    font(ctx, 700, f.size);
    const w = ctx.measureText(f.text).width + 22 * u, x = area.x + (area.w - w) / 2;
    rounded(ctx, x, y, w, h, h / 2); ctx.fillStyle = "rgba(15,35,80,.86)"; ctx.fill();
    ctx.textAlign = "center"; ctx.textBaseline = "alphabetic"; ctx.fillStyle = "#fff"; ctx.fillText(f.text, area.x + area.w / 2, y + h / 2 + f.size * 0.36);
    ctx.restore();
    return 15 * u + h;
  }

  /** 画面の縁の物差しと、計算尺のカーソル。cursor は 0〜1、strength は濃さ */
  drawFrame({ now, area, cursor, strength, scale = 1 }) {
    const { ctx } = this, u = clamp(Math.min(area.w, area.h) / 430, 0.78, 2.2) * scale, step = 9 * u, n = Math.floor(area.w / step), x0 = area.x + (area.w - n * step) / 2;
    ctx.save();
    for (const pass of [0, 1]) {
      ctx.beginPath();
      for (let i = 0; i <= n; i++) {
        const x = x0 + i * step, near = Math.max(0, 1 - Math.abs(x - area.x - cursor * area.w) / (46 * u)) * strength;
        const l = (i % 10 === 0 ? 11 : i % 5 === 0 ? 8 : 5) * u + near * 7 * u;
        ctx.moveTo(x, area.y); ctx.lineTo(x, area.y + l); ctx.moveTo(x, area.y + area.h); ctx.lineTo(x, area.y + area.h - l);
      }
      ctx.lineWidth = (pass ? 1.1 : 2.6) * u; ctx.strokeStyle = pass ? "rgba(255,255,255,.82)" : "rgba(8,18,46,.22)"; ctx.stroke();
    }
    if (strength > 0.01) {
      const x = area.x + cursor * area.w, w = 15 * u, h = 21 * u;
      ctx.globalAlpha = strength;
      ctx.lineWidth = 3.4 * u; ctx.strokeStyle = "rgba(8,18,46,.28)"; ctx.beginPath(); ctx.moveTo(x, area.y); ctx.lineTo(x, area.y + area.h); ctx.stroke();
      ctx.lineWidth = 1.5 * u; ctx.strokeStyle = INK.amber; ctx.stroke();
      ctx.fillStyle = INK.enamel; ctx.shadowColor = "rgba(5,14,38,.4)"; ctx.shadowBlur = 6 * u;
      for (const [y, s] of [[area.y, 1], [area.y + area.h, -1]]) { ctx.beginPath(); ctx.moveTo(x - w / 2, y); ctx.lineTo(x + w / 2, y); ctx.lineTo(x + w / 2, y + s * h * 0.62); ctx.lineTo(x, y + s * h); ctx.lineTo(x - w / 2, y + s * h * 0.62); ctx.fill(); }
      ctx.shadowBlur = 0; ctx.fillStyle = INK.navy;
      for (const [y, s] of [[area.y, 1], [area.y + area.h, -1]]) ctx.fillRect(x - 0.7 * u, y + (s > 0 ? 0 : -h * 0.62), 1.4 * u, h * 0.62);
    }
    ctx.restore();
  }
}
