// 録画。映像にメーターと字幕を描き込み、マイク・相手の声・効果音を混ぜて 1 本の動画にする。
import { Hud, INK, TEXT } from "./hud.js";
import { makeCanvas } from "./photo.js";

const TYPES = ["video/mp4;codecs=avc1.42E01F,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
export const canRecord = () => typeof MediaRecorder === "function" && !!HTMLCanvasElement.prototype.captureStream;
export const recordingType = () => TYPES.find(t => { try { return MediaRecorder.isTypeSupported(t); } catch { return false; } }) ?? "";

/** 字幕。長いときは最後の 2 行だけを出す */
function drawCaptions(ctx, w, h, texts) {
  const size = Math.max(16, Math.min(w, h) * 0.036), step = size * 1.55, lines = [];
  ctx.font = `700 ${size}px ${TEXT}, sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  for (const text of texts) {
    const wrapped = [""];
    for (const c of text) { if (ctx.measureText(wrapped.at(-1) + c).width > w * 0.84) wrapped.push(""); wrapped[wrapped.length - 1] += c; }
    lines.push(...wrapped.slice(-2));
  }
  const shown = lines.slice(-3), width = Math.max(...shown.map(l => ctx.measureText(l).width)) + size * 1.3, height = shown.length * step + size * 0.5, y = h - height - size * 0.8;
  ctx.fillStyle = "rgba(15,35,80,.84)"; ctx.beginPath(); ctx.roundRect((w - width) / 2, y, width, height, size * 0.35); ctx.fill();
  ctx.fillStyle = "#fff";
  shown.forEach((l, i) => ctx.fillText(l, w / 2, y + size * 0.3 + step * (i + 0.5)));
}

export class Recorder {
  /**
   * @param {{context:AudioContext, audio:(MediaStream|AudioNode|null)[], frame:()=>({source:any, width:number, height:number, mirror:boolean, meters:object[], slips:object[], captions:string[], captionSpace:boolean, banner?:string}|null)}} input
   */
  constructor({ context, audio, frame }) {
    const first = frame(), k = Math.min(1, 1280 / Math.max(first.width, first.height)), even = n => Math.max(160, Math.round(n * k / 2) * 2);
    this.canvas = makeCanvas(even(first.width), even(first.height));
    const ctx = this.canvas.getContext("2d", { alpha:false }), hud = new Hud(ctx), { width:w, height:h } = this.canvas;
    this.paint = () => {
      const f = frame();
      ctx.fillStyle = INK.navy; ctx.fillRect(0, 0, w, h);
      if (!f) return;
      const s = Math.min(w / f.width, h / f.height), view = { w:f.width * s, h:f.height * s, mirror:f.mirror };
      view.x = (w - view.w) / 2; view.y = (h - view.h) / 2;
      ctx.save();
      if (f.mirror) { ctx.translate(w, 0); ctx.scale(-1, 1); }
      try { ctx.drawImage(f.source, view.x, view.y, view.w, view.h); } catch { /* 切り替え中のコマは飛ばす */ }
      ctx.restore();
      const top = hud.drawBanner({ area:{ x:0, y:0, w, h }, text:f.banner, scale:0.8 });
      hud.drawMeters({ now:performance.now(), area:{ x:0, y:0, w, h }, safe:{ x:0, y:top, w, h:h - top - (f.captionSpace ? Math.max(16, Math.min(w, h) * 0.036) * 4.5 : 0) }, view, meters:f.meters, slips:f.slips });
      if (f.captions.length) drawCaptions(ctx, w, h, f.captions);
    };
    this.paint();
    this.nodes = [];
    const stream = this.canvas.captureStream(30);
    if (context) {
      const mix = context.createMediaStreamDestination();
      for (const input of audio) if (input) { const node = input instanceof MediaStream ? context.createMediaStreamSource(input) : input; node.connect(mix); this.nodes.push([node, mix]); }
      stream.addTrack(mix.stream.getAudioTracks()[0]);
      this.mix = mix; this.context = context;
    }
    this.stream = stream;
    const type = recordingType(), chunks = [];
    this.recorder = new MediaRecorder(stream, { ...(type ? { mimeType:type } : {}), videoBitsPerSecond:4_000_000, audioBitsPerSecond:128_000 });
    this.recorder.addEventListener("dataavailable", e => { if (e.data.size) chunks.push(e.data); });
    this.done = new Promise((resolve, reject) => {
      this.recorder.addEventListener("stop", () => { this.#release(); chunks.length ? resolve(new Blob(chunks, { type:(this.recorder.mimeType || type || "video/webm").split(";")[0] })) : reject(new Error("録画のデータがありませんでした。")); });
      this.recorder.addEventListener("error", () => { this.#release(); reject(new Error("録画を続けられませんでした。")); });
    });
    this.done.catch(() => {});
    this.recorder.start(1000);
    this.startedAt = performance.now();
    // 画面の描画とは別に刻み、別のタブを見ているあいだも途切れにくくする
    this.timer = setInterval(this.paint, 1000 / 30);
  }
  get seconds() { return Math.floor((performance.now() - this.startedAt) / 1000); }
  addVoice(stream) { if (this.context && this.recorder.state === "recording") { const n = this.context.createMediaStreamSource(stream); n.connect(this.mix); this.nodes.push([n, this.mix]); } }
  stop() { if (this.recorder.state !== "inactive") this.recorder.stop(); return this.done; }
  #release() { clearInterval(this.timer); for (const [n, m] of this.nodes) try { n.disconnect(m); } catch { /* 切り離し済み */ } this.stream.getVideoTracks().forEach(t => t.stop()); }
}
