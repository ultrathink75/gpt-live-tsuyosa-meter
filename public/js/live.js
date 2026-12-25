// GPT-Live-1.2 との接続。音声と映像を WebRTC で送り、知らせ（イベント）をやり取りする。
// 計測のことは何も知らない。別の用途の画面からも、このまま使えるようにしてある。
import { api, errorText } from "./api.js";
import { Emitter } from "./emitter.js";
import { UsageLog } from "./usage.js";

const TRIES = 5, WINDOW = 90_000;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const temporary = e => e?.retry || e?.name === "TypeError" || e?.name === "TimeoutError" || e?.status >= 500;

function preferH264(transceiver) {
  const codecs = globalThis.RTCRtpSender?.getCapabilities?.("video")?.codecs ?? [], h264 = codecs.filter(c => /h264/i.test(c.mimeType));
  if (!h264.length || !transceiver.setCodecPreferences) return;
  try { transceiver.setCodecPreferences([...h264, ...codecs.filter(c => !/h264/i.test(c.mimeType))]); } catch { /* 順番を変えられなければ既定のまま */ }
}
function gathered(pc) {
  return new Promise((resolve, reject) => {
    const found = () => /a=candidate/.test(pc.localDescription?.sdp ?? "");
    const finish = () => { clearTimeout(soon); clearTimeout(late); pc.removeEventListener("icegatheringstatechange", check); };
    const check = () => { if (pc.iceGatheringState === "complete") { finish(); resolve(); } };
    const soon = setTimeout(() => { if (found()) { finish(); resolve(); } }, 3000), late = setTimeout(() => { finish(); found() ? resolve() : reject(Object.assign(new Error("接続の準備に時間がかかりすぎました。"), { retry:true })); }, 10_000);
    pc.addEventListener("icegatheringstatechange", check);
    check();
  });
}

/**
 * 出来事: state {state, message, tries} / delegation {id} / transcript {who, text, start, end} / audio {stream}
 *         limits {…} / notice {message} / ended {reason, message, error}
 */
export class Live extends Emitter {
  constructor({ usagePost = (json, keepalive) => api("/api/usage", { json, keepalive, timeout:10_000 }) } = {}) {
    super();
    this.state = "idle";
    this.attempt = 0;
    this.usage = new UsageLog({ post:usagePost, onLimits:l => this.emit("limits", l), onEnded:reason => this.#stoppedByServer(reason) });
  }
  get live() { return this.state === "live"; }
  #set(state, message = "", extra = {}) { this.state = state; this.emit("state", { state, message, ...extra }); }

  /** @param {{mic:MediaStreamTrack, video?:MediaStreamTrack|null, options:object, takeover?:boolean}} input */
  async open({ mic, video = null, options, takeover = false }) {
    Object.assign(this, { mic, video, options, tries:0, retryUntil:0, previous:null, everLive:false });
    await this.#connect({ takeover });
  }

  async #connect({ takeover = false } = {}) {
    const my = ++this.attempt, stale = () => my !== this.attempt, reconnect = this.everLive;
    this.#set(reconnect ? "reconnecting" : "connecting", "", { tries:this.tries });
    try {
      const pc = this.pc = new RTCPeerConnection();
      pc.addTrack(this.mic, new MediaStream([this.mic]));
      const picture = this.picture = pc.addTransceiver("video", { direction:"sendonly" });
      preferH264(picture);
      const channel = this.channel = pc.createDataChannel("oai-events");
      this.#wire(pc, channel, stale);
      await pc.setLocalDescription(await pc.createOffer());
      await gathered(pc);
      if (stale()) return;
      const requestId = crypto.randomUUID();
      const answer = await this.#request({ requestId, sdp:pc.localDescription.sdp, takeover, previous:this.previous ?? undefined, options:{ ...this.options, reconnect } }, stale);
      if (stale()) { void api("/api/usage", { json:{ rid:requestId, seconds:0, ended:true, reason:"abandoned" } }).catch(() => {}); return; }
      this.previous = null;
      this.usage.begin(requestId);
      this.emit("limits", answer.limits);
      this.startTimer = setTimeout(() => { if (!stale() && !this.live) this.#lost(Object.assign(new Error("時間内につながりませんでした。"), { retry:true })); }, 25_000);
      await pc.setRemoteDescription({ type:"answer", sdp:answer.transport.sdp });
    } catch (e) {
      if (!stale()) this.#lost(e);
    }
  }
  async #request(body, stale) {
    try { return await api("/api/session", { json:body, timeout:24_000 }); }
    catch (e) {
      if (stale() || (e.status && e.status < 500) || e.status === 503) throw e;
      // 会話はできたのに応答だけが届かなかった場合に備え、作り直さずに同じ応答を取り直す
      for (const wait of [300, 900, 1800]) {
        await sleep(wait);
        if (stale()) throw e;
        const again = await api("/api/recover", { json:{ rid:body.requestId }, timeout:4000 }).catch(() => null);
        if (again) return again;
      }
      throw e;
    }
  }
  #wire(pc, channel, stale) {
    pc.addEventListener("track", e => { if (!stale() && e.track.kind === "audio") this.emit("audio", { stream:new MediaStream([e.track]) }); });
    let quiet;
    pc.addEventListener("connectionstatechange", () => {
      if (stale()) return;
      clearTimeout(quiet);
      if (pc.connectionState === "failed") this.#lost();
      else if (pc.connectionState === "disconnected") quiet = setTimeout(() => { if (!stale() && pc.connectionState === "disconnected") this.#lost(); }, 5000);
    });
    channel.addEventListener("message", ({ data }) => { if (stale()) return; let ev; try { ev = JSON.parse(data); } catch { return; } this.#receive(ev); });
    channel.addEventListener("close", () => { if (!stale()) this.state === "closing" ? this.#finish("close_unconfirmed") : this.#lost(); });
  }

  #receive(ev) {
    switch (ev.type) {
      case "session.started":
        if (this.live) return;
        clearTimeout(this.startTimer);
        Object.assign(this, { everLive:true, tries:0, retryUntil:0 });
        this.state = "live";
        void this.replaceVideo(this.video);
        this.#set("live");
        break;
      case "session.delegation.created": {
        const id = ev.delegation?.id ?? ev.delegation_id;
        if (!id || (ev.delegation?.target && ev.delegation.target !== "client")) return;
        // 空の thinking をすぐ返すと、「確認します」のような自動の相づちが止まる
        this.send({ type:"session.thinking.append", delegation_id:id, content:"" });
        this.emit("delegation", { id });
        break;
      }
      case "session.input_transcript.delta": this.emit("transcript", { who:"you", text:String(ev.delta ?? ""), start:ev.start_ms, end:ev.end_ms }); break;
      case "session.output_transcript.delta": this.emit("transcript", { who:"ai", text:String(ev.delta ?? ""), start:ev.start_ms, end:ev.end_ms }); break;
      case "session.usage.updated": this.usage.update(ev.usage?.seconds); this.emit("seconds", { seconds:this.usage.seconds }); break;
      case "session.closed":
        // OpenAI の側で通信が切れた場合は、つなぎ直す
        if (this.live && ["connection_lost", "remote_hangup"].includes(ev.reason)) return this.#lost();
        this.closedSeconds = ev.usage?.seconds;
        this.#finish(this.state === "closing" ? "user" : ev.reason ?? "closed", { confirmed:Number.isFinite(ev.usage?.seconds) });
        break;
      case "error": {
        // 文面には会話の一部が含まれることがあるので、分類だけを使う
        const code = ev.error?.code ?? ev.code ?? "", type = ev.error?.type ?? "";
        if (!this.live && this.state !== "closing") return this.#lost(Object.assign(new Error("GPT-Live が接続を断りました。モデルとプロジェクトの設定を確かめてください。"), { code }));
        if (/rate_limit/.test(code + type)) this.emit("notice", { message:"利用が集中しています。少し待つと、また計測できます。" });
        else if (/moderation|content|safety/.test(code + type)) this.emit("notice", { message:"安全のための判定で、声が途中で止まりました。計測は続けています。" });
        else if (/server_error/.test(code + type)) this.emit("notice", { message:"GPT-Live 側で問題が起きました。続くようなら、いったん終えて始め直してください。" });
        this.emit("trouble", { code:code || type || "unknown" });
      }
    }
  }

  send(event) {
    if (this.channel?.readyState !== "open") return false;
    try { this.channel.send(JSON.stringify({ event_id:crypto.randomUUID(), ...event })); return true; } catch { return false; }
  }
  /** 声に出してほしい結果。言い回しは GPT-Live が整える */
  say(content, delegation_id = null) { return this.send({ type:"session.commentary.append", delegation_id, content }); }
  /** 声に出さずに知っておいてほしいこと */
  think(content, delegation_id = null) { return this.send({ type:"session.thinking.append", delegation_id, content }); }
  /** ふるまいの指示 */
  instruct(content) { return this.send({ type:"session.instructions.append", delegation_id:null, content }); }

  /** 映像を差し替える。つながる前なら控えておき、つながったときに付ける */
  async replaceVideo(track) {
    this.video = track;
    const sender = this.picture?.sender;
    if (!sender || !this.live) return;
    try {
      await sender.replaceTrack(track);
      const p = sender.getParameters();
      // GPT-Live は映像を間引き、縮めて見る。送りすぎて音声を圧迫しないようにする
      if (track && p.encodings?.length) { p.encodings[0].maxBitrate = 1_500_000; p.encodings[0].maxFramerate = 15; await sender.setParameters(p); }
    } catch { /* 切り替えの途中で切れた場合は、つなぎ直しのあとにもう一度付ける */ }
  }
  replaceMic(track) { this.mic = track; const s = this.pc?.getSenders().find(s => s.track?.kind === "audio"); return s?.replaceTrack(track).catch(() => {}); }

  #drop() {
    clearTimeout(this.startTimer);
    const { pc, channel } = this;
    this.pc = this.channel = this.picture = null;
    this.attempt++;
    try { channel?.close(); } catch { /* 閉じている */ }
    try { pc?.close(); } catch { /* 閉じている */ }
  }
  /** 切れた、またはつながらなかった。一時的な失敗なら、間をあけてつなぎ直す */
  #lost(error = Object.assign(new Error("接続が切れました。"), { retry:true })) {
    if (this.state === "idle") return;
    if (this.state === "closing") return this.#finish("close_unconfirmed");
    const ended = this.usage.end({ reason:this.live ? "connection_lost" : "start_failed" });
    if (ended) this.previous = ended;
    this.#drop();
    const now = Date.now();
    if (this.everLive && !this.retryUntil) this.retryUntil = now + WINDOW;
    const canRetry = this.everLive && temporary(error) && this.options.autoReconnect !== false && this.tries < TRIES && now < this.retryUntil;
    if (!canRetry) { this.#set("idle"); this.emit("ended", { reason:this.everLive ? "lost" : "failed", message:errorText(error), error }); return; }
    this.tries++;
    this.#set("reconnecting", "", { tries:this.tries, max:TRIES });
    const my = this.attempt, wait = 1200 * 2 ** (this.tries - 1);
    const retry = () => { if (my !== this.attempt || this.state !== "reconnecting") return; if (navigator.onLine === false && Date.now() < this.retryUntil) { setTimeout(retry, 1000); return; } void this.#connect(); };
    setTimeout(retry, wait);
  }
  #stoppedByServer(reason) {
    if (this.state !== "live") return;
    this.stopReason = reason;
    this.close();
  }
  close() {
    if (this.state === "idle") return;
    if (this.state !== "live") { this.usage.end({ reason:"cancelled" }); this.#drop(); this.#set("idle"); this.emit("ended", { reason:"cancelled", message:"" }); return; }
    this.#set("closing");
    const my = this.attempt;
    // 最後の利用時間を受け取ってから閉じる。返事がなければ 8 秒で閉じる
    setTimeout(() => { if (my === this.attempt && this.state === "closing") this.#finish("close_unconfirmed"); }, 8000);
    if (!this.send({ type:"session.close" })) this.#finish("close_unconfirmed");
  }
  /** ページを離れるときの後始末。返事は待てない */
  abandon() { if (this.state === "idle") return; this.send({ type:"session.close" }); this.usage.end({ reason:"page_closed" }); this.#drop(); this.state = "idle"; }

  #finish(reason, { confirmed = false } = {}) {
    const why = this.stopReason ?? reason;
    this.stopReason = null;
    this.usage.end({ seconds:confirmed ? this.closedSeconds : undefined, confirmed, reason:why });
    this.#drop();
    this.#set("idle");
    const message = { daily_limit:"今日の利用時間の上限に達したので、計測を終えました。", replaced:"別の画面で計測を始めたので、こちらは終えました。", usage_unrecorded:"利用時間を記録できない状態が続いたので、計測を終えました。通信とログインを確かめてください。",
      expired:"会話の長さの上限に達したので、計測を終えました。もう一度始められます。", unreported:"画面が止まっているあいだに連絡が途絶えたので、計測を終えました。もう一度始められます。", content:"安全のための判定により、GPT-Live が会話を終えました。", timer:"終了タイマーの時刻になったので、計測を終えました。" }[why] ?? "";
    this.emit("ended", { reason:why, message });
  }
  closeWith(reason) { this.stopReason = reason; this.close(); }
}
