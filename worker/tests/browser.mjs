// 本物の Chrome で画面を動かす。GPT-Live の代わりに、同じページの中にもう 1 つの WebRTC の相手を作り、
// 音声・映像・知らせを実際にやり取りさせる。マイクは Chrome の擬似入力、カメラは自分で描いた映像を使う。
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join } from "node:path";
import { after, before, describe, test } from "node:test";
import axe from "axe-core";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = fileURLToPath(new URL("../../public/", import.meta.url));
const TYPES = { ".html":"text/html; charset=utf-8", ".js":"text/javascript", ".mjs":"text/javascript", ".css":"text/css", ".woff2":"font/woff2", ".svg":"image/svg+xml", ".png":"image/png", ".wasm":"application/wasm", ".webmanifest":"application/manifest+json" };
// 本番と同じヘッダーを付け、CSP に触れる作りになっていないかも確かめる
const HEADERS = Object.fromEntries(readFileSync(root + "_headers", "utf8").split("/fonts/*")[0].split("\n").filter(l => /^\s+[\w-]+:/.test(l)).map(l => { const i = l.indexOf(":"); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname), file = join(root, path === "/" ? "index.html" : path);
  if (!file.startsWith(join(root)) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { ...HEADERS, "Content-Type":TYPES[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});

let browser, origin;
before(async () => {
  await new Promise(r => server.listen(0, r));
  origin = `http://localhost:${server.address().port}`;
  browser = await chromium.launch({ channel:process.env.TSUYOSA_CHANNEL ?? "chrome", headless:true, args:["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--autoplay-policy=no-user-gesture-required"] });
});
after(async () => { await browser.close(); server.close(); });

/** ページの中に置く、GPT-Live の代役 */
function peerScript() {
  window.__peer = {
    received:[], sessions:0,
    async answer(sdp) {
      const pc = this.pc = new RTCPeerConnection(), context = new AudioContext(), tone = context.createOscillator(), out = context.createMediaStreamDestination();
      tone.connect(out); tone.start(); this.sessions++;
      pc.addTrack(out.stream.getAudioTracks()[0], out.stream);
      pc.ontrack = e => { if (e.track.kind === "video") { const v = this.video = document.createElement("video"); v.muted = true; v.srcObject = new MediaStream([e.track]); v.play(); } };
      pc.ondatachannel = e => { const c = this.channel = e.channel; c.onmessage = m => { const ev = JSON.parse(m.data); this.received.push(ev); if (ev.type === "session.close" && !this.silent) this.send({ type:"session.closed", reason:"close_requested", usage:{ seconds:42 } }); }; const hello = () => this.send({ type:"session.started", session:{ id:"live_1" } }); c.readyState === "open" ? hello() : c.onopen = hello; };
      await pc.setRemoteDescription({ type:"offer", sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      await new Promise(r => pc.iceGatheringState === "complete" ? r() : pc.onicegatheringstatechange = () => pc.iceGatheringState === "complete" && r());
      return pc.localDescription.sdp;
    },
    send(ev) { this.channel.send(JSON.stringify(ev)); },
    of(type) { return this.received.filter(e => e.type === type); },
  };
}

/**
 * カメラの代わりに渡す映像。模様のある部屋で、模様のある人影がゆっくり揺れる。__camera.scene を変えると、場面が切り替わる。
 * Chrome の擬似カメラは絵柄が 0.6 秒ごとに切り替わるので、追跡の確認には使えない
 */
function cameraScript() {
  if (!navigator.mediaDevices) return;
  const W = 540, H = 960, c = document.createElement("canvas"), g = c.getContext("2d");
  const paint = (w, h, seed, colors, n) => { const p = document.createElement("canvas"), k = p.getContext("2d"); let s = seed; const rnd = () => (s = s * 16807 % 2147483647) / 2147483647; p.width = w; p.height = h; k.fillStyle = colors[0]; k.fillRect(0, 0, w, h); for (let i = 0; i < n; i++) { k.fillStyle = colors[1 + i % (colors.length - 1)]; k.beginPath(); k.ellipse(rnd() * w, rnd() * h, 8 + rnd() * w * 0.14, 8 + rnd() * h * 0.07, rnd() * 3, 0, 7); k.fill(); } return p; };
  const rooms = [paint(W, H, 11, ["#c9bfa6", "#a89a7c", "#ddd6c4", "#8d8468"], 70), paint(W, H, 23, ["#1d2b33", "#33505a", "#0f1a20", "#5b6f62"], 70)], body = paint(170, 760, 5, ["#30415f", "#c7583a", "#e8dcc6", "#1b2333", "#6f8fb5"], 60);
  c.width = W; c.height = H;
  window.__camera = { scene:0 };
  const draw = now => { const { scene } = window.__camera; g.drawImage(rooms[scene], 0, 0); if (!scene) g.drawImage(body, 163 + 14 * Math.sin(now / 900), 144 + 6 * Math.sin(now / 700)); requestAnimationFrame(draw); };
  requestAnimationFrame(draw);
  const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async o => { if (o.video) window.__camera.asked = o.video; const s = o.audio ? await real({ audio:true }) : new MediaStream(); if (o.video) s.addTrack(c.captureStream(30).getVideoTracks()[0]); return s; };
}

const LIMITS = { day:"2026-12-25", resetsAt:Date.now() + 9e6, maxSeconds:3600, usedSeconds:120, remainingSeconds:3480, maxSessions:30, usedSessions:2, actions:{ scan:{ used:3, max:1000 }, capture:{ used:2, max:1000 } }, blocked:null };
const subject = (extra = {}) => ({ kind:"person", track:"", box:[300, 150, 620, 960], character_id:"none", size:"human", build:5, muscle:5, weapon:"none", weapon_ja:"", weapon_en:"", stance:"relaxed", age:"30s", gender:"female", name_ja:"", name_en:"", traits_ja:["帽子"], traits_en:["Hat"], declared_source:"none", declared_ja:"", declared_en:"", ...extra });

/** @returns 画面と、模擬サーバーの記録 */
async function open({ path = "/", viewport = { width:390, height:844 }, dark = false, settings = {}, api = {}, deny = false, noServer = false } = {}) {
  const context = await browser.newContext({ viewport, colorScheme:dark ? "dark" : "light", reducedMotion:"no-preference", permissions:deny ? [] : ["camera", "microphone"] });
  await context.addInitScript(peerScript);
  await context.addInitScript(cameraScript);
  await context.addInitScript(s => { if (!localStorage.getItem("tsuyosa-settings")) localStorage.setItem("tsuyosa-settings", JSON.stringify(s)); }, settings);
  const page = await context.newPage(), log = { session:[], scan:[], usage:[], captures:[], deleted:[], errors:[] };
  page.on("console", m => { if (m.type() === "error" && !/404|Failed to load resource/.test(m.text())) log.errors.push(m.text()); });
  page.on("pageerror", e => log.errors.push(e.message));
  const state = { subjects:[subject()], saved:[], ...api };
  await page.route("**/api/**", async route => {
    const request = route.request(), url = new URL(request.url()), send = (status, body) => route.fulfill({ status, contentType:"application/json", body:JSON.stringify(body) });
    if (noServer) return route.fulfill({ status:404 });
    if (state.override) { const r = await state.override(url.pathname, request); if (r) return r === "abort" ? route.abort() : send(...r); }
    const json = () => { try { return JSON.parse(request.postData() ?? "null"); } catch { return null; } };
    switch (url.pathname) {
      case "/api/config": return send(200, { owner:"0123456789abcdef", voices:["shida", "harema", "marin"], captures:true, retentionDays:0, model:null, limits:LIMITS });
      case "/api/limits": return send(200, LIMITS);
      case "/api/check": return send(200, { ok:true, live:true, scan:true, scanModel:"gpt-6-luna", d1:true, r2:true, trackingModel:false });
      case "/api/session": { const body = json(); log.session.push(body); const sdp = await page.evaluate(s => window.__peer.answer(s), body.sdp); return send(201, { rid:body.requestId, transport:{ type:"webrtc", sdp }, limits:LIMITS }); }
      case "/api/usage": { const body = json(); log.usage.push(body); return send(200, { ok:true, ended:!!body.ended, limits:LIMITS }); }
      case "/api/scan": { const body = json(); log.scan.push(body); return send(200, { subjects:typeof state.subjects === "function" ? state.subjects(log.scan.length) : state.subjects, ...(state.speech ? { speech:state.speech } : {}), ms:900 }); }
      case "/api/captures": if (request.method() === "POST") { const raw = request.postDataBuffer().toString("latin1"), meta = JSON.parse(Buffer.from(/name="meta"\r\n\r\n(.*?)\r\n--/s.exec(raw)[1], "latin1").toString("utf8")); log.captures.push({ meta, bytes:raw.length }); state.saved.unshift(meta); return send(201, { id:meta.id, stored:true }); }
        return send(200, { captures:state.saved.map(m => ({ ...m, power:Math.max(...m.readings.map(r => r.power ?? -1)) })), next:null, total:{ n:state.saved.length, bytes:1 } });
      case "/api/captures/delete": { const { ids } = json(); log.deleted.push(...ids); state.saved = state.saved.filter(m => !ids.includes(m.id)); return send(200, { deleted:ids }); }
    }
    if (/\/api\/captures\/.+\/(image|thumb)$/.test(url.pathname)) return route.fulfill({ contentType:"image/png", body:readFileSync(root + "icons/icon-192.png") });
    return route.fulfill({ status:404 });
  });
  await page.goto(origin + path);
  await page.waitForSelector("body[data-state=idle]");
  const text = id => page.locator("#" + id).textContent();
  return { page, context, log, state, text, close:() => context.close(),
    peer:(fn, ...a) => page.evaluate(([f, args]) => new Function("peer", "...args", f)(window.__peer, ...args), [fn, a]),
    begin:async () => { await page.click("#startButton"); await page.waitForSelector("body[data-state=live]", { timeout:20_000 }); await page.waitForFunction(() => document.getElementById("video").videoWidth > 0); },
    delegate:id => page.evaluate(i => window.__peer.send({ type:"session.delegation.created", delegation:{ id:i, type:"delegation", target:"client" } }), id),
    hear:t => page.evaluate(s => window.__peer.send({ type:"session.input_transcript.delta", delta:s, start_ms:0, end_ms:10 }), t) };
}
const until = async (fn, ms = 15_000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error("時間内に条件を満たしませんでした: " + fn); await new Promise(r => setTimeout(r, 60)); } };
const audit = async (page, name) => { await page.evaluate(axe.source); const { violations } = await page.evaluate(() => window.axe.run(document, { runOnly:["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"] })); assert.deepEqual(violations.map(v => `${name}: ${v.id} ${v.nodes.map(n => n.target).join(" ")}`), []); };

describe("GPT-Live との流れ", () => {
  test("気づいた合図から、判定・表示・声・撮影・保存まで進む", async () => {
    const t = await open();
    try {
      await t.begin();
      const body = t.log.session[0];
      assert.match(body.sdp, /m=audio[\s\S]*m=video/);
      assert.deepEqual(body.options, { mode:"power", voice:"shida", eagerness:"medium", speech:true, estimatePerson:true, autoReconnect:true, reconnect:false });
      await until(() => t.peer("return peer.video?.videoWidth > 0"));      // 映像が相手に届く
      await t.delegate("d1");
      await until(() => t.peer("return peer.of('session.commentary.append').length"));
      const [quiet] = await t.peer("return peer.of('session.thinking.append').filter(e => e.delegation_id === 'd1')");
      assert.equal(quiet.content, "");                                      // 自動の相づちを止める合図
      const [spoken] = await t.peer("return peer.of('session.commentary.append')");
      assert.equal(spoken.delegation_id, "d1");
      assert.match(spoken.content, /30歳代くらい・女性、帽子。戦闘力は 100/);
      assert.match(t.log.scan[0].image, /^data:image\/jpeg;base64,\/9j\//);
      assert.equal(t.log.scan[0].rid, body.requestId);
      await until(async () => /戦闘力 100/.test(await t.text("readout")));
      await until(() => t.log.captures.length);
      const { meta, bytes } = t.log.captures[0];
      assert.deepEqual([meta.reason, meta.source, meta.readings[0].displayJa, meta.readings[0].titleEn], ["new", "camera", "100", "Female, about 30s"]);
      assert.ok(bytes > 20_000);
      assert.match((await t.peer("return peer.of('session.thinking.append')")).at(-1).content, /計測済み.*戦闘力 100、武器なし/);

      // 同じ姿では黙っている。武器を構えたら測り直す
      await t.delegate("d2");
      await until(() => t.log.scan.length === 2);
      await until(() => t.peer("return peer.of('session.thinking.append').some(e => e.delegation_id === 'd2' && /変化はありません/.test(e.content))"));
      assert.match(t.log.scan[1].known[0].text, /女性/);
      t.state.subjects = [subject({ weapon:"melee", weapon_ja:"竹刀", weapon_en:"Bamboo sword", stance:"ready" })];
      await t.delegate("d3");
      await until(async () => /竹刀、構え.*戦闘力 216、前回 100/.test(await t.text("readout")));
      await until(() => t.log.captures.length === 2);
      assert.deepEqual([t.log.captures[1].meta.reason, t.log.captures[1].meta.readings[0].previousPower], ["changed", 100]);
      assert.equal(t.log.captures[1].meta.readings[0].subjectId, meta.readings[0].subjectId);

      // 表示の言語はすぐに切り替わる
      await t.page.click("#langSwitch label:nth-child(3)");
      assert.match(await t.text("readout"), /Female, about 30s, Bamboo sword, On guard.*Power 216, before 100/);

      await t.page.click("#mainButton");
      await t.page.waitForSelector("body[data-state=idle]");
      await until(() => t.log.usage.some(u => u.ended));
      const last = t.log.usage.find(u => u.ended);
      assert.deepEqual([last.confirmed, last.seconds, last.reason], [true, 42, "user"]);
      assert.equal(await t.page.evaluate(() => document.getElementById("video").srcObject), null);
      assert.deepEqual(t.log.errors, []);
    } finally { await t.close(); }
  });
  test("声で頼むと、変わっていなくても測り直す", async () => {
    const t = await open();
    try {
      await t.begin();
      await t.delegate("a"); await until(() => t.log.captures.length === 1);
      await t.hear("もう一回測って"); await t.delegate("b");
      await until(() => t.log.captures.length === 2);
      assert.equal(t.log.captures[1].meta.reason, "voice");
      assert.match(t.log.scan[1].heard, /もう一回測って/);
      assert.equal(await t.peer("return peer.of('session.commentary.append').length"), 2);

      // 動作の記録には、時間と分類だけが入る
      await t.page.evaluate(() => { navigator.clipboard.writeText = async text => { window.__copied = text; }; });
      await t.page.click("#settingsButton"); await t.page.click("#journalButton");
      const copied = await until(() => t.page.evaluate(() => window.__copied)), lines = copied.split("\n").map(l => JSON.parse(l));
      const scans = lines.filter(l => l.event === "scan");
      assert.deepEqual(scans.map(s => [s.voice, s.server, s.subjects[0].power, s.subjects[0].placed]), [[false, 900, 100, true], [true, 900, 100, true]]);
      assert.ok(scans.every(s => s.total >= s.scan && s.wait >= 0) && lines.filter(l => l.event === "delegation").length === 2);
      assert.doesNotMatch(copied, /帽子|女性|female|測って|0123456789abcdef/);
      assert.ok(!copied.includes(t.log.session[0].requestId));
    } finally { await t.close(); }
  });
  test("声で頼んだのに合図が来なければ、アプリが計測を始める", async () => {
    const t = await open();
    try {
      await t.begin();
      await t.hear("ねえ、戦闘力を"); await t.hear("測って");
      await until(() => t.log.captures.length === 1);
      assert.equal(t.log.captures[0].meta.reason, "voice");
      assert.equal((await t.peer("return peer.of('session.commentary.append')"))[0].delegation_id, null);
      await t.page.waitForTimeout(3500);
      assert.equal(t.log.scan.length, 1);
    } finally { await t.close(); }
  });
  test("名乗りは、発言と合うときだけ表示する", async () => {
    const t = await open({ api:{ subjects:[subject({ declared_source:"voice", declared_ja:"日本人女性 30歳代", declared_en:"Japanese woman, 30s" })] } });
    try {
      await t.begin();
      await t.delegate("a"); await until(async () => /30歳代くらい・女性/.test(await t.text("readout")));
      await t.hear("日本人です、30代の女性"); await t.delegate("b");
      await until(async () => /日本人女性 30歳代/.test(await t.text("readout")));
    } finally { await t.close(); }
  });
  test("一覧のキャラクターは原作の値を出す", async () => {
    const t = await open({ api:{ subjects:[subject({ kind:"character", character_id:"frieza_1st_form", name_ja:"フリーザ" }), subject({ kind:"character", box:[650, 200, 950, 900], character_id:"bulma", name_ja:"ブルマ" })] } });
    try {
      await t.begin(); await t.delegate("a");
      await until(async () => /フリーザ、第一形態。戦闘力 53万/.test(await t.text("readout")) && /ブルマ。戦闘力 公式値なし/.test(await t.text("readout")));
      await until(() => t.log.captures.length);
      assert.deepEqual(t.log.captures[0].meta.readings.map(r => [r.displayEn, r.power]), [["530,000", 530000], ["No official value", null]]);
    } finally { await t.close(); }
  });
  test("判定を待つあいだに場面が変わっても、結果を札で出す", async () => {
    let page;
    const t = await open({ api:{ override:async path => { if (path === "/api/scan") { await page.evaluate(() => { window.__camera.scene = 1; }); await new Promise(r => setTimeout(r, 500)); } } } });
    page = t.page;
    try {
      await t.begin();
      await t.delegate("a");
      await until(async () => /女性、帽子。戦闘力 100/.test(await t.text("readout")));
      await until(() => t.log.captures.length === 1);
      assert.match((await t.peer("return peer.of('session.thinking.append')")).at(-1).content, /いま画面にいません/);
      await until(async () => (await t.text("readout")) === "", 9000);
      assert.deepEqual(t.log.errors, []);
    } finally { await t.close(); }
  });
  test("音声を切ると、結果は黙って伝え、声も鳴らさない", async () => {
    const t = await open({ settings:{ speech:false, estimatePerson:false } });
    try {
      await t.begin();
      assert.equal(t.log.session[0].options.speech, false);
      await t.delegate("a");
      await until(() => t.peer("return peer.of('session.thinking.append').some(e => e.delegation_id === 'a' && /戦闘力は 100/.test(e.content))"));
      assert.equal(await t.peer("return peer.of('session.commentary.append').length"), 0);
      assert.equal(t.log.scan[0].estimatePerson, false);
      assert.match(await until(async () => { const s = await t.text("readout"); return s && s; }), /^人、帽子/);
    } finally { await t.close(); }
  });
  test("切れたら自動でつなぎ直し、映像と計測を続ける", async () => {
    const t = await open();
    try {
      await t.begin();
      await t.delegate("a"); await until(() => t.log.captures.length === 1);
      await t.peer("peer.channel.close(); peer.pc.close();");
      await until(() => t.log.session.length === 2, 25_000);
      await t.page.waitForSelector("body[data-state=live]", { timeout:20_000 });
      assert.equal(t.log.session[1].previous.rid, t.log.session[0].requestId);
      assert.equal(t.log.session[1].options.reconnect, true);
      await until(() => t.peer("return peer.video?.videoWidth > 0"));
      t.state.subjects = [subject({ weapon:"ranged", weapon_ja:"弓", weapon_en:"Bow" })];
      await t.delegate("b");
      await until(async () => /弓.*戦闘力 250、前回 100/.test(await t.text("readout")));
      // OpenAI の側から「通信が切れた」と届いたときも、つなぎ直す
      await t.peer("peer.send({ type:'session.closed', reason:'connection_lost', usage:{ seconds:9 } });");
      await until(() => t.log.session.length === 3, 25_000);
      await t.page.waitForSelector("body[data-state=live]", { timeout:20_000 });
      assert.deepEqual(t.log.errors, []);
    } finally { await t.close(); }
  });
  test("終了の返事が来なくても、カメラとマイクを必ず止める", async () => {
    const t = await open();
    try {
      await t.begin();
      await t.page.evaluate(() => { window.__tracks = [...document.getElementById("video").srcObject.getTracks()]; window.__peer.silent = true; });
      await t.page.click("#mainButton");
      await t.page.waitForSelector("body[data-state=idle]", { timeout:12_000 });
      assert.deepEqual(await t.page.evaluate(() => window.__tracks.map(x => x.readyState)), ["ended"]);
      await until(() => t.log.usage.some(u => u.ended && u.confirmed === false && u.reason === "close_unconfirmed"));
    } finally { await t.close(); }
  });
});

const drinker = (extra = {}) => ({ kind:"person", track:"", box:[300, 150, 620, 960], age_group:"adult", resting:false, talking:false, cues:["drink"], drink_ja:"ジョッキ", drink_en:"Beer mug", name_ja:"", name_en:"", traits_ja:["白いシャツ"], traits_en:["White shirt"], ...extra });
describe("酔っ払い度", () => {
  test("映像の手がかりに、本人の話を足して測り、根拠を出して残す", async () => {
    const t = await open({ settings:{ mode:"tipsy" }, api:{ subjects:[drinker()], speech:[] } });
    try {
      assert.match(await t.text("startNote"), /写る人に断り、未成年の参加者がいないか確かめてから.*運転や体調の判断には使えません/);
      await t.begin();
      assert.equal(t.log.session[0].options.mode, "tipsy");
      await t.delegate("a");
      await until(async () => /白いシャツの人、ほろ酔い、ジョッキ。酔っ払い度 20。映像だけ（話は聞こえず）/.test(await t.text("readout")));
      assert.equal(t.log.scan[0].mode, "tipsy");
      assert.match((await t.peer("return peer.of('session.commentary.append')")).at(-1).content, /酔っ払い度は 20、ほろ酔い/);
      // 話しているのが見えた人の、直前の話だけを足す
      Object.assign(t.state, { subjects:[drinker({ talking:true })], speech:[{ cue:"deny", quote:"酔ってないって" }] });
      await t.hear("いや、酔ってないって"); await t.delegate("b");
      await until(async () => /酔っ払い度 48、前回 20。映像 20＋話 28/.test(await t.text("readout")));
      assert.equal(t.log.scan[1].heard, "いや、酔ってないって");
      await until(() => t.log.captures.length === 2);
      const [saved] = t.log.captures[1].meta.readings;
      assert.deepEqual([saved.mode, saved.tipsy, saved.previousTipsy, saved.power], ["tipsy", 48, 20, null]);
      assert.doesNotMatch(JSON.stringify(t.log.captures), /いや、/);
      await t.page.click("#langSwitch label:nth-child(3)");
      assert.match(await t.text("readout"), /White shirt, Merry.*Tipsiness 48, before 20\. Video 20 \+ talk 28/);
      // 動作の記録に、手がかりや発言は入らない
      await t.page.evaluate(() => { navigator.clipboard.writeText = async text => { window.__copied = text; }; });
      await t.page.click("#settingsButton"); await t.page.click("#journalButton");
      const copied = await until(() => t.page.evaluate(() => window.__copied));
      assert.match(copied, /"tipsy":48/);
      assert.doesNotMatch(copied, /酔ってない|deny|ジョッキ|シャツ/);
      assert.deepEqual(t.log.errors, []);
    } finally { await t.close(); }
  });
  test("会話の途中で切り替えると、前の表示を消し、GPT-Live にも伝え、つなぎ直しても続く", async () => {
    const t = await open();
    try {
      await t.begin(); await t.delegate("a");
      await until(async () => /戦闘力 100/.test(await t.text("readout")));
      Object.assign(t.state, { subjects:[drinker()], speech:[] });
      await t.page.click("#modeSwitch label:nth-of-type(2)");
      assert.equal(await t.text("readout"), "");
      await until(() => t.peer("return peer.of('session.instructions.append').some(e => /「酔っ払い度」に変えました/.test(e.content))"));
      await t.delegate("b");
      await until(async () => /酔っ払い度 20/.test(await t.text("readout")));
      await t.peer("peer.channel.close(); peer.pc.close();");
      await until(() => t.log.session.length === 2, 25_000);
      assert.equal(t.log.session[1].options.mode, "tipsy");
      await t.page.waitForSelector("body[data-state=live]", { timeout:20_000 });
      t.state.subjects = [subject()]; delete t.state.speech;
      await t.page.click("#modeSwitch label:nth-of-type(1)");
      await t.delegate("c");
      await until(async () => /女性、帽子。戦闘力 100/.test(await t.text("readout")));
      assert.deepEqual(t.log.scan.map(s => s.mode), ["power", "tipsy", "power"]);
      assert.deepEqual(t.log.errors, []);
    } finally { await t.close(); }
  });
  test("具合の悪い人がいれば 119 番の案内を出して測り続け、運転の話には注意を出す", async () => {
    const t = await open({ settings:{ mode:"tipsy" }, api:{ subjects:[drinker()], speech:[] } });
    try {
      await t.begin();
      await t.hear("じゃあ車で帰るわ");
      await until(async () => /運転しないでください/.test(await t.text("noticeText")));
      await t.delegate("a");
      await until(async () => /酔っ払い度 20/.test(await t.text("readout")));
      t.state.subjects = [drinker(), drinker({ box:[650, 500, 990, 900], resting:true, cues:[] })];
      await t.delegate("b");
      await until(async () => /119 番/.test(await t.text("noticeText")));
      await until(() => t.peer("return peer.of('session.commentary.append').some(e => /一人にせず.*119 番/.test(e.content))"));
      assert.match(await t.text("readout"), /酔っ払い度 20/);
      // 休まずに、次の頼みも測る
      t.state.subjects = [drinker({ cues:["drink", "cheers"] })];
      await t.delegate("c");
      await until(async () => /酔っ払い度 36/.test(await t.text("readout")));
      assert.deepEqual(t.log.errors, []);
    } finally { await t.close(); }
  });
  test("カメラもサーバーもなしで、打ち上げの席を試せる", async () => {
    const t = await open({ noServer:true, settings:{ mode:"tipsy" } });
    try {
      await until(async () => (await t.text("demoButton")) === "体験をはじめる");
      await t.page.click("#demoButton");
      await until(async () => /剣道着の人、まだまだ。酔っ払い度 0/.test(await t.text("readout")), 20_000);
      await until(async () => /酔っ払い度 36/.test(await t.text("readout")), 25_000);
      await until(async () => /「もう一杯」宣言.*映像 36＋話 13/.test(await t.text("readout")), 20_000);
      await t.page.click("#albumButton");
      await until(async () => await t.page.locator(".shot").count() >= 3);
      await t.page.click("#albumSort label:nth-of-type(3)");
      await until(async () => /酔っ払い度49/.test(await t.page.locator(".shot b").first().textContent()));
      await t.page.locator(".shot").first().click();
      await until(async () => /酔っ払い度/.test(await t.text("viewerReadings")));
      assert.deepEqual(t.log.errors, []);
    } finally { await t.close(); }
  });
});

describe("画面の形とカメラ", () => {
  test("タブレットや PC では、画面に見えない端の相手を測らないように映す", async () => {
    // 試験用のカメラは、頼まれた形にかかわらず縦長（540×960）を返す
    // ratio は、その画面での映像の窓の縦横比。768×1024 では、測るものの切り替えの行がある分だけ窓が低い（752×784）
    for (const [width, height, fit, ratio] of [[390, 844, "cover", null], [768, 1024, "contain", 0.96], [1440, 900, "contain", 1.33]]) {
      const t = await open({ viewport:{ width, height } });
      try {
        await t.begin();
        await until(async () => await t.page.getAttribute("#window", "data-fit") === fit);
        const { asked } = await t.page.evaluate(() => window.__camera);
        if (ratio) assert.ok(Math.abs(asked.aspectRatio.ideal - ratio) < 0.03, JSON.stringify(asked));
        else assert.deepEqual([asked.width.ideal, asked.height.ideal, asked.aspectRatio], [720, 1280, undefined]);
        // 端にいる相手も、輪の全体が窓の中に入る
        t.state.subjects = [subject({ box:[5, 5, 300, 300] })];
        await t.delegate("a");
        await until(() => t.log.captures.length);
        assert.deepEqual(t.log.errors, []);
      } finally { await t.close(); }
    }
  });
  test("PC では、つながっているカメラを名前で選べる", async () => {
    const t = await open({ viewport:{ width:1280, height:800 } });
    try {
      assert.equal(await t.text("sourceLabel"), "カメラ");
      await t.page.evaluate(() => { navigator.mediaDevices.enumerateDevices = async () => [["a", "机の上のカメラ"], ["b", "三脚のカメラ"]].map(([deviceId, label]) => ({ deviceId, label, kind:"videoinput" })); });
      await t.begin();
      await until(async () => { await t.page.click("#sourceButton"); const n = await t.page.locator("#sourceMenu button").count(); if (n < 4) await t.page.click("#sourceButton"); return n === 4; });
      assert.deepEqual(await t.page.locator("#sourceMenu button").allTextContents(), ["カメラ（自動で選ぶ）", "机の上のカメラ", "三脚のカメラ", "画面やウィンドウを映す"]);
      await t.page.click("#sourceMenu button:nth-child(3)");
      await until(async () => await t.text("sourceLabel") === "三脚のカメラ");
      assert.deepEqual(await t.page.evaluate(() => window.__camera.asked.deviceId), { exact:"b" });
    } finally { await t.close(); }
  });
});

describe("困ったときの案内", () => {
  test("別の画面で計測中なら、引き継いで始められる", async () => {
    let first = true;
    const t = await open({ api:{ override:(path, r) => path === "/api/session" && first && (first = false, [409, { busy:true, mine:true, error:"別の画面で計測が続いています。", limits:LIMITS }]) } });
    try {
      await t.page.click("#startButton");
      await t.page.click("#noticeAction");
      await t.page.waitForSelector("body[data-state=live]", { timeout:20_000 });
      assert.equal(t.log.session[0].takeover, true);
    } finally { await t.close(); }
  });
  test("カメラを許可しない、上限に達した、判定に失敗した", async () => {
    const denied = await open();
    try {
      await denied.page.evaluate(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("x", "NotAllowedError")); });
      await denied.page.click("#startButton");
      await until(async () => /許可されていません/.test(await denied.text("noticeText")));
      assert.equal(await denied.page.getAttribute("body", "data-state"), "idle");
    } finally { await denied.close(); }
    const over = await open({ api:{ override:path => path === "/api/session" && [429, { error:"今日の利用時間の上限（60 分）に達しました。", limits:LIMITS }] } });
    try { await over.page.click("#startButton"); await until(async () => /上限（60 分）/.test(await over.text("noticeText"))); await over.page.waitForSelector("body[data-state=idle]"); } finally { await over.close(); }
    const broken = await open({ api:{ override:path => path === "/api/scan" && [502, { error:"画像を判定できませんでした。" }] } });
    try {
      await broken.begin(); await broken.delegate("a");
      await until(async () => /判定できませんでした/.test(await broken.text("noticeText")));
      await until(() => broken.peer("return peer.of('session.thinking.append').some(e => /失敗しました/.test(e.content))"));
      assert.equal(await broken.page.getAttribute("body", "data-state"), "live");
    } finally { await broken.close(); }
  });
  test("高精度の追跡を用意できなくても、標準の追跡で計測を続ける", async () => {
    const t = await open({ api:{ override:path => path === "/api/config" && [200, { owner:"0123456789abcdef", voices:["shida"], captures:true, retentionDays:0, model:{ url:"/api/model/mask-tracker?v=1", bytes:4000 }, limits:LIMITS }] } });
    try {
      await t.page.route("**/api/model/**", r => r.fulfill({ contentType:"application/octet-stream", body:Buffer.alloc(4000) }));
      await t.begin();
      await until(async () => /標準の方法で追いかけます/.test(await t.page.locator("#trackingNote").textContent()), 30_000);
      await t.delegate("a");
      await until(async () => /戦闘力 100/.test(await t.text("readout")));
      assert.deepEqual(t.log.errors, []);
    } finally { await t.close(); }
  });
  test("保存に失敗した写真は端末に控え、通信が戻ったら送る", async () => {
    let offline = true;
    const t = await open({ api:{ override:(path, r) => path === "/api/captures" && r.method() === "POST" && offline && "abort" } });
    try {
      await t.begin(); await t.delegate("a");
      await until(() => t.page.evaluate(() => document.querySelector("#albumSlot img")));
      await t.page.click("#albumButton");
      await until(async () => (await t.page.locator(".badge").allTextContents()).includes("送信待ち"));
      offline = false;
      await t.page.evaluate(() => dispatchEvent(new Event("online")));
      await until(() => t.log.captures.length === 1);
      await until(async () => !(await t.page.locator(".badge").count()));
    } finally { await t.close(); }
  });
});

describe("体験と画面", () => {
  test("カメラもサーバーもなしで、計測からアルバムまで試せる", async () => {
    const t = await open({ noServer:true });
    try {
      await until(async () => (await t.text("demoButton")) === "体験をはじめる");
      await t.page.click("#demoButton");
      await until(async () => /30歳代くらい・男性、剣道着、眼鏡。戦闘力 187/.test(await t.text("readout")), 20_000);
      await until(async () => /竹刀、構え.*戦闘力 403、前回/.test(await t.text("readout")), 20_000);
      await t.page.click("#photoButton");
      await until(async () => /三毛猫。戦闘力 20/.test(await t.text("readout")), 20_000);
      await t.page.click("#albumButton");
      await until(async () => await t.page.locator(".shot").count() >= 4);
      const total = await t.page.locator(".shot").count();
      await t.page.click("#albumKind label:nth-of-type(3)");
      await until(async () => { const n = await t.page.locator(".shot").count(); return n >= 1 && n < total; });
      await t.page.click("#albumKind label:nth-of-type(1)");
      await t.page.click("#albumSort label:nth-of-type(2)");
      await until(async () => /403/.test(await t.page.locator(".shot b").first().textContent()));
      await t.page.locator(".shot").first().click();
      await until(async () => await t.page.locator("#viewerSteps li").count() >= 2);
      const [file] = await Promise.all([t.page.waitForEvent("download"), t.page.click("#viewerSave")]);
      assert.match(file.suggestedFilename(), /^tsuyosa-\d{8}-\d{6}\.jpg$/);
      const jpg = readFileSync(await file.path());
      assert.deepEqual([...jpg.subarray(0, 3)], [0xff, 0xd8, 0xff]);
      await t.page.click("#viewerClose");
      await t.page.click("#albumPick"); await t.page.click("#albumAll");
      const [zip] = await Promise.all([t.page.waitForEvent("download"), t.page.click("#albumZip")]);
      const z = readFileSync(await zip.path());
      assert.equal(z.readUInt32LE(0), 0x04034b50);
      assert.ok(z.includes("readings.csv") && z.readUInt32LE(z.length - 22) === 0x06054b50);
      await until(async () => !(await t.page.locator("#albumDelete").isDisabled()));
      await t.page.click("#albumDelete"); await t.page.click("#askYes");
      await until(async () => (await t.page.locator(".empty").count()) === 1);
      assert.deepEqual(t.log.errors, []);
    } finally { await t.close(); }
  });
  test("メーターを描き込んだ動画を、音つきで録画できる", async () => {
    const t = await open();
    try {
      await t.begin(); await t.delegate("a"); await until(() => t.log.captures.length);
      await t.page.click("#recButton"); await t.page.waitForTimeout(2600); await t.page.click("#recButton");
      await t.page.waitForSelector("#clip[open]");
      const size = await t.page.evaluate(async () => { const v = document.getElementById("clipVideo"); if (v.readyState < 1) await new Promise(r => v.onloadedmetadata = r); return [v.videoWidth, v.videoHeight]; });
      const [file] = await Promise.all([t.page.waitForEvent("download"), t.page.click("#clipSave")]), bytes = readFileSync(await file.path());
      const sound = await t.page.evaluate(async b64 => { const raw = Uint8Array.from(atob(b64), c => c.charCodeAt(0)), b = await new AudioContext().decodeAudioData(raw.buffer), d = b.getChannelData(0); return { seconds:b.duration, peak:d.reduce((m, v) => Math.max(m, Math.abs(v)), 0) }; }, bytes.toString("base64"));
      assert.ok(size[0] >= 160 && size[1] >= 160 && sound.seconds > 1.5 && sound.peak > 0.01, JSON.stringify({ size, sound }));
      assert.equal(await t.text("recLabel"), "録画");
    } finally { await t.close(); }
  });
  test("設定は次に開いたときも残り、押して話すときだけマイクが開く", async () => {
    const t = await open();
    try {
      await t.page.click("#settingsButton");
      await t.page.selectOption("[data-setting=micMode]", "hold"); await t.page.selectOption("[data-setting=voice]", "harema"); await t.page.locator("[data-setting=nudge]").check();
      await t.page.click("#checkButton");
      await until(async () => /GPT-Live-1.2 使えます/.test(await t.text("checkResult")));
      await t.page.keyboard.press("Escape");
      await t.page.reload(); await t.page.waitForSelector("body[data-state=idle]");
      await until(async () => await t.page.locator("#voiceSelect option").count() === 3);
      assert.deepEqual(await t.page.evaluate(() => ["micMode", "voice"].map(k => document.querySelector(`[data-setting=${k}]`).value)), ["hold", "harema"]);
      await t.begin();
      const enabled = () => t.peer("return peer.pc.getReceivers().find(r => r.track.kind === 'audio').track.muted === false");
      assert.equal(t.log.session[0].options.voice, "harema");
      await t.page.locator("#talk").dispatchEvent("pointerdown", { pointerId:1 }).catch(() => {});
      await t.page.focus("#talk"); await t.page.keyboard.down("Space");
      assert.equal(await t.page.getAttribute("#talk", "aria-pressed"), "true");
      await t.page.keyboard.up("Space");
      assert.equal(await t.page.getAttribute("#talk", "aria-pressed"), "false");
      assert.equal(await enabled(), true);
    } finally { await t.close(); }
  });
  test("画面の大きさが変わっても、操作が画面の外に出ない", async () => {
    for (const [width, height] of [[320, 568], [390, 844], [844, 390], [768, 1024], [1280, 720], [1920, 1080]]) {
      const t = await open({ viewport:{ width, height }, noServer:width === 320 });
      try {
        const out = await t.page.evaluate(() => [...document.querySelectorAll(".key, .switch, .rocker, #startButton, #demoButton, #status, .dial svg")].filter(e => e.offsetParent !== null || e instanceof SVGElement).map(e => [e.id || e.getAttribute("class"), e.getBoundingClientRect()]).filter(([, r]) => r.width && (r.left < -0.5 || r.top < -0.5 || r.right > innerWidth + 0.5 || r.bottom > innerHeight + 0.5)).map(([n]) => n));
        assert.deepEqual(out, [], `${width}×${height}`);
        const small = await t.page.evaluate(() => [...document.querySelectorAll("button, .rocker label")].filter(e => e.offsetParent && !e.closest("[hidden]")).map(e => [e.id || e.textContent, e.getBoundingClientRect()]).filter(([, r]) => r.height < 24 || r.width < 24).map(([n]) => n));
        assert.deepEqual(small, []);
      } finally { await t.close(); }
    }
  });
  test("読み上げや配色の決まり（WCAG 2.2 AA）を守る", async () => {
    for (const dark of [false, true]) {
      const t = await open({ dark });
      try {
        await t.page.waitForTimeout(300);
        await audit(t.page, "開始前");
        await t.page.click("#settingsButton"); await t.page.waitForTimeout(400); await audit(t.page, "設定"); await t.page.keyboard.press("Escape");
        await t.begin(); await t.delegate("a"); await until(() => t.log.captures.length); await audit(t.page, "計測中");
        await t.page.click("#albumButton"); await until(async () => await t.page.locator(".shot").count()); await audit(t.page, "アルバム");
        await t.page.locator(".shot").first().click(); await t.page.waitForTimeout(300); await audit(t.page, "写真");
      } finally { await t.close(); }
    }
  });
  test("端末を調べる画面が最後まで進む", async () => {
    const t = await open({ viewport:{ width:900, height:900 } });
    try {
      await t.page.goto(origin + "/lab.html"); await t.page.click("#run");
      await until(async () => await t.page.locator("#report").isVisible(), 40_000);
      const r = JSON.parse(await t.page.inputValue("#json"));
      assert.ok(r.standardTracking.overlap > 0.5, JSON.stringify(r.standardTracking));
      assert.equal(r.server.check.live, true);
      assert.doesNotMatch(JSON.stringify(r), /0123456789abcdef/);
      await audit(t.page, "端末を調べる");
      assert.deepEqual(t.log.errors, []);
    } finally { await t.close(); }
  });
});
