// 画面の組み立て。映像の取得、GPT-Live との接続、計測、追跡、メーターの描画、撮影をつなぐ。
import { Album } from "./album.js";
import { api, errorText } from "./api.js";
import { Captions } from "./captions.js";
import { DemoLink } from "./demo.js";
import { Dial } from "./dial.js";
import { Hud, METER_DONE, fontSamples } from "./hud.js";
import { Journal } from "./journal.js";
import { Live } from "./live.js";
import { MEASURES, SWITCHED } from "./measures.js";
import { HIDDEN_MAX, WakeLock, canShareScreen, hiddenPart, listDevices, openBoth, openCamera, openMic, openScreen } from "./media.js";
import { analysisImage, composePhoto, cropSubject, grabStill } from "./photo.js";
import { Recorder, canRecord } from "./recorder.js";
import { Scanner } from "./scanner.js";
import { Settings, VOICE_NAMES } from "./settings.js";
import { Sounds } from "./sfx.js";
import { CaptureStore, captureForm } from "./store.js";
import { Frame, trackSize } from "./tracker/frame.js";
import { MaskEngine, maskSupport, modelKept } from "./tracker/mask.js";
import { Tracks } from "./tracks.js";
import { download } from "./zip.js";
import { basisOf, gaugeOf, modeOf, titleOf, traitsOf, valueOf, valueText } from "../shared/reading.js";
import { ALERTS, DISCLAIMER, alertOf, usableSpeech } from "../shared/tipsy.js";

const $ = id => document.getElementById(id);
const journal = new Journal();
const settings = new Settings(), sounds = new Sounds(), captions = new Captions($("captions")), wake = new WakeLock(), dial = new Dial($("dial"));
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const video = $("video"), stage = $("stage"), canvas = $("hud"), pen = canvas.getContext("2d"), hud = new Hud(pen), speaker = new Audio();
speaker.autoplay = true;
// 測るもの（戦闘力 / 酔っ払い度）。計測盤はモードごとに分け、前のモードの値と混ざらないようにする
const boards = Object.fromEntries(Object.entries(MEASURES).map(([k, m]) => [k, m.board()]));
let mode = settings.get("mode"), board = boards[mode], bannerUntil = 0, warnedAt = -Infinity;
const meters = new Map();       // 追いかけているメーター（被写体の ID ごと）
let slips = [];                 // 計測が終わったときには画面にいなかった相手の札
let config = null, link = null, source = null, mic = null, remoteVoice = null, recorder = null, limits = null;
// Worker のない場所（画面だけを置いた見本など）では、体験だけができる
let alone = false;
let state = "idle", startedAt = 0, scanning = false, session = 0, askTimer = 0;

// ---- 表示 ------------------------------------------------------------
function notice(text, { action = "", run = null, hold = false } = {}) {
  clearTimeout(notice.timer);
  $("noticeText").textContent = text;
  $("noticeAction").hidden = !action; $("noticeAction").textContent = action;
  $("noticeAction").onclick = () => { $("notice").hidden = true; run?.(); };
  $("notice").hidden = !text;
  if (text && !hold && !action) notice.timer = setTimeout(() => { $("notice").hidden = true; }, 9000);
}
$("noticeClose").onclick = () => notice("");

function ask(text, yes) {
  return new Promise(resolve => {
    const dialog = $("ask"), done = answer => { dialog.onclose = null; dialog.close(); resolve(answer); };
    $("askText").textContent = text; $("askYes").textContent = yes;
    $("askYes").onclick = () => done(true); $("askNo").onclick = () => done(false);
    dialog.onclose = () => resolve(false);
    dialog.showModal(); $("askNo").focus();
  });
}

function setState(next, message = "") {
  if (next !== state) journal.add("state", { state:next });
  state = next;
  document.body.dataset.state = next;
  document.body.toggleAttribute("data-scan", scanning && next === "live");
  $("statusText").textContent = message || { idle:"待機中", connecting:"つないでいます", live:scanning ? "計測中" : source ? "見張り中" : "映像なし", reconnecting:"つなぎ直しています", closing:"終えています" }[next];
  const running = next !== "idle", main = $("mainButton");
  main.setAttribute("aria-label", running ? "計測を終える" : "計測をはじめる");
  $("photoButton").disabled = !source;
  $("recButton").disabled = !source || !canRecord();
  $("clock").hidden = next === "idle";
  $("talk").hidden = !(running && settings.get("micMode") === "hold" && link instanceof Live);
  $("window").toggleAttribute("data-talk", !$("talk").hidden);
}
const minutes = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
function showLimits(l) {
  if (!l) return;
  limits = { ...l, at:performance.now() };
  const of = (used, max, unit) => max ? `${used} / ${max}${unit}` : `${used}${unit}`;
  $("limitTime").textContent = `${minutes(l.usedSeconds)}${l.maxSeconds ? " / " + minutes(l.maxSeconds) : ""}`;
  $("limitSessions").textContent = of(l.usedSessions, l.maxSessions, "回");
  $("limitScans").textContent = of(l.actions.scan.used, l.actions.scan.max, "回");
  $("limitCaptures").textContent = of(l.actions.capture.used, l.actions.capture.max, "枚");
  $("limitNote").textContent = `GPT-Live の料金の目安は約 $${(l.usedSeconds / 60 * 0.07).toFixed(2)} です（映像つき 1 分 $0.07 で計算）。上限は Worker の設定で変えられます。`;
}

// ---- 映像 ------------------------------------------------------------
// PC のカメラには背面と前面の区別がない。つながっているカメラの名前で選べるようにする
const desk = matchMedia("(hover: hover) and (pointer: fine)").matches;
const SOURCES = { environment:desk ? "カメラ" : "背面カメラ", user:"前面カメラ", screen:"画面の共有" };
const windowShape = () => $("window").clientWidth / Math.max(1, $("window").clientHeight);
function fitWindow() {
  const fit = source.kind === "screen" || hiddenPart(windowShape(), source.width / source.height) > HIDDEN_MAX ? "contain" : "cover";
  if ($("window").dataset.fit !== fit) $("window").dataset.fit = fit;
}
let cameras = [];
const sourceName = value => SOURCES[value] ?? cameras.find(c => "device:" + c.id === value)?.label ?? "カメラ";
function showSource() { $("sourceLabel").textContent = source?.kind === "demo" ? "体験中" : alone ? "体験だけ" : sourceName(settings.get("source")); $("sourceButton").disabled = alone; }

async function attach(track, value) {
  video.srcObject = new MediaStream([track]);
  await video.play().catch(() => {});
  const facing = track.getSettings?.().facingMode;
  source = { kind:value === "screen" ? "screen" : "camera", element:video, track, mirror:value === "user" || facing === "user", get width() { return video.videoWidth; }, get height() { return video.videoHeight; }, get ready() { return video.readyState >= 2 && video.videoWidth > 0 && track.readyState === "live" && !track.muted; } };
  video.hidden = false; stage.hidden = true;
  $("window").toggleAttribute("data-mirror", source.mirror);
  forget();
  const mine = source;
  track.addEventListener("ended", () => { if (source === mine) lostSource(); });
  watchVideo(mine);
  showSource();
  setState(state);
}
function lostSource() {
  const was = source?.kind;
  source = null;
  forget();
  void link?.replaceVideo(null);
  link?.instruct("映像の共有が止まりました。前に見た映像は過去のものとして扱い、計測を委任しないでください。このことは口に出さないでください。");
  setState(state);
  if (state !== "idle") notice(was === "screen" ? "画面の共有が終わりました。" : "カメラの映像が止まりました。", { action:"映像をもう一度つなぐ", run:() => void changeSource(settings.get("source") === "screen" ? "environment" : settings.get("source")) });
}
async function changeSource(value) {
  const before = settings.get("source");
  if (state === "idle") { settings.set("source", value); showSource(); return; }
  if (source?.kind === "demo") return;
  const old = source?.track, my = session;
  try {
    // 多くの端末は、カメラを 2 つ同時に開けない。画面を選ぶときは、選び終わるまで今の映像を残す
    if (value !== "screen") { source = null; old?.stop(); }
    const stream = await (value === "screen" ? openScreen() : openCamera(value, windowShape())), track = stream.getVideoTracks()[0];
    if (my !== session) { track.stop(); return; }
    if (value === "screen") { source = null; old?.stop(); }
    settings.set("source", value);
    await attach(track, value);
    await link?.replaceVideo(track);
    link?.instruct("映像が切り替わりました。新しい映像を見て、計測の見張りを続けてください。このことは口に出さないでください。");
    link?.think(board.summary());
  } catch (e) {
    if (my !== session) return;
    if (value === "screen" && source) { if (e?.name !== "NotAllowedError") notice(errorText(e)); return; }
    showSource();
    notice(errorText(e), { action:"元の映像に戻す", run:() => void changeSource(before === "screen" ? "environment" : before) });
  }
}

// ---- コマの処理と追跡 --------------------------------------------------
const tiny = document.createElement("canvas"), tinyPen = tiny.getContext("2d", { willReadFrequently:true });
let lastTick = 0;
function readFrame(time) {
  const [w, h] = trackSize(source.width, source.height);
  if (tiny.width !== w || tiny.height !== h) { tiny.width = w; tiny.height = h; }
  tinyPen.drawImage(source.element, 0, 0, w, h);
  return new Frame(tinyPen.getImageData(0, 0, w, h).data, w, h, time);
}
function forget() { scanner.cancel(); tracks.reset(); meters.clear(); slips = []; missing.clear(); board.clear(performance.now()); $("readout").replaceChildren(); }

const missing = new Set();
const tracks = new Tracks({
  onLeave:id => { const m = meters.get(id); if (m) m.hideAt ??= performance.now(); if (board.leave(id, performance.now())) { journal.add("leave", { tag:board.get(id).tag }); missing.add(id); report(); } },
  // 画面が光っただけだった。測り直さずに、同じメーターを戻す
  onReturn:id => {
    const s = board.comeBack(id), m = meters.get(id), now = performance.now();
    missing.delete(id);
    journal.add("return", { tag:s?.tag });
    if (m) m.hideAt = null;
    else if (s) { meters.set(id, meterOf(s.last, { id, change:"back", stay:true, shownAt:now - METER_DONE * 2 })); showReadout(); }
  },
  onFallback:reason => { journal.add("tracking", { fallback:reason }); mask = null; maskRefused = true; trackingNote(reason === "slow" ? "この端末では高精度の方法が重いので、標準の方法に切り替えました。" : "高精度の方法が止まったので、標準の方法に切り替えました。"); },
});
const meterOf = (reading, more) => ({ reading, lang:settings.get("lang"), from:0, phase:Math.random() * 6, sealAt:null, hideAt:null, ...more });
// 表示が消えたことをまとめて伝える。まだ映っていれば、GPT-Live がもう一度計測を頼んでくる
let reportTimer;
function report() { clearTimeout(reportTimer); reportTimer = setTimeout(() => { if (!missing.size) return; missing.clear(); board.prune(performance.now()); link?.think("表示が消えた相手がいます。まだはっきり映っていれば、計測を委任してください。" + board.summary()); }, 700); }

function tick(now) {
  if (!source?.ready || document.hidden) return;
  // 処理が重い端末ではコマを間引き、画面の動きを優先する。半分に間引いても追跡の精度はほとんど変わらない
  if (now - lastTick < Math.max(30, tracks.ms * 2.4)) return;
  lastTick = now;
  try { const f = readFrame(now); tracks.push(f, { source:source.element }); watchChange(f); } catch { /* 切り替え中のコマは読めないことがある */ }
}
function watchVideo(mine) {
  const next = now => { if (source !== mine) return; tick(now); video.requestVideoFrameCallback?.(next); };
  if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(next);
}

// 見落とし対策。映像が大きく変わって落ち着いたら、GPT-Live にもう一度見てもらう
let settled = null, changedAt = 0, nudgedAt = 0;
function watchChange(f) {
  if (!settled || settled.w !== f.w) { settled = f; return; }
  const d = f.difference(settled);
  if (d > 0.09) { changedAt ||= f.time; if (f.time - changedAt > 900) { settled = f; changedAt = 0; if (settings.get("nudge") && link?.live && !scanning && f.time - Math.max(nudgedAt, scanner.lastAt) > 7000) { nudgedAt = f.time; link.instruct("アプリが映像の大きな変化を検知しました。まだ測っていない相手がいるか、武器・構え・姿が変わった相手がいれば、すぐに計測を委任してください。なければ黙っていてください。"); } } }
  else { changedAt = 0; if (d < 0.03) settled = f; }
}

// ---- 計測 ------------------------------------------------------------
const scanner = new Scanner({
  board, tracks,
  mode:() => mode,
  // 話の手がかり。計測の頼みとアプリ自身の声を除き、だれの話かを決める材料を添える
  talk:at => ({ lines:usableSpeech(captions.utterances(), captions.said()), how:{ owner:settings.get("micMode") === "off" ? "off" : settings.get("voiceOwner") } }),
  grab:async () => {
    if (!source?.ready) return null;
    const time = lastTick = performance.now(), still = grabStill(source.element, source.width, source.height), truth = source.kind === "demo" ? link.truth() : null;
    tracks.push(readFrame(time), { pin:true, source:source.element });
    return { time, at:Date.now(), still, truth, source:source.kind, image:source.kind === "demo" ? "" : await analysisImage(still) };
  },
  scan:async request => link instanceof DemoLink ? link.scan(request) : api("/api/scan", { json:{ rid:link.usage.rid, image:request.image, known:request.known, heard:request.heard, mode:request.mode, estimatePerson:settings.get("estimatePerson") }, timeout:20_000 }),
  heard:() => captions.heard(), estimatePerson:() => settings.get("estimatePerson"), link:() => link?.live ? link : null, speech:() => settings.get("speech"),
});
scanner.on("state", s => { scanning = s.scanning; if (s.scanning && (s.voice || !meters.size)) sounds.scan(); setState(state); });
scanner.on("care", () => { journal.add("care"); warn("care"); });
scanner.on("young", () => notice("子どもに見える相手は、酔っ払い度を測りません。"));
scanner.on("trouble", ({ error }) => {
  journal.add("trouble", { status:error?.status ?? null, code:error?.body?.code ?? error?.name ?? null });
  if (error?.body?.closed) return;
  notice(errorText(error), { hold:error?.status === 429 || error?.login });
});
scanner.on("result", async ({ shot, entries, voice, timing }) => {
  journal.add("scan", { voice, ...timing, engine:tracks.engine, trackMs:+tracks.ms.toFixed(1), subjects:entries.map(({ subject:s, reading:r, change, placed }) => ({ tag:s.tag, kind:s.kind, ...(mode === "tipsy" ? { tipsy:r.tipsy, fromVideo:r.fromVideo, fromSpeech:r.fromSpeech, why:r.why } : { character:r.characterId, power:r.power, weapon:r.observation.weapon, stance:r.observation.stance, build:r.observation.build, muscle:r.observation.muscle }), box:Object.values(s.box).map(v => +v.toFixed(3)), change, placed })) });
  const my = session, news = entries.filter(e => ["new", "changed", "repeat"].includes(e.change));
  const samples = entries.map(e => fontSamples(e.reading)).join("");
  // はじめて使う漢字の書体を読み込む。遅ければ先に出し、届いたところで描き直す
  if (samples) await Promise.race([Promise.all(["900", "700"].map(w => document.fonts.load(`${w} 20px 'Zen Kaku Gothic New'`, samples))).then(() => hud.refresh()), new Promise(r => setTimeout(r, 400))]).catch(() => {});
  if (my !== session) return;
  const now = performance.now();
  for (const e of entries) {
    const id = e.subject.id, old = meters.get(id), shownAt = calm ? now - METER_DONE : now;
    if (!e.placed) {
      if (old) old.hideAt ??= now;
      // 場面がもう変わっていても結果は分かるように、撮った瞬間の切り抜きを添えた札で出す
      if (news.includes(e)) slips = [...slips.slice(-2), meterOf(e.reading, { id:"slip-" + e.reading.id, subject:id, change:e.change, shownAt, until:now + SLIP_MS, picture:cropSubject(shot.still, e.subject.box) })];
      continue;
    }
    missing.delete(id);
    slips = slips.filter(s => s.subject !== id);
    if (old && !old.hideAt && e.change === "same") continue;
    meters.set(id, meterOf(e.reading, { id, change:e.change === "same" ? "back" : e.change, from:(e.change === "changed" && e.reading.previous && valueOf(e.reading.previous)) || 0, shownAt,
      // すでに出ているメーターは出したまま、数字と針だけを動かす
      stay:!!old && !old.hideAt, box:old?.box, side:old?.side, plateAt:old?.plateAt }));
    if (entries.indexOf(e) === 0) aim = e.subject.box.x + e.subject.box.w / 2;
  }
  showReadout();
  if (!news.length) return;
  sounds.roll(gaugeOf(news[0].reading).tier(Math.max(...news.map(e => valueOf(e.reading) ?? 0))));
  if (settings.get("autoCapture")) await keep(shot, entries, voice ? "voice" : news.some(e => e.change === "changed") ? "changed" : "new", now);
});

function showReadout() {
  $("readout").replaceChildren(...[...meters.values(), ...slips].filter(m => !m.hideAt).map(m => {
    const l = settings.get("lang"), { reading } = m, before = reading.previous, name = gaugeOf(reading).label[l], basis = basisOf(reading, l), li = document.createElement("li");
    li.lang = l;
    li.textContent = [titleOf(reading, l), ...traitsOf(reading, l)].join(l === "en" ? ", " : "、") + (l === "en" ? `. ${name} ${valueText(reading, l)}` : `。${name} ${valueText(reading, l)}`) + (before ? (l === "en" ? `, before ${valueText(before, l)}` : `、前回 ${valueText(before, l)}`) : "") + (basis ? (l === "en" ? `. ${basis}` : `。${basis}`) : "");
    return li;
  }));
}

// ---- 測るものの切り替え ----------------------------------------------------
const BANNER_MS = 3000;      // 断り書きは、酔っ払い度で測り始めたときだけ、小さく出す
const banner = () => mode === "tipsy" && performance.now() < bannerUntil ? DISCLAIMER[settings.get("lang")] : "";
const showBanner = () => { if (mode === "tipsy") bannerUntil = performance.now() + BANNER_MS; };
/** 体調の訴えや運転の話が聞こえたら、判定を待たずに知らせる。同じ知らせを続けて出さない */
function listenForTrouble() {
  const kind = alertOf(captions.utterances().at(-1)?.text ?? "");
  if (!kind || performance.now() - warnedAt < 20_000) return;
  warn(kind);
}
function warn(kind) { warnedAt = performance.now(); notice(ALERTS[kind], { hold:true }); }
function applyMode() {
  const next = settings.get("mode");
  if (next !== mode) {
    // 前のモードで測っている途中の結果は捨て、メーターも消す
    forget();
    mode = next; board = scanner.board = boards[mode]; bannerUntil = 0;
    journal.add("mode", { mode });
    if (link instanceof Live) { link.options = { ...link.options, mode }; if (link.instruct(SWITCHED[mode])) link.think(board.summary()); }
    if (link instanceof DemoLink) link.setMode(mode);
    if (link?.live) showBanner();
  }
  captions.mode = mode;
  document.body.dataset.mode = mode;
  document.querySelector(`[name=mode][value=${mode}]`).checked = true;
  dial.setMode(mode);
  if (!alone && navigator.mediaDevices?.getUserMedia) $("startNote").textContent = START_NOTE[mode];
}
const START_NOTE = { power:$("startNote").textContent, tipsy:"映像と音声は OpenAI に送られます。写る人に断り、未成年の参加者がいないか確かめてから始めてください。数値は遊びで、運転や体調の判断には使えません。" };

// ---- 撮影 ------------------------------------------------------------
let store = new CaptureStore();
async function keep(shot, entries, reason, shownAt = null) {
  try {
    const { image, thumb, width, height } = await composePhoto({ still:shot.still, meters:entries.map(e => ({ id:e.subject.id, box:e.box ?? e.subject.box, reading:e.reading, change:e.change })), lang:settings.get("lang"), at:shot.at, seal:reason !== "manual" });
    const id = crypto.randomUUID();
    await store.add({ id, meta:{ id, takenAt:shot.at, width, height, source:shot.source, reason, readings:entries.map(e => MEASURES[modeOf(e.reading.mode)].record(e)) }, image, thumb });
    // 数字が止まってから、検定印を押す
    const wait = shownAt === null ? 0 : Math.max(0, shownAt + METER_DONE - performance.now());
    setTimeout(() => {
      if (shownAt !== null) { for (const m of [...meters.values(), ...slips]) if (entries.some(e => e.reading === m.reading && ["new", "changed", "repeat"].includes(e.change))) m.sealAt = performance.now(); sounds.seal(); }
      latest(thumb);
    }, wait);
  } catch { notice("写真を残せませんでした。端末の空き容量を確かめてください。"); }
}
let latestUrl = null;
function latest(blob) {
  const image = new Image(), url = URL.createObjectURL(blob);
  image.alt = ""; image.src = url;
  $("albumSlot").replaceChildren(image);
  if (latestUrl) URL.revokeObjectURL(latestUrl);
  latestUrl = url;
}
async function takePhoto() {
  if (!source?.ready) return;
  const flash = document.createElement("i"); flash.className = "flash"; $("window").append(flash); setTimeout(() => flash.remove(), 400);
  sounds.shutter();
  const boxes = tracks.positions(), shown = [...meters.values()].filter(m => !m.hideAt && boxes.has(m.id));
  await keep({ still:grabStill(source.element, source.width, source.height), at:Date.now(), source:source.kind }, shown.map(m => ({ subject:board.get(m.id), reading:m.reading, change:"same", box:boxes.get(m.id) })), "manual");
}

// ---- 録画 ------------------------------------------------------------
async function toggleRecording() {
  if (recorder) return finishRecording();
  if (!source?.ready) return;
  try {
    sounds.unlock();
    recorder = new Recorder({
      context:sounds.context, audio:[mic?.stream ?? null, remoteVoice, sounds.out],
      frame:() => source?.ready ? { source:source.element, width:source.width, height:source.height, mirror:source.mirror, meters:drawable(performance.now()).map(m => ({ ...m, side:undefined, plateAt:null, ease:0 })), slips, captions:settings.get("captions") ? captions.text() : [], captionSpace:settings.get("captions"), banner:banner() } : null,
    });
  } catch { recorder = null; notice("このブラウザでは録画を始められませんでした。"); return; }
  const mine = recorder;
  $("recButton").classList.add("on"); $("recLabel").textContent = "0:00"; $("recButton").setAttribute("aria-label", "録画を止める");
  recorder.done.then(blob => showClip(blob, mine), e => notice(errorText(e))).finally(() => { if (recorder === mine) recorder = null; $("recButton").classList.remove("on"); $("recLabel").textContent = "録画"; $("recButton").removeAttribute("aria-label"); });
}
function finishRecording() { return recorder?.stop().catch(() => {}); }
function showClip(blob) {
  const url = URL.createObjectURL(blob), ext = blob.type.includes("mp4") ? "mp4" : "webm", name = `tsuyosa-${new Date().toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-")}.${ext}`, file = new File([blob], name, { type:blob.type });
  $("clipVideo").src = url;
  $("clipNote").textContent = `${(blob.size / 1e6).toFixed(1)}MB。録画は R2 には送られません。残すには、この端末に保存してください。`;
  $("clipSave").onclick = () => { download(blob, name); $("clip").close(); };
  $("clipShare").hidden = !navigator.canShare?.({ files:[file] });
  $("clipShare").onclick = () => navigator.share({ files:[file] }).catch(() => {});
  $("clipDrop").onclick = () => $("clip").close();
  $("clip").onclose = () => { $("clipVideo").removeAttribute("src"); setTimeout(() => URL.revokeObjectURL(url), 60_000); };
  $("clip").showModal();
}

// ---- 描画 ------------------------------------------------------------
const SLIP_MS = 5600;           // 札を出しておく時間
let aim = 0.5, cursor = 0.5, strength = 0, size = "", lastDraw = 0;
function drawable(now) {
  const list = [];
  for (const v of tracks.view()) { const m = meters.get(v.id); if (!m || m.hideAt) continue; if (v.lost) m.lostAt ??= now; else m.lostAt = null; m.box = v.box; m.lostFor = m.lostAt ? now - m.lostAt : 0; }
  for (const s of slips) if (now > s.until) s.hideAt ??= now;
  if (slips.some(s => s.hideAt && now - s.hideAt > 340)) { slips = slips.filter(s => !s.hideAt || now - s.hideAt <= 340); showReadout(); }
  for (const [id, m] of meters) { if (m.hideAt && now - m.hideAt > 300) { meters.delete(id); showReadout(); } else if (m.box) list.push(m); }
  return list;
}
function viewOf(w, h) {
  const k = $("window").dataset.fit === "contain" ? Math.min(w / source.width, h / source.height) : Math.max(w / source.width, h / source.height), vw = source.width * k, vh = source.height * k;
  return { x:(w - vw) / 2, y:(h - vh) / 2, w:vw, h:vh, mirror:source.mirror };
}
function draw(now) {
  requestAnimationFrame(draw);
  if (link instanceof DemoLink && source?.kind === "demo") { const box = $("window").getBoundingClientRect(), k = Math.min(1.6, 1280 / Math.max(box.width, box.height)); link.scene.resize(Math.round(box.width * k), Math.round(box.height * k)); link.draw(now); tick(now); }
  else if (source && !video.requestVideoFrameCallback) tick(now);
  if (!source?.ready) { if (size) { pen.setTransform(1, 0, 0, 1, 0, 0); pen.clearRect(0, 0, canvas.width, canvas.height); size = ""; } return; }
  fitWindow();
  const list = drawable(now), busy = scanning || list.length || slips.length || strength > 0.02;
  if (!busy && now - lastDraw < 45) return;
  const dt = Math.min(100, now - lastDraw); lastDraw = now;
  const w = canvas.clientWidth, h = canvas.clientHeight, dpr = Math.min(2, devicePixelRatio || 1), key = `${w}x${h}@${dpr}`;
  if (key !== size) { size = key; canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); hud.refresh(); }
  pen.setTransform(dpr, 0, 0, dpr, 0, 0);
  pen.clearRect(0, 0, w, h);
  const area = { x:0, y:0, w, h };
  // 計測中はカーソルが往復し、決まったら相手の位置へ寄って消える
  strength += ((scanning ? 1 : 0) - strength) * Math.min(1, dt / (scanning ? 90 : 260));
  const goal = scanning && !calm ? 0.5 + 0.47 * Math.sin(now / 380) : aim;
  cursor += (goal - cursor) * Math.min(1, dt / 90);
  hud.drawFrame({ now, area, cursor, strength });
  const head = Math.max(14, hud.drawBanner({ area, text:banner(), scale:0.8 }));
  // 銘板は、縁の物差しと、字幕や「押して話す」の場所を空けて置く
  const foot = (settings.get("captions") ? (h > 520 ? 78 : 46) : 14) + ($("talk").hidden ? 0 : 70);
  for (const m of list) m.ease = Math.min(1, dt / 70);
  hud.drawMeters({ now, area, safe:{ x:0, y:head, w, h:h - head - foot }, view:viewOf(w, h), meters:list, slips });
}

// ---- 会話の開始と終了 ----------------------------------------------------
function silentTrack() { sounds.unlock(); return sounds.context.createMediaStreamDestination().stream.getAudioTracks()[0]; }
function applyMic(pressing = false) { if (mic) mic.track.enabled = settings.get("micMode") === "open" || (settings.get("micMode") === "hold" && pressing); }

async function begin({ takeover = false } = {}) {
  if (state !== "idle") return;
  const my = ++session;
  notice("");
  sounds.on = settings.get("sound"); sounds.unlock();
  // 押した流れの中で一度鳴らしておかないと、iPhone では相手の声が出ない
  speaker.play().catch(() => {});
  setState("connecting", "カメラを準備しています");
  let stream = null;
  try {
    const value = settings.get("source"), listen = settings.get("micMode") !== "off";
    let micTrack, videoTrack;
    if (value === "screen") { stream = await openScreen(); videoTrack = stream.getVideoTracks()[0]; if (listen) micTrack = (await openMic(settings.get("micId"))).getAudioTracks()[0]; }
    else if (listen) { stream = await openBoth(value, settings.get("micId"), windowShape()); videoTrack = stream.getVideoTracks()[0]; micTrack = stream.getAudioTracks()[0]; }
    else { stream = await openCamera(value, windowShape()); videoTrack = stream.getVideoTracks()[0]; }
    if (my !== session) { stream.getTracks().forEach(t => t.stop()); micTrack?.stop(); return; }
    mic = { track:micTrack ?? silentTrack(), silent:!micTrack };
    mic.stream = new MediaStream([mic.track]);
    applyMic();
    await attach(videoTrack, value);
    $("start").classList.add("open");
    sounds.power(true);
    void refreshDevices();
    wireLink(new Live());
    await link.open({ mic:mic.track, video:videoTrack, takeover, options:{ mode, voice:settings.get("voice"), eagerness:settings.get("eagerness"), speech:settings.get("speech"), estimatePerson:settings.get("estimatePerson"), autoReconnect:settings.get("autoReconnect") } });
    if (my === session) void prepareTracking();
  } catch (e) {
    stream?.getTracks().forEach(t => t.stop());
    if (my !== session) return;
    finish();
    // 前に選んだカメラが外されていたら、背面カメラに戻してもう一度始める
    if (settings.get("source").startsWith("device:") && ["OverconstrainedError", "NotFoundError"].includes(e?.name)) { settings.set("source", "environment"); showSource(); return void begin({ takeover }); }
    notice(errorText(e));
  }
}
function beginDemo() {
  if (state !== "idle") return;
  session++;
  notice("");
  sounds.on = settings.get("sound"); sounds.unlock();
  wireLink(new DemoLink(stage, mode));
  source = { kind:"demo", element:stage, mirror:false, get width() { return stage.width; }, get height() { return stage.height; }, ready:true };
  $("window").removeAttribute("data-mirror");
  video.hidden = true; stage.hidden = false;
  forget(); showSource();
  $("start").classList.add("open");
  sounds.power(true);
  void link.open();
}

function wireLink(next) {
  link = next;
  const mine = next, current = () => link === mine;
  next.on("state", s => {
    if (!current()) return;
    if (s.state === "live") {
      if (!startedAt) showBanner();
      startedAt ||= performance.now();
      wake.set(settings.get("keepAwake"));
      if (next instanceof Live) { next.think(board.summary()); if (!source) lostSource(); }
    }
    if (s.state !== "idle") setState(s.state, s.state === "reconnecting" ? `つなぎ直しています（${s.tries}/${s.max ?? 5}）` : "");
  });
  next.on("trouble", ({ code }) => journal.add("live-error", { code }));
  next.on("delegation", ({ id }) => { if (!current()) return; const asked = captions.asking(); journal.add("delegation", { asked }); scanner.request({ id, voice:captions.requested() }); });
  next.on("transcript", t => {
    if (!current()) return;
    captions.add(t);
    if (t.who === "you" && mode === "tipsy") listenForTrouble();
    // 声で頼まれたのに GPT-Live が計測を任せてこないときは、アプリが代わりに始める
    if (t.who === "you" && next instanceof Live && captions.asking()) { clearTimeout(askTimer); askTimer = setTimeout(() => { if (current() && next.live && captions.requested()) scanner.request({ voice:true }); }, 2600); }
  });
  next.on("audio", ({ stream }) => { if (!current()) return; remoteVoice = stream; speaker.srcObject = stream; speaker.muted = !settings.get("speech"); speaker.play().catch(() => notice("声が出ないときは、画面を一度押してください。")); recorder?.addVoice(stream); });
  next.on("limits", showLimits);
  next.on("notice", n => { if (current()) notice(n.message); });
  next.on("ended", ({ message, error, reason }) => {
    if (!current()) return;
    journal.add("ended", { reason, status:error?.status ?? null });
    const busy = error?.body?.busy && error.body.mine;
    finish();
    if (error?.body?.limits) showLimits(error.body.limits);
    if (busy) notice(message, { action:"そちらを終わらせて始める", run:() => void begin({ takeover:true }) });
    else if (message) notice(message, { hold:true });
  });
}
document.addEventListener("click", () => { if (speaker.srcObject && speaker.paused) speaker.play().catch(() => {}); }, { capture:true });

function finish() {
  session++;
  void finishRecording();
  scanner.cancel();
  clearTimeout(reportTimer);
  source?.track?.stop?.(); mic?.track.stop();
  source = mic = link = remoteVoice = null;
  startedAt = 0; scanning = false;
  speaker.srcObject = null; video.srcObject = null;
  forget(); captions.clear(); captions.forget(); bannerUntil = 0; warnedAt = -Infinity; wake.set(false); sounds.power(false);
  $("start").classList.remove("open");
  showSource(); setState("idle"); dial.check(calm);
}
function stop() { if (state === "idle" || !link) { if (state !== "idle") finish(); return; } setState("closing"); source?.track && (source.track.enabled = false); link.close(); }

// ---- 高精度の追跡 --------------------------------------------------------
let mask = null, preparing = false, maskRefused = false;
function trackingNote(text) { $("trackingNote").textContent = text; }
async function prepareTracking() {
  const support = maskSupport();
  if (settings.get("tracking") !== "auto") { if (tracks.mask) { tracks.dropMask(); mask = null; } maskRefused = false; return trackingNote("標準の方法で追いかけます。"); }
  if (!support.ok) return trackingNote(`この端末では標準の方法で追いかけます（${support.missing.join(" と ")} が使えないため）。`);
  if (!config?.model) return trackingNote("高精度のモデルが R2 にないので、標準の方法で追いかけます。");
  if (preparing || maskRefused) return;
  if (mask) { if (!tracks.mask && source?.kind !== "demo") tracks.useMask(mask); return; }
  preparing = true;
  try {
    const net = navigator.connection;
    if ((net?.saveData || net?.type === "cellular") && !await modelKept(config.model.url)) return trackingNote("モバイル回線なので、標準の方法で追いかけます。Wi-Fi で一度始めると、高精度のモデルを読み込みます。");
    mask = await MaskEngine.create(config.model, { onProgress:p => trackingNote(`高精度のモデルを読み込んでいます（${Math.round(p * 100)}%）。`) });
    trackingNote("高精度の方法で追いかけます。");
    if (state !== "idle" && source?.kind !== "demo") tracks.useMask(mask);
  } catch (e) { mask = null; maskRefused = true; trackingNote(`高精度の方法を使えなかったので、標準の方法で追いかけます（${String(e?.message ?? e).slice(0, 80)}）。`); }
  finally { preparing = false; }
}

// ---- 操作 ------------------------------------------------------------
$("startButton").onclick = () => void begin();
$("demoButton").onclick = beginDemo;
function solo() { alone = true; showSource(); document.body.dataset.server = "none"; $("demoButton").textContent = "体験をはじめる"; $("startNote").textContent = "体験だけができます。どこにも送信しません。"; $("mainButton").setAttribute("aria-label", "体験をはじめる"); }
$("mainButton").onclick = () => state !== "idle" ? stop() : alone ? beginDemo() : void begin();
$("photoButton").onclick = () => void takePhoto();
$("recButton").onclick = () => void toggleRecording();
$("albumButton").onclick = () => void album.open();
$("settingsButton").onclick = () => { $("settings").showModal(); void refreshLimits(); void refreshDevices(); };
$("settings").addEventListener("click", e => { if (e.target === $("settings")) $("settings").close(); });

function closeMenu(focus) { $("sourceMenu").hidden = true; $("sourceButton").setAttribute("aria-expanded", "false"); if (focus) $("sourceButton").focus(); }
$("sourceButton").onclick = () => {
  if (!$("sourceMenu").hidden) return closeMenu();
  const extra = cameras.length > (desk ? 1 : 2) ? cameras.map(c => ["device:" + c.id, c.label]) : [], list = [["environment", extra.length && desk ? "カメラ（自動で選ぶ）" : SOURCES.environment], ...(desk ? [] : [["user", SOURCES.user]]), ...extra, ...(canShareScreen() ? [["screen", "画面やウィンドウを映す"]] : [])];
  $("sourceMenu").replaceChildren(...list.map(([value, label]) => {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = label; b.setAttribute("role", "menuitemradio"); b.setAttribute("aria-checked", String(settings.get("source") === value)); b.disabled = source?.kind === "demo";
    b.onclick = () => { closeMenu(true); void changeSource(value); };
    return b;
  }));
  $("sourceMenu").hidden = false; $("sourceButton").setAttribute("aria-expanded", "true");
  $("sourceMenu").querySelector("[aria-checked=true]")?.focus();
};
$("sourceMenu").addEventListener("keydown", e => { const list = [...$("sourceMenu").children], i = list.indexOf(document.activeElement), d = { ArrowDown:1, ArrowUp:-1 }[e.key]; if (d) { e.preventDefault(); list[(i + d + list.length) % list.length].focus(); } if (e.key === "Escape") closeMenu(true); });
document.addEventListener("pointerdown", e => { if (!$("sourceMenu").hidden && !e.target.closest("#sourceMenu, #sourceButton")) closeMenu(); });

function applySpeech() { const on = settings.get("speech"); $("speechButton").setAttribute("aria-pressed", String(on)); $("speechLabel").textContent = on ? "声 入" : "声 切"; $("speechButton").querySelector("use").setAttribute("href", on ? "#i-voice" : "#i-mute"); speaker.muted = !on; }
$("speechButton").onclick = () => settings.set("speech", !settings.get("speech"));
for (const r of document.querySelectorAll("[name=lang]")) r.onchange = () => settings.set("lang", r.value);
for (const r of document.querySelectorAll("[name=mode]")) r.onchange = () => settings.set("mode", r.value);
function applyLanguage() { const l = settings.get("lang"); document.querySelector(`[name=lang][value=${l}]`).checked = true; for (const m of [...meters.values(), ...slips]) m.lang = l; dial.setLanguage(l); $("brand").textContent = l === "en" ? "Tsuyosa Meter" : "ツヨサ計"; showReadout(); }

const talk = $("talk"), press = on => { talk.setAttribute("aria-pressed", String(on)); applyMic(on); };
talk.addEventListener("pointerdown", e => { talk.setPointerCapture(e.pointerId); press(true); });
for (const t of ["pointerup", "pointercancel", "lostpointercapture"]) talk.addEventListener(t, () => press(false));
talk.addEventListener("keydown", e => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); press(true); } });
talk.addEventListener("keyup", e => { if (e.key === " " || e.key === "Enter") press(false); });
talk.addEventListener("contextmenu", e => e.preventDefault());

for (const input of document.querySelectorAll("[data-setting]")) {
  const key = input.dataset.setting;
  input.onchange = () => settings.set(key, input.type === "checkbox" ? input.checked : input.hasAttribute("data-number") ? Number(input.value) : input.value);
}
function showSettings() { for (const input of document.querySelectorAll("[data-setting]")) { const v = settings.get(input.dataset.setting); if (input.type === "checkbox") input.checked = v; else input.value = String(v); } }
settings.watch((key, value) => {
  if (key === "mode") { applyMode(); dial.check(calm); }
  if (key === "lang") applyLanguage();
  if (key === "speech") { applySpeech(); link?.instruct?.(value ? "音声が入りました。計測の結果を、これまでの決まりどおり、ひとことで伝えてください。このことは口に出さないでください。" : "音声が切られました。見張りと計測の委任は続け、声は出さないでください。"); }
  if (key === "sound") sounds.on = value;
  if (key === "captions") captions.show(value);
  if (key === "keepAwake" && state !== "idle") wake.set(value);
  if (key === "tracking") void prepareTracking();
  if (key === "micMode") { applyMic(); setState(state); if (state !== "idle" && value !== "off" && mic?.silent) void swapMic(); }
  if (key === "micId" && state !== "idle" && settings.get("micMode") !== "off") void swapMic();
});
async function swapMic() {
  const my = session;
  try { const track = (await openMic(settings.get("micId"))).getAudioTracks()[0]; if (my !== session) return track.stop(); mic?.track.stop(); mic = { track, silent:false, stream:new MediaStream([track]) }; applyMic(); await link?.replaceMic(track); }
  catch (e) { notice(errorText(e)); }
}
async function refreshDevices() {
  const list = await listDevices();
  cameras = list.cameras;
  const options = [["", "自動"], ...list.mics.map(m => [m.id, m.label])];
  $("micSelect").replaceChildren(...options.map(([value, text]) => new Option(text, value)));
  $("micSelect").value = options.some(([v]) => v === settings.get("micId")) ? settings.get("micId") : "";
  $("micRow").hidden = list.mics.length < 2;
  showSource();
}
async function refreshLimits() { if (!config) return; try { showLimits(await api("/api/limits")); } catch (e) { $("limitNote").textContent = errorText(e); } }
$("journalButton").onclick = async () => {
  const about = { source:source?.kind ?? null, video:source ? [source.width, source.height] : null, engine:tracks.engine, trackMs:+tracks.ms.toFixed(1), model:!!config?.model, scanModel:config?.scanModel ?? null };
  try { await navigator.clipboard.writeText(journal.text(about)); $("checkResult").textContent = `動作の記録（${journal.list.length} 件）をコピーしました。画像や発言は含みません。`; }
  catch { $("checkResult").textContent = "コピーできませんでした。ブラウザの設定で、クリップボードの使用を許可してください。"; }
};
$("checkButton").onclick = async () => {
  $("checkResult").textContent = "確かめています。";
  try {
    const r = await api("/api/check", { timeout:15_000 }), mark = (ok, name) => `${name} ${ok === null ? "なし" : ok ? "使えます" : "使えません"}`;
    $("checkResult").textContent = r.live === undefined ? r.error : [mark(r.live, "GPT-Live-1.2"), mark(r.scan, r.scanModel), mark(r.d1, "D1"), mark(r.r2, "R2"), mark(r.trackingModel || null, "高精度の追跡のモデル")].join("、") + "。";
  } catch (e) { $("checkResult").textContent = errorText(e); }
};

// ---- 時間の見張り --------------------------------------------------------
let hiddenAt = 0;
document.addEventListener("visibilitychange", () => {
  const away = hiddenAt ? Date.now() - hiddenAt : 0;
  hiddenAt = document.hidden ? Date.now() : 0;
  if (document.hidden) return;
  void store.flush();
  // 離れていたあいだに場面は変わっている。前の枠は使わない
  if (away > 1500 && tracks.size) tracks.reset();
});
setInterval(() => {
  captions.tick();
  if (recorder) $("recLabel").textContent = minutes(recorder.seconds);
  if (!startedAt) return;
  const now = performance.now(), used = (now - startedAt) / 1000, timer = settings.get("timer") * 60;
  $("clock").textContent = minutes(used);
  if (!(link instanceof Live) || !link.live) return;
  if (timer && used >= timer) return link.closeWith("timer");
  if (limits?.remainingSeconds != null) {
    const left = limits.remainingSeconds - (now - limits.at) / 1000;
    if (left <= 0) return link.closeWith("daily_limit");
    if (left < 60 && !limits.warned) { limits.warned = true; notice("今日の利用時間は、あと 1 分です。"); }
  }
  // カメラのまま画面を離れると映像が届かないので、使いすぎを防ぐために終える
  if (hiddenAt && source?.kind === "camera" && Date.now() - hiddenAt > 60_000) { link.closeWith("away"); notice("画面を 1 分以上離れたので、計測を終えました。", { hold:true }); }
}, 1000);
addEventListener("pagehide", () => link?.abandon());
addEventListener("pageshow", e => { if (e.persisted) location.reload(); });
addEventListener("online", () => void store.flush());
navigator.mediaDevices?.addEventListener?.("devicechange", () => void refreshDevices());

// ---- 起動 ------------------------------------------------------------
const album = new Album({ store, lang:() => settings.get("lang"), remote:() => !!config?.captures, ask });
function applyConfig() {
  const names = config?.voices ?? Object.keys(VOICE_NAMES);
  $("voiceSelect").replaceChildren(...names.map(v => new Option(VOICE_NAMES[v] ?? v, v)));
  showSettings();
  store.upload = config?.captures ? item => api("/api/captures", { form:captureForm(item), timeout:60_000 }) : null;
  $("storageNote").textContent = config?.captures ? (config.retentionDays ? `R2 に保存し、${config.retentionDays} 日で自動的に消します。` : "R2 に保存します。自動では消えません。") : store.persistent ? "R2 の設定がないので、この端末の中だけに残します。" : "この画面を閉じると消えます。残したい写真は保存してください。";
}
async function boot() {
  applyMode(); applyLanguage(); applySpeech(); showSettings(); showSource(); setState("idle"); captions.show(settings.get("captions"));
  if (!navigator.mediaDevices?.getUserMedia) { $("startButton").disabled = true; $("startNote").textContent = "このブラウザではカメラを使えません。https のページを、Chrome か Safari で開いてください。"; }
  void Promise.all([["900", "戦闘力酔っ払い度前回検万億千百計ツヨサ"], ["700", "竹刀構え"]].map(([w, t]) => document.fonts.load(`${w} 20px 'Zen Kaku Gothic New'`, t)).concat(document.fonts.load("800 40px 'Saira Extra Condensed'", "0123456789"))).then(() => hud.refresh()).catch(() => {});
  dial.check(calm);
  requestAnimationFrame(draw);
  if (new URLSearchParams(location.search).has("demo")) setTimeout(beginDemo, calm ? 0 : 1500);
  // 画面だけを置くときは、body に data-server="none" を付けておくと、Worker を探さない
  if (document.body.dataset.server === "none") solo();
  else try { config = await api("/api/config", { timeout:15_000 }); showLimits(config.limits); }
  catch (e) { config = null; if (e?.login) notice(e.message, { action:"開き直す", run:() => location.reload(), hold:true }); else if (e?.status === 404) solo(); else if (e?.status) notice(errorText(e), { hold:true }); }
  applyConfig();
  void prepareNote();
  if (config) { void new Live().usage.flush(); void store.flush(); }
  const kept = (await store.list().catch(() => []))[0];
  if (kept) latest(kept.thumb);
  else if (config?.captures) { const { captures } = await api("/api/captures").catch(() => ({ captures:[] })); if (captures[0]) { const r = await fetch(`/api/captures/${captures[0].id}/thumb`); if (r.ok) latest(await r.blob()); } }
}
function prepareNote() { const s = maskSupport(); trackingNote(settings.get("tracking") !== "auto" ? "標準の方法で追いかけます。" : !s.ok ? `この端末では標準の方法で追いかけます（${s.missing.join(" と ")} が使えないため）。` : config?.model ? "計測を始めると、高精度のモデルを読み込みます（初回だけ約 37MB）。" : "高精度のモデルが R2 にないので、標準の方法で追いかけます。"); }
void boot();
