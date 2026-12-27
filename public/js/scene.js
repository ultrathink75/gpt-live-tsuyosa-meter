// 体験モードの舞台。カメラの代わりに、動く絵を描く。
// 剣道の稽古場に人が現れ、竹刀を取って構え、猫が通り、テレビがつく。すべてこのアプリのために描いたもの。
// 酔っ払い度では同じ場所が打ち上げの席になる。竹刀の代わりにジョッキを持ち、乾杯し、頭にネクタイを巻く。

const C = { wall:"#8d9284", wallDark:"#777c70", beam:"#5a4a38", floor:"#b08d5f", floorDark:"#9a7a50", light:"#efe6cf", paper:"#f1ead8", skin:"#e2b48e", skinDark:"#c99a75", hair:"#2b2a2e", gi:"#eef0ea", giShade:"#cfd3cb", hakama:"#2a3352", hakamaDark:"#1d2440", bamboo:"#d9bd7c", leather:"#f3ece0", cat:"#f2ede4", orange:"#d98a45", black:"#3a3536", screen:"#101622" };
export const LENGTH = 47000;

const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ease = t => { t = clamp(t); return t * t * (3 - 2 * t); };
const step = (t, a, b) => ease((t - a) / (b - a));
const lerp = (a, b, t) => a + (b - a) * t;

export class Scene {
  constructor(canvas) { this.canvas = canvas; this.ctx = canvas.getContext("2d"); this.actors = {}; this.party = false; }

  resize(w, h) { if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; this.back = null; } }

  /** 時刻 t（ミリ秒）の、登場するものの様子 */
  state(t) {
    t %= LENGTH;
    const s = t / 1000;
    const walkIn = step(s, 1.2, 4.6), leave = step(s, 39, 43.5), hold = step(s, 9.6, 10.6) * (1 - step(s, 38, 38.8)), guard = step(s, 10.8, 11.8) * (1 - step(s, 37, 38));
    const lift = step(s, 25.6, 26.1) * (1 - step(s, 26.35, 26.55)), hit = step(s, 26.35, 26.55) * (1 - step(s, 28.2, 29));
    const catIn = step(s, 14.6, 17.8), catOut = step(s, 40.5, 42.5), arch = step(s, 30.4, 31) * (1 - step(s, 39.5, 40.5)), tv = step(s, 19.6, 19.9) * (1 - step(s, 35, 35.2));
    if (this.party) return {
      s, person:{ on:s > 1.2 && s < 43.5, x:lerp(-0.18, 0.4, walkIn) + 0.9 * leave, walking:(walkIn > 0 && walkIn < 1) || (leave > 0 && leave < 1), hold, guard:0, lift:0, hit:0, reach:step(s, 8.6, 9.5) * (1 - step(s, 9.7, 10.6)), toast:step(s, 14, 14.8) * (1 - step(s, 21, 21.8)) + step(s, 32, 32.8) * (1 - step(s, 37, 38)), tie:step(s, 24.6, 25) },
      cat:{ on:s > 14.6 && s < 42.5, x:lerp(1.2, 0.79, catIn) + 0.45 * catOut, walking:(catIn > 0 && catIn < 1) || (catOut > 0 && catOut < 1), sit:step(s, 18, 18.7) * (1 - step(s, 40, 40.4)), arch:0, right:catOut > 0 },
      tv:0,
    };
    return {
      s, person:{ on:s > 1.2 && s < 43.5, x:lerp(-0.18, 0.4, walkIn) + 0.9 * leave + 0.045 * hit, walking:(walkIn > 0 && walkIn < 1) || (leave > 0 && leave < 1), hold, guard, lift, hit, reach:step(s, 8.6, 9.5) * (1 - step(s, 9.7, 10.6)) },
      cat:{ on:s > 14.6 && s < 42.5, x:lerp(1.2, 0.79, catIn) + 0.45 * catOut, walking:(catIn > 0 && catIn < 1) || (catOut > 0 && catOut < 1), sit:step(s, 18, 18.7) * (1 - step(s, 30, 30.4)), arch, right:catOut > 0 },
      tv,
    };
  }

  layout(w, h) {
    const tall = h > w, k = tall ? Math.min(h / 1080, w / 600) : Math.min(h / 720, w / 1000), floor = h * (tall ? 0.73 : 0.79);
    const tvW = tall ? w * 0.56 : 300 * k, tvH = tvW * 0.58;
    return { w, h, k, floor, tall, tv:{ x:tall ? w * 0.38 : w * 0.655, y:tall ? h * 0.13 : h * 0.17, w:tvW, h:tvH }, rack:{ x:w * (tall ? 0.72 : 0.535) } };
  }

  background(L) {
    const c = document.createElement("canvas");
    c.width = L.w; c.height = L.h;
    const g = c.getContext("2d"), { w, h, k, floor } = L;
    g.fillStyle = C.wall; g.fillRect(0, 0, w, floor);
    // 板壁
    for (let x = 0, i = 0; x < w; x += 58 * k, i++) { g.fillStyle = i % 2 ? C.wall : "#868b7d"; g.fillRect(x, 0, 58 * k, floor); g.fillStyle = "rgba(40,44,36,.35)"; g.fillRect(x, 0, 1.6 * k, floor); }
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    g.strokeStyle = "rgba(50,54,44,.12)"; g.lineWidth = 1.2 * k;
    for (let i = 0; i < 90; i++) { const x = rnd() * w, y = rnd() * floor, l = (30 + rnd() * 120) * k; g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x + 3 * k, y + l * 0.3, x - 3 * k, y + l * 0.6, x + 1.5 * k, y + l); g.stroke(); }
    g.fillStyle = C.beam; g.fillRect(0, floor - 26 * k, w, 26 * k); g.fillRect(0, 0, w, 20 * k);
    g.fillStyle = "rgba(255,255,255,.09)"; g.fillRect(0, floor - 26 * k, w, 3 * k);
    // 障子
    const sx = L.tall ? -w * 0.1 : w * 0.03, sw = L.tall ? w * 0.34 : 236 * k, sy = h * (L.tall ? 0.16 : 0.12), sh = floor - sy - 44 * k;
    g.fillStyle = C.beam; g.fillRect(sx - 10 * k, sy - 10 * k, sw + 20 * k, sh + 20 * k);
    const sun = g.createLinearGradient(sx, sy, sx + sw, sy + sh); sun.addColorStop(0, "#fff7e2"); sun.addColorStop(1, "#e2d3b0");
    g.fillStyle = sun; g.fillRect(sx, sy, sw, sh);
    g.fillStyle = "#6b5842";
    for (let i = 1; i < 4; i++) g.fillRect(sx + sw * i / 4 - 2 * k, sy, 4 * k, sh);
    for (let i = 1; i < 6; i++) g.fillRect(sx, sy + sh * i / 6 - 1.6 * k, sw, 3.2 * k);
    // 掛け軸。墨の一筆だけ
    if (!L.tall) {
      const x = w * 0.45, y = h * 0.12;
      g.fillStyle = "#4d4635"; g.fillRect(x - 38 * k, y - 6 * k, 76 * k, 6 * k); g.fillStyle = C.paper; g.fillRect(x - 34 * k, y, 68 * k, 190 * k); g.fillStyle = "#4d4635"; g.fillRect(x - 38 * k, y + 190 * k, 76 * k, 6 * k);
      g.strokeStyle = "#26252a"; g.lineCap = "round"; g.lineWidth = 9 * k; g.beginPath(); g.moveTo(x - 20 * k, y + 82 * k); g.quadraticCurveTo(x, y + 74 * k, x + 21 * k, y + 80 * k); g.stroke();
      g.fillStyle = "#b8402f"; g.fillRect(x + 12 * k, y + 150 * k, 12 * k, 12 * k);
    }
    // 床板と、窓からの光
    g.fillStyle = C.floor; g.fillRect(0, floor, w, h - floor);
    for (let i = 0; i < 7; i++) { const y = floor + (h - floor) * (i / 7) ** 1.5; g.fillStyle = i % 2 ? "rgba(90,66,38,.13)" : "rgba(255,240,205,.07)"; g.fillRect(0, y, w, (h - floor) / 5); g.fillStyle = "rgba(70,50,28,.35)"; g.fillRect(0, y, w, 1.6 * k); }
    for (let i = 0; i < 26; i++) { const y = floor + rnd() * (h - floor), x = rnd() * w; g.fillStyle = "rgba(70,50,28,.3)"; g.fillRect(x, y, 2 * k, 14 * k); }
    g.fillStyle = "rgba(255,243,210,.2)"; g.beginPath(); g.moveTo(sx, floor); g.lineTo(sx + sw, floor); g.lineTo(sx + sw + 190 * k, h); g.lineTo(sx + 50 * k, h); g.fill();
    // 竹刀掛け
    const rx = L.rack.x, ry = floor - 178 * k;
    g.fillStyle = C.beam; for (const dx of [-64, 58]) g.fillRect(rx + dx * k, ry - 14 * k, 8 * k, 70 * k);
    for (const y of [ry + 8 * k, ry + 38 * k]) { g.strokeStyle = C.bamboo; g.lineWidth = 6 * k; g.lineCap = "round"; g.beginPath(); g.moveTo(rx - 92 * k, y); g.lineTo(rx + 88 * k, y); g.stroke(); g.strokeStyle = C.leather; g.beginPath(); g.moveTo(rx - 92 * k, y); g.lineTo(rx - 46 * k, y); g.stroke(); }
    return c;
  }

  draw(t) {
    const { ctx:g, canvas } = this, L = this.layout(canvas.width, canvas.height), S = this.state(t);
    if (!this.back) this.back = this.background(L);
    // 手持ちカメラの、わずかな揺れ
    const dx = Math.sin(t / 1700) * 5 * L.k + Math.sin(t / 610) * 1.6 * L.k, dy = Math.cos(t / 1300) * 3 * L.k;
    g.setTransform(1.03, 0, 0, 1.03, -L.w * 0.015 + dx, -L.h * 0.015 + dy);
    g.drawImage(this.back, 0, 0);
    this.actors = {};
    this.tv(g, L, S);
    if (S.person.on) this.person(g, L, S.person, t);
    if (S.cat.on) this.cat(g, L, S.cat, t);
    g.setTransform(1, 0, 0, 1, 0, 0);
    for (const a of Object.values(this.actors)) {
      const m = v => v, x0 = a.x0 * 1.03 - L.w * 0.015 + dx, y0 = a.y0 * 1.03 - L.h * 0.015 + dy, x1 = a.x1 * 1.03 - L.w * 0.015 + dx, y1 = a.y1 * 1.03 - L.h * 0.015 + dy;
      const cx0 = clamp(m(x0) / L.w), cy0 = clamp(y0 / L.h), cx1 = clamp(x1 / L.w), cy1 = clamp(y1 / L.h);
      a.box = { x:cx0, y:cy0, w:cx1 - cx0, h:cy1 - cy0 };
    }
    return S;
  }
  mark(name, points, pad = 0) {
    const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
    this.actors[name] = { x0:Math.min(...xs) - pad, y0:Math.min(...ys) - pad, x1:Math.max(...xs) + pad, y1:Math.max(...ys) + pad };
  }

  tv(g, L, S) {
    const { x, y, w, h } = L.tv, k = L.k;
    g.fillStyle = "#20232b"; g.beginPath(); g.roundRect(x - 8 * k, y - 8 * k, w + 16 * k, h + 16 * k, 8 * k); g.fill();
    g.fillStyle = C.screen; g.fillRect(x, y, w, h);
    g.fillStyle = "rgba(255,255,255,.05)"; g.beginPath(); g.moveTo(x, y); g.lineTo(x + w * 0.5, y); g.lineTo(x + w * 0.2, y + h); g.lineTo(x, y + h); g.fill();
    if (S.tv <= 0) return;
    g.save(); g.beginPath(); g.rect(x, y + h * (1 - S.tv) / 2, w, h * S.tv); g.clip();
    const sky = g.createLinearGradient(x, y, x, y + h); sky.addColorStop(0, "#5f7f6e"); sky.addColorStop(1, "#b9c98a"); g.fillStyle = sky; g.fillRect(x, y, w, h);
    g.fillStyle = "#6d8a4e"; g.beginPath(); g.moveTo(x, y + h); for (let i = 0; i <= 8; i++) g.lineTo(x + w * i / 8, y + h * (0.72 + 0.09 * Math.sin(i * 1.7))); g.lineTo(x + w, y + h); g.fill();
    // 作品の絵は描けないので、名前だけの札を映す
    const cw = w * 0.5, ch = h * 0.66, cx = x + w * 0.5 - cw / 2 + Math.sin(S.s * 1.3) * w * 0.05, cy = y + h * 0.17;
    g.fillStyle = "#fbfaf5"; g.beginPath(); g.roundRect(cx, cy, cw, ch, 5 * k); g.fill(); g.strokeStyle = "#5d3f73"; g.lineWidth = 3.4 * k; g.stroke();
    g.fillStyle = "#3a2849"; g.textAlign = "center"; g.textBaseline = "middle";
    g.font = `900 ${cw * 0.165}px 'Zen Kaku Gothic New', sans-serif`; g.fillText("フリーザ", cx + cw / 2, cy + ch * 0.35);
    g.font = `700 ${cw * 0.115}px 'Zen Kaku Gothic New', sans-serif`; g.fillText("第一形態", cx + cw / 2, cy + ch * 0.6);
    g.font = `500 ${cw * 0.075}px 'Zen Kaku Gothic New', sans-serif`; g.fillText("（名前だけの見本）", cx + cw / 2, cy + ch * 0.81);
    g.restore();
    this.mark("screen", [[cx, cy], [cx + cw, cy + ch]]);
  }

  person(g, L, P, t) {
    const H = 430 * L.k, floor = L.floor + 64 * L.k, x = P.x * L.w, sway = Math.sin(t / 820) * 0.004 * H, stride = P.walking ? Math.sin(t / 165) : 0, bob = P.walking ? Math.abs(Math.cos(t / 165)) * 0.012 * H : Math.sin(t / 900) * 0.003 * H;
    const at = (u, v) => [x + u * H, floor - v * H - (v > 0.1 ? bob : 0)];
    const lean = 0.03 * P.guard + 0.05 * P.hit, hip = at(0, 0.5), chest = at(0.012 + lean * 0.6, 0.72), neck = at(0.015 + lean, 0.83), head = at(0.03 + lean * 1.15, 0.905);
    g.fillStyle = "rgba(40,28,14,.28)"; g.beginPath(); g.ellipse(x + 0.02 * H, floor + 0.012 * H, 0.2 * H, 0.028 * H, 0, 0, 7); g.fill();
    // 足
    const spread = 0.075 + 0.03 * P.guard + 0.05 * P.hit, feet = [[-spread + stride * 0.05, Math.max(0, -stride) * 0.03], [spread - stride * 0.05 + 0.02, Math.max(0, stride) * 0.03]];
    g.fillStyle = C.skinDark;
    for (const [u, v] of feet) { const [fx, fy] = [x + u * H, floor - v * H]; g.beginPath(); g.ellipse(fx + 0.022 * H, fy - 0.006 * H, 0.043 * H, 0.016 * H, 0, 0, 7); g.fill(); }
    // 肩、ひじ、手。姿勢ごとの位置を混ぜる
    const pose = (rest, reach, hold, guard, lift, hit) => { let u = lerp(rest[0], hold[0], P.hold), v = lerp(rest[1], hold[1], P.hold); u = lerp(u, reach[0], P.reach); v = lerp(v, reach[1], P.reach); u = lerp(u, guard[0], P.guard); v = lerp(v, guard[1], P.guard); u = lerp(u, lift[0], P.lift); v = lerp(v, lift[1], P.lift); u = lerp(u, hit[0], P.hit); v = lerp(v, hit[1], P.hit); if (this.party && rest === FRONT) { u = lerp(lerp(u, 0.15, P.hold), 0.2, P.toast); v = lerp(lerp(v, 0.62, P.hold), 0.96, P.toast); } return at(u, v); };
    const swing = P.walking ? stride * 0.05 : 0, FRONT = [0.075 - swing, 0.45], front = pose(FRONT, [0.27, 0.58], [0.1, 0.46], [0.19, 0.55], [0.09, 0.98], [0.3, 0.71]), back = pose([-0.06 + swing, 0.45], [-0.03, 0.47], [-0.055, 0.45], [0.105, 0.505], [0.02, 0.93], [0.215, 0.685]);
    const sf = at(0.045 + lean, 0.775), sb = at(-0.045 + lean, 0.77);
    const elbow = (a, b, bend) => { const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2, ddx = b[0] - a[0], ddy = b[1] - a[1], l = Math.hypot(ddx, ddy) || 1; const need = Math.sqrt(Math.max(0, (0.165 * H) ** 2 - (l / 2) ** 2)); return [mx - ddy / l * need * bend, my + ddx / l * need * bend]; };
    const ef = elbow(sf, front, 1), eb = elbow(sb, back, 1);
    const limb = (points, width, color) => { g.strokeStyle = color; g.lineWidth = width * H; g.lineCap = "round"; g.lineJoin = "round"; g.beginPath(); points.forEach((p, i) => i ? g.lineTo(...p) : g.moveTo(...p)); g.stroke(); };
    const part = (a, b, f) => [lerp(a[0], b[0], f), lerp(a[1], b[1], f)];
    // 奥の腕
    limb([eb, back], 0.044, C.skinDark); limb([sb, eb, part(eb, back, 0.35)], 0.078, C.giShade);
    // 竹刀
    let tip = null;
    if (P.hold > 0.01 && !this.party) {
      const angle = lerp(lerp(lerp(1.35, -0.62, P.guard), -2.35, P.lift), -0.16, P.hit), grip = P.guard > 0.05 || P.hit > 0 || P.lift > 0 ? back : front, len = 0.62 * H * P.hold, c = Math.cos(angle), s = Math.sin(angle);
      const tail = [grip[0] - c * 0.05 * H, grip[1] - s * 0.05 * H]; tip = [grip[0] + c * len, grip[1] + s * len];
      const p = f => part(tail, tip, f);
      limb([p(0.26), tip], 0.019, C.bamboo); limb([p(0.62), p(0.64)], 0.024, C.leather); limb([p(0.96), tip], 0.022, C.leather); limb([tail, p(0.26)], 0.021, C.leather);
      g.strokeStyle = "rgba(120,92,44,.7)"; g.lineWidth = 0.003 * H; g.beginPath(); g.moveTo(...p(0.27)); g.lineTo(...p(0.95)); g.stroke();
      const guardAt = p(0.265); g.fillStyle = "#c8a15a"; g.beginPath(); g.ellipse(...guardAt, 0.012 * H, 0.028 * H, angle, 0, 7); g.fill();
    }
    // 袴
    const w0 = 0.082, w1 = 0.155 + 0.03 * P.guard + 0.03 * P.hit, flare = stride * 0.02;
    g.fillStyle = C.hakama; g.beginPath(); g.moveTo(...at(-w0, 0.545)); g.lineTo(...at(w0 + 0.012, 0.545)); g.quadraticCurveTo(...at(w0 + 0.05, 0.28), ...at(w1 + 0.02 + flare, 0.045)); g.quadraticCurveTo(...at(0, 0.025), ...at(-w1 + flare, 0.045)); g.quadraticCurveTo(...at(-w0 - 0.035, 0.28), ...at(-w0, 0.545)); g.fill();
    g.strokeStyle = C.hakamaDark; g.lineWidth = 0.0065 * H;
    for (const f of [-0.62, -0.28, 0.06, 0.4, 0.72]) { g.beginPath(); g.moveTo(...at(f * w0, 0.52)); g.quadraticCurveTo(...at(f * w0 * 1.6, 0.28), ...at(f * w1 + flare, 0.05)); g.stroke(); }
    // 道着
    g.fillStyle = C.gi; g.beginPath(); g.moveTo(...at(-0.052 + lean, 0.815)); g.quadraticCurveTo(...at(-0.105 + lean, 0.79), ...at(-0.1 + lean * 0.5, 0.68)); g.lineTo(...at(-w0 - 0.006, 0.535)); g.lineTo(...at(w0 + 0.016, 0.535)); g.lineTo(...at(0.105 + lean * 0.5, 0.69)); g.quadraticCurveTo(...at(0.1 + lean, 0.8), ...at(0.066 + lean, 0.815)); g.closePath(); g.fill();
    g.fillStyle = C.giShade; g.beginPath(); g.moveTo(...at(-0.1 + lean * 0.5, 0.68)); g.lineTo(...at(-w0 - 0.006, 0.535)); g.lineTo(...at(-0.028, 0.535)); g.quadraticCurveTo(...at(-0.05, 0.62), ...at(-0.1 + lean * 0.5, 0.68)); g.fill();
    g.strokeStyle = C.giShade; g.lineWidth = 0.013 * H; g.beginPath(); g.moveTo(...at(-0.03 + lean, 0.818)); g.lineTo(...at(0.052, 0.55)); g.moveTo(...at(0.06 + lean, 0.815)); g.lineTo(...at(0.02 + lean * 0.5, 0.69)); g.stroke();
    g.fillStyle = C.hakamaDark; g.beginPath(); g.moveTo(...at(-w0 - 0.004, 0.565)); g.lineTo(...at(w0 + 0.016, 0.565)); g.lineTo(...at(w0 + 0.016, 0.525)); g.lineTo(...at(-w0 - 0.004, 0.525)); g.fill();
    // 首と頭
    limb([neck, at(0.02 + lean * 1.05, 0.86)], 0.05, C.skinDark);
    const [hx, hy] = [head[0] + sway, head[1]], r = 0.066 * H;
    g.fillStyle = C.skin; g.beginPath(); g.ellipse(hx, hy, r * 0.88, r * 1.06, 0, 0, 7); g.fill();
    g.beginPath(); g.moveTo(hx + r * 0.8, hy - r * 0.02); g.lineTo(hx + r * 1.05, hy + r * 0.24); g.lineTo(hx + r * 0.76, hy + r * 0.32); g.fill();
    g.fillStyle = C.hair; g.beginPath(); g.moveTo(hx + r * 0.8, hy - r * 0.42); g.quadraticCurveTo(hx + r * 0.66, hy - r * 1.3, hx - r * 0.1, hy - r * 1.24); g.quadraticCurveTo(hx - r * 1.2, hy - r * 1.18, hx - r * 1.02, hy + r * 0.12); g.quadraticCurveTo(hx - r * 0.96, hy + r * 0.62, hx - r * 0.56, hy + r * 0.6); g.lineTo(hx - r * 0.42, hy - r * 0.08); g.quadraticCurveTo(hx - r * 0.2, hy - r * 0.52, hx + r * 0.8, hy - r * 0.42); g.fill();
    g.fillStyle = C.skinDark; g.beginPath(); g.ellipse(hx - r * 0.3, hy + r * 0.1, r * 0.15, r * 0.22, 0, 0, 7); g.fill();
    g.strokeStyle = "#23262f"; g.lineWidth = r * 0.085; g.beginPath(); g.roundRect(hx + r * 0.26, hy - r * 0.2, r * 0.46, r * 0.36, r * 0.1); g.moveTo(hx + r * 0.26, hy - r * 0.06); g.lineTo(hx - r * 0.26, hy); g.stroke();
    g.fillStyle = "#23262f"; g.beginPath(); g.arc(hx + r * 0.5, hy - r * 0.01, r * 0.07, 0, 7); g.fill();
    g.beginPath(); g.moveTo(hx + r * 0.4, hy + r * 0.56); g.lineTo(hx + r * 0.7, hy + r * 0.52); g.lineWidth = r * 0.07; g.stroke();
    if (P.tie > 0.02) {
      // 頭に巻いたネクタイ
      g.save(); g.globalAlpha = P.tie; g.fillStyle = "#b8402f"; g.beginPath(); g.moveTo(hx - r * 1.04, hy - r * 0.42); g.quadraticCurveTo(hx - r * 0.1, hy - r * 0.86, hx + r * 0.86, hy - r * 0.6); g.lineTo(hx + r * 0.88, hy - r * 0.34); g.quadraticCurveTo(hx - r * 0.1, hy - r * 0.58, hx - r * 1.04, hy - r * 0.14); g.fill();
      g.beginPath(); g.moveTo(hx - r * 0.96, hy - r * 0.36); g.lineTo(hx - r * 1.5, hy + r * 0.9 + sway * 4); g.lineTo(hx - r * 1.2, hy + r * 1.24 + sway * 4); g.lineTo(hx - r * 0.98, hy + r * 0.86 + sway * 4); g.lineTo(hx - r * 0.8, hy - r * 0.2); g.fill(); g.restore();
    }
    if (this.party && P.hold > 0.01) {
      // ジョッキ。中身は描き分けない
      const m = 0.052 * H, mx = front[0] + m * 0.9, my = front[1] - m * 0.4;
      g.save(); g.globalAlpha = P.hold; g.strokeStyle = "rgba(245,247,250,.95)"; g.lineWidth = m * 0.24; g.beginPath(); g.roundRect(mx - m * 1.15, my - m * 0.62, m * 0.8, m * 1.2, m * 0.3); g.stroke();
      g.fillStyle = "#eab54a"; g.beginPath(); g.roundRect(mx - m * 0.62, my - m * 0.9, m * 1.3, m * 1.9, m * 0.16); g.fill(); g.lineWidth = m * 0.12; g.stroke();
      g.fillStyle = "#fffdf4"; for (const [dx, k] of [[-0.4, 0.34], [0.02, 0.42], [0.44, 0.34]]) { g.beginPath(); g.arc(mx + m * dx, my - m * 0.92, m * k, 0, 7); g.fill(); }
      g.restore();
    }
    // 手前の腕
    limb([ef, front], 0.047, C.skin); limb([sf, ef, part(ef, front, 0.35)], 0.086, C.gi);
    g.strokeStyle = C.giShade; g.lineWidth = 0.006 * H; g.beginPath(); g.moveTo(...part(sf, ef, 0.3)); g.lineTo(...part(sf, ef, 0.95)); g.stroke();
    for (const [p, c] of [[back, C.skinDark], [front, C.skin]]) { g.fillStyle = c; g.beginPath(); g.arc(p[0], p[1], 0.026 * H, 0, 7); g.fill(); }
    this.mark("person", [at(-w1, 0), at(w1 + 0.03, 0), [hx, hy - r * 1.24], ef, eb, front, back], 0.012 * H);
    this.actors.person.tip = tip;
  }

  cat(g, L, K, t) {
    const S = 128 * L.k * (L.tall ? 0.98 : 1), floor = L.floor + (L.h - L.floor) * 0.6, x = (K.x - (L.tall ? 0.035 : 0)) * L.w, f = K.right ? 1 : -1, w = K.walking ? Math.sin(t / 95) : 0;
    const p = (u, v) => [x + u * S * f, floor - v * S];
    const sit = K.sit, arch = K.arch, line = (pts, width, color) => { g.strokeStyle = color; g.lineWidth = width * S; g.lineCap = "round"; g.lineJoin = "round"; g.beginPath(); pts.forEach((q, i) => i ? g.lineTo(...q) : g.moveTo(...q)); g.stroke(); };
    g.fillStyle = "rgba(40,28,14,.28)"; g.beginPath(); g.ellipse(x, floor + 0.02 * S, 0.68 * S, 0.07 * S, 0, 0, 7); g.fill();
    const rump = p(-0.42 + 0.1 * sit, lerp(lerp(0.5, 0.26, sit), 0.56, arch)), shoulder = p(0.3 - 0.02 * sit, lerp(lerp(0.52, 0.58, sit), 0.5, arch)), top = p(-0.05, lerp(lerp(0.6, 0.52, sit), 0.98, arch)), head = p(0.52 - 0.1 * sit, lerp(lerp(0.72, 0.86, sit), 0.6, arch));
    // しっぽ
    const wave = Math.sin(t / 420) * 0.06;
    g.strokeStyle = C.orange; g.lineWidth = lerp(0.09, 0.17, arch) * S; g.lineCap = "round"; g.beginPath(); g.moveTo(...rump);
    g.bezierCurveTo(...p(-0.7, lerp(0.5, 0.75, arch)), ...p(-0.82 + wave, lerp(0.7, 1.1, arch)), ...p(-0.66 + wave * 2, lerp(lerp(0.98, 0.3, sit), 1.36, arch))); g.stroke();
    // 足
    const leg = (u, phase, back) => { const s = w * phase; line([p(u, 0.42), p(u + 0.04 * s, 0.22), p(u + 0.1 * s, 0.03)], 0.115, back ? "#ddd6ca" : C.cat); };
    if (sit < 0.5) { leg(-0.36, 1, true); leg(0.22, -1, true); leg(-0.46, -1); }
    leg(0.32, 1);
    if (sit >= 0.5) { leg(0.24, 0, true); g.fillStyle = C.cat; g.beginPath(); g.ellipse(...p(-0.26, 0.2), 0.27 * S, 0.21 * S, 0, 0, 7); g.fill(); }
    // 胴
    g.strokeStyle = C.cat; g.lineWidth = 0.36 * S; g.beginPath(); g.moveTo(...rump); g.quadraticCurveTo(...top, ...shoulder); g.stroke();
    g.save(); g.beginPath(); g.moveTo(...rump); g.quadraticCurveTo(...top, ...shoulder); g.lineWidth = 0.35 * S;
    g.fillStyle = C.orange; const spot = (u, v, rx, ry, c) => { g.fillStyle = c; g.beginPath(); g.ellipse(...p(u, v), rx * S, ry * S, 0.3 * f, 0, 7); g.fill(); };
    const up = lerp(lerp(0, -0.12, sit), 0.24, arch);
    spot(-0.26, 0.6 + up, 0.16, 0.09, C.orange); spot(0.06, 0.62 + up, 0.12, 0.08, C.black); g.restore();
    // 頭
    const [hx, hy] = head, r = 0.2 * S;
    line([shoulder, head], 0.24, C.cat);
    g.fillStyle = C.orange; g.beginPath(); g.moveTo(hx - r * 0.86, hy - r * 0.4); g.lineTo(hx - r * 0.72, hy - r * lerp(1.5, 1.05, arch)); g.lineTo(hx - r * 0.1, hy - r * 0.86); g.fill();
    g.fillStyle = C.black; g.beginPath(); g.moveTo(hx + r * 0.86, hy - r * 0.4); g.lineTo(hx + r * 0.72, hy - r * lerp(1.5, 1.05, arch)); g.lineTo(hx + r * 0.1, hy - r * 0.86); g.fill();
    g.fillStyle = C.cat; g.beginPath(); g.ellipse(hx, hy, r * 1.05, r * 0.94, 0, 0, 7); g.fill();
    g.save(); g.clip(); g.fillStyle = C.orange; g.beginPath(); g.ellipse(hx - r * 0.7, hy - r * 0.7, r * 0.7, r * 0.6, 0, 0, 7); g.fill(); g.fillStyle = C.black; g.beginPath(); g.ellipse(hx + r * 0.76, hy - r * 0.76, r * 0.6, r * 0.55, 0, 0, 7); g.fill(); g.restore();
    const blink = t % 3900 < 130 ? 0.1 : lerp(1, 0.55, arch);
    g.fillStyle = "#3c4a2c"; for (const s of [-1, 1]) { g.beginPath(); g.ellipse(hx + r * 0.38 * s + f * r * 0.1, hy + r * 0.02, r * 0.15, r * 0.19 * blink, 0, 0, 7); g.fill(); }
    g.fillStyle = "#c77a72"; g.beginPath(); g.moveTo(hx + f * r * 0.1 - r * 0.1, hy + r * 0.28); g.lineTo(hx + f * r * 0.1 + r * 0.1, hy + r * 0.28); g.lineTo(hx + f * r * 0.1, hy + r * 0.4); g.fill();
    g.strokeStyle = "rgba(60,54,52,.6)"; g.lineWidth = r * 0.045; g.beginPath(); for (const s of [-1, 1]) for (const d of [-0.08, 0.08]) { g.moveTo(hx + s * r * 0.5, hy + r * (0.38 + d)); g.lineTo(hx + s * r * 1.35, hy + r * (0.34 + d * 2.6)); } g.stroke();
    if (arch > 0.4) { g.fillStyle = "#7a2f2b"; g.beginPath(); g.ellipse(hx + f * r * 0.1, hy + r * 0.6, r * 0.2, r * 0.17 * arch, 0, 0, 7); g.fill(); }
    this.mark("cat", [p(-0.78, 0), p(0.5, 0), [hx + f * r * 1.1, hy], [hx, hy - r * 1.4], p(-0.7, lerp(lerp(1, 0.4, sit), 1.42, arch)), top], 0.03 * S);
  }
}

/** 舞台の様子から、判定モデルが返すはずの答えを作る */
export function describeScene(scene, S) {
  const list = [], grid = b => [b.x, b.y, b.x + b.w, b.y + b.h].map(v => Math.round(v * 999));
  const base = { track:"", character_id:"none", size:"human", build:5, muscle:5, weapon:"none", weapon_ja:"", weapon_en:"", stance:"relaxed", age:"unknown", gender:"unknown", name_ja:"", name_en:"", traits_ja:[], traits_en:[], declared_source:"none", declared_ja:"", declared_en:"" };
  const a = scene.actors, P = S.person;
  if (a.person && a.person.box.w > 0.03) list.push({ ...base, kind:"person", box:grid(a.person.box), build:6, muscle:6, age:"30s", gender:"male", traits_ja:["剣道着", "眼鏡"], traits_en:["Kendo uniform", "Glasses"],
    ...(P.hold > 0.6 ? { weapon:"melee", weapon_ja:"竹刀", weapon_en:"Bamboo sword" } : {}), stance:P.hit > 0.3 || P.lift > 0.3 ? "attacking" : P.guard > 0.6 ? "ready" : "relaxed" });
  if (a.screen && S.tv > 0.9) list.push({ ...base, kind:"character", box:grid(a.screen.box), character_id:"frieza_1st_form", name_ja:"フリーザ", name_en:"Frieza" });
  if (a.cat && a.cat.box.w > 0.03) list.push({ ...base, kind:"animal", size:"small", box:grid(a.cat.box), name_ja:"三毛猫", name_en:"Calico cat", stance:S.cat.arch > 0.5 ? "ready" : "relaxed" });
  return list;
}

/** 酔っ払い度の答え。猫は測らないので入れない。talking は、体験用の声を出している間だけ true */
export function describeParty(scene, S, talking) {
  const { person:a } = scene.actors, P = S.person;
  if (!a || a.box.w <= 0.03) return [];
  const box = [a.box.x, a.box.y, a.box.x + a.box.w, a.box.y + a.box.h].map(v => Math.round(v * 999)), cues = [...(P.hold > 0.6 ? ["drink"] : []), ...(P.toast > 0.6 ? ["cheers"] : []), ...(P.tie > 0.6 ? ["tie_on_head"] : [])];
  return [{ kind:"person", track:"", box, age_group:"adult", resting:false, talking, cues, drink_ja:P.hold > 0.6 ? "ジョッキ" : "", drink_en:P.hold > 0.6 ? "Beer mug" : "", name_ja:"", name_en:"", traits_ja:["剣道着", "眼鏡"], traits_en:["Kendo uniform", "Glasses"] }];
}
