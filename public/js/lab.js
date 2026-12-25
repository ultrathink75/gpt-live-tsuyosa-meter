// 端末を調べる。使える機能、追跡の速さと正確さ、サーバーとの接続を確かめて、結果を 1 つの JSON にまとめる。
import { api, errorText } from "./api.js";
import { iou } from "./board.js";
import { recordingType } from "./recorder.js";
import { Scene } from "./scene.js";
import { Frame, trackSize } from "./tracker/frame.js";
import { MaskEngine, maskSupport } from "./tracker/mask.js";
import { Tracks } from "./tracks.js";

const $ = id => document.getElementById(id), report = { at:new Date().toISOString() };
const sleep = ms => new Promise(r => setTimeout(r, ms));
function row(name, text, ok = null) { const tr = document.createElement("tr"), th = Object.assign(document.createElement("th"), { scope:"row", textContent:name }), td = Object.assign(document.createElement("td"), { textContent:text }); if (ok !== null) td.dataset.ok = ok; tr.append(th, td); $("rows").append(tr); $("table").hidden = false; }
const say = text => { $("progress").textContent = text; };
function finish() { $("json").value = JSON.stringify(report, null, 1); $("report").hidden = false; say("調べ終わりました。"); }

async function features() {
  const { gpu } = navigator, adapter = await gpu?.requestAdapter().catch(() => null), codecs = globalThis.RTCRtpSender?.getCapabilities?.("video")?.codecs ?? [], h264 = codecs.some(c => /h264/i.test(c.mimeType)), mask = maskSupport();
  Object.assign(report, { userAgent:navigator.userAgent, screen:`${innerWidth}x${innerHeight}@${devicePixelRatio}`, cores:navigator.hardwareConcurrency, memory:navigator.deviceMemory ?? null, secure:isSecureContext, h264,
    camera:!!navigator.mediaDevices?.getUserMedia, screenShare:!!navigator.mediaDevices?.getDisplayMedia, recorder:recordingType() || null, wakeLock:!!navigator.wakeLock, frameCallback:"requestVideoFrameCallback" in HTMLVideoElement.prototype,
    webgpu:adapter ? { vendor:adapter.info?.vendor ?? "", architecture:adapter.info?.architecture ?? "", f16:adapter.features.has("shader-f16"), fallback:!!(adapter.info?.isFallbackAdapter ?? adapter.isFallbackAdapter) } : null, jspi:"Suspending" in WebAssembly });
  row("カメラとマイク", report.camera ? "使えます" : "使えません。https で開いてください", report.camera);
  row("映像の送信（H.264）", h264 ? "使えます" : "使えません。GPT-Live に映像を送れない可能性があります", h264);
  row("画面の共有", report.screenShare ? "使えます" : "この端末では使えません");
  row("録画", report.recorder ?? "使えません", !!report.recorder);
  row("画面を消さない機能", report.wakeLock ? "使えます" : "使えません");
  row("高精度の追跡に必要な機能", !mask.ok ? `${mask.missing.join(" と ")} がありません。標準の追跡を使います` : !report.webgpu ? "GPU を使えません。標準の追跡を使います" : `そろっています（${[report.webgpu.vendor, report.webgpu.architecture].filter(Boolean).join(" ") || "GPU あり"}）`, mask.ok && !!report.webgpu);
}

/** 体験用の舞台で追跡し、本当の位置と比べる */
async function track(tracks, seconds, onFrame = () => {}) {
  const canvas = $("stage"), scene = new Scene(canvas), small = document.createElement("canvas"), pen = small.getContext("2d", { willReadFrequently:true });
  canvas.hidden = false; scene.resize(1280, 720);
  [small.width, small.height] = trackSize(1280, 720);
  const from = 19_000, names = { person:"person", cat:"cat", screen:"screen" }, times = [], scores = [];
  const read = now => { pen.drawImage(canvas, 0, 0, small.width, small.height); return new Frame(pen.getImageData(0, 0, small.width, small.height).data, small.width, small.height, now); };
  scene.draw(from + 1200);
  const start = performance.now();
  tracks.push(read(start), { pin:true, source:canvas });
  await Promise.all(Object.keys(names).map(n => tracks.anchor(n, scene.actors[n].box, start)));
  while (performance.now() - start < seconds * 1000) {
    await new Promise(requestAnimationFrame);
    const now = performance.now();
    scene.draw(from + 1200 + (now - start));
    const t = performance.now();
    tracks.push(read(now), { source:canvas });
    times.push(performance.now() - t);
    for (const v of tracks.view()) if (scene.actors[v.id]) scores.push(v.lost ? 0 : iou(v.box, scene.actors[v.id].box));
    onFrame();
  }
  canvas.hidden = true;
  times.sort((a, b) => a - b);
  return { frames:times.length, fps:Math.round(times.length / seconds), msMedian:+times[times.length >> 1].toFixed(1), ms95:+times[Math.floor(times.length * 0.95)].toFixed(1), overlap:+(scores.reduce((a, b) => a + b, 0) / Math.max(1, scores.length)).toFixed(3), remaining:tracks.view().filter(v => !v.lost).length };
}
async function standard() {
  say("標準の追跡を試しています（8 秒）。");
  const r = report.standardTracking = await track(new Tracks(), 8);
  row("標準の追跡（3 体）", `1 コマ ${r.msMedian}ms（遅いとき ${r.ms95}ms）、重なり ${Math.round(r.overlap * 100)}%`, r.ms95 < 40 && r.overlap > 0.5);
}
async function camera() {
  say("カメラを 3 秒だけ使います。");
  const video = document.createElement("video"); video.muted = video.playsInline = true;
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video:{ facingMode:"environment", width:{ ideal:1280 }, height:{ ideal:720 } } });
    video.srcObject = stream; await video.play();
    let n = 0;
    const count = () => { n++; video.requestVideoFrameCallback?.(count); };
    video.requestVideoFrameCallback?.(count);
    await sleep(3000);
    report.cameraVideo = { width:video.videoWidth, height:video.videoHeight, fps:Math.round(n / 3), facing:stream.getVideoTracks()[0].getSettings().facingMode ?? null };
    row("カメラの映像", `${video.videoWidth}×${video.videoHeight}、1 秒に ${report.cameraVideo.fps} コマ`, video.videoWidth > 0);
  } catch (e) { report.cameraVideo = { error:e?.name ?? "error" }; row("カメラの映像", errorText(e), false); }
  finally { stream?.getTracks().forEach(t => t.stop()); }
}
async function server() {
  say("サーバーとの接続を確かめています。");
  try {
    const config = await api("/api/config"), check = await api("/api/check", { timeout:15_000 });
    report.server = { captures:config.captures, model:config.model ? { bytes:config.model.bytes } : null, check:{ ok:check.ok, live:check.live, scan:check.scan, scanModel:check.scanModel, d1:check.d1, r2:check.r2, code:check.code ?? null, status:check.status ?? null } };
    row("OpenAI との接続", check.live && check.scan ? `GPT-Live-1.2 と ${check.scanModel} を使えます` : check.error ?? "モデルを使えません", !!(check.live && check.scan));
    row("撮影の保存先（R2）", check.r2 ? "使えます" : check.r2 === null ? "設定されていません。端末だけに残します" : "使えません", check.r2 !== false);
    row("高精度の追跡のモデル", config.model ? `R2 にあります（${Math.round(config.model.bytes / 1e6)}MB）` : "R2 にありません");
    return config;
  } catch (e) { report.server = { error:errorText(e) }; row("サーバー", errorText(e), false); return null; }
}
async function precise(config) {
  if (!config?.model) { row("高精度の追跡", "モデルが R2 にないため、試せません", false); return; }
  try {
    const started = performance.now(), engine = await MaskEngine.create(config.model, { onProgress:p => say(`高精度のモデルを読み込んでいます（${Math.round(p * 100)}%）。`) }), ready = Math.round(performance.now() - started);
    say("高精度の追跡を試しています（8 秒）。");
    const raw = [], original = engine.tracker.trackForVideo.bind(engine.tracker);
    let done = 0;
    engine.tracker.trackForVideo = async (...a) => { const r = await original(...a); done++; if (raw.length < 2) raw.push(r.objects.map(o => ({ id:o.id, score:o.score, iou:o.iouPrediction, box:o.boundingBox }))); return r; };
    const tracks = new Tracks();
    tracks.useMask(engine);
    const r = await track(tracks, 8);
    report.preciseTracking = { ...r, readyMs:ready, engine:tracks.engine, trackedPerSecond:Math.round(done / 8), msPerFrame:Math.round(engine.ms), sample:raw };
    row("高精度の追跡（3 体）", tracks.engine === "mask" ? `1 秒に ${report.preciseTracking.trackedPerSecond} コマ、重なり ${Math.round(r.overlap * 100)}%、準備 ${(ready / 1000).toFixed(1)} 秒` : "途中で止まったため、標準の追跡に切り替わりました", tracks.engine === "mask" && done / 8 >= 8);
    engine.close();
  } catch (e) { report.preciseTracking = { error:String(e?.message ?? e).slice(0, 300) }; row("高精度の追跡", "使えませんでした: " + String(e?.message ?? e).slice(0, 120), false); }
}
async function run(withModel) {
  $("run").disabled = $("runModel").disabled = true;
  $("rows").replaceChildren(); $("report").hidden = true;
  try { await features(); await standard(); if (report.camera) await camera(); const config = await server(); if (withModel) await precise(config); }
  catch (e) { report.failure = String(e?.message ?? e).slice(0, 300); row("途中で止まりました", report.failure, false); }
  finish();
  $("run").disabled = $("runModel").disabled = false;
}
$("run").onclick = () => void run(false);
$("runModel").onclick = () => void run(true);
$("copy").onclick = async () => { try { await navigator.clipboard.writeText($("json").value); $("copy").textContent = "コピーしました"; } catch { $("json").select(); $("copy").textContent = "選択しました。コピーしてください"; } };
