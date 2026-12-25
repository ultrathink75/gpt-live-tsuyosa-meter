// カメラ・マイク・画面の取得。

/** 中止や時間切れのあとに届いた入力も、必ず止める */
export function acquire(open, ms, message) {
  return new Promise((resolve, reject) => {
    let waiting = true;
    const timer = setTimeout(() => { waiting = false; reject(new Error(message)); }, ms);
    Promise.resolve().then(open).then(stream => {
      if (!waiting) { stream.getTracks().forEach(t => t.stop()); return; }
      clearTimeout(timer); resolve(stream);
    }, e => { clearTimeout(timer); if (waiting) reject(e); });
  });
}

export const micConstraints = id => ({ echoCancellation:true, noiseSuppression:true, autoGainControl:true, ...(id ? { deviceId:{ exact:id } } : {}) });
/** 縦横比の違う窓に、すきまなく映したときに隠れる割合 */
export const hiddenPart = (shape, video) => 1 - Math.min(shape / video, video / shape);
/** これより多く隠れるなら、端を切らずに全体を見せる。画面に見えない相手を測ってしまわないため */
export const HIDDEN_MAX = 0.12;

/** @param {number} shape 映像を見せる窓の縦横比（幅÷高さ） */
export function cameraConstraints(source, shape) {
  const tall = matchMedia("(orientation: portrait)").matches, id = /^device:(.+)$/.exec(source)?.[1], usual = tall ? 9 / 16 : 16 / 9;
  // スマホでは、画面の向きに合わせて頼む。縦持ちでは、多くの端末が自分で回転させて返す。
  // タブレットや PC では窓の形が大きく違うので、窓に合わせた縦横比で頼む
  const size = hiddenPart(shape, usual) <= HIDDEN_MAX ? { width:{ ideal:tall ? 720 : 1280 }, height:{ ideal:tall ? 1280 : 720 } }
    : { [shape < 1 ? "width" : "height"]:{ ideal:720 }, aspectRatio:{ ideal:+Math.min(16 / 9, Math.max(9 / 16, shape)).toFixed(3) } };
  return { ...(id ? { deviceId:{ exact:id } } : { facingMode:{ ideal:source === "user" ? "user" : "environment" } }), ...size, frameRate:{ ideal:30, max:30 } };
}
export const openCamera = (source, shape) => acquire(() => navigator.mediaDevices.getUserMedia({ video:cameraConstraints(source, shape) }), 45_000, "カメラを起動できませんでした。端末の設定で使用を許可してください。");
export const openMic = id => acquire(() => navigator.mediaDevices.getUserMedia({ audio:micConstraints(id) }), 45_000, "マイクを使えませんでした。端末の設定で使用を許可してください。");
/** カメラとマイクを 1 回の許可で取る */
export const openBoth = (source, mic, shape) => acquire(() => navigator.mediaDevices.getUserMedia({ video:cameraConstraints(source, shape), audio:micConstraints(mic) }), 60_000, "カメラとマイクを起動できませんでした。端末の設定で使用を許可してください。");
export const canShareScreen = () => !!navigator.mediaDevices?.getDisplayMedia;
// このページ自身は選択肢から外す（映り込みが無限に続くため）。共有したまま、別のタブへ切り替えられる
export const openScreen = () => acquire(() => navigator.mediaDevices.getDisplayMedia({ video:{ frameRate:{ ideal:30 } }, audio:false, selfBrowserSurface:"exclude", surfaceSwitching:"include" }), 120_000, "画面を選ばなかったので、中止しました。");

export async function listDevices() {
  const list = await navigator.mediaDevices?.enumerateDevices().catch(() => []) ?? [];
  const named = kind => list.filter(d => d.kind === kind && d.deviceId && d.label && !["default", "communications"].includes(d.deviceId)).map(d => ({ id:d.deviceId, label:d.label }));
  return { cameras:named("videoinput"), mics:named("audioinput") };
}

/** 画面を消さない。別の画面へ移って戻ったら、取り直す */
export class WakeLock {
  constructor() { this.wanted = false; document.addEventListener("visibilitychange", () => { if (this.wanted && !document.hidden) void this.#take(); }); }
  async #take() { if (this.lock || !navigator.wakeLock) return; try { const lock = await navigator.wakeLock.request("screen"); if (!this.wanted) return void lock.release(); this.lock = lock; lock.addEventListener("release", () => { this.lock = null; }); } catch { /* 省電力中などは取れない */ } }
  set(on) { this.wanted = on; if (on) void this.#take(); else { this.lock?.release().catch(() => {}); this.lock = null; } }
}
