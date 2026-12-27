// 撮影。判定に使ったのと同じ瞬間の画像に、確定した値のメーターを描き込む。
import { DIGITS, Hud, INK, METER_DONE, TEXT } from "./hud.js";
import { valueOf } from "../shared/reading.js";

const LONG = 1600, THUMB = 480;
export function makeCanvas(w, h) { const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }
const toJpeg = (canvas, quality) => new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error("画像を作れませんでした。")), "image/jpeg", quality));

/** 映像のいまの 1 枚を、向きを変えずに写し取る */
export function grabStill(source, width, height, long = LONG) {
  const k = Math.min(1, long / Math.max(width, height)), c = makeCanvas(width * k, height * k);
  c.getContext("2d").drawImage(source, 0, 0, c.width, c.height);
  return c;
}
export async function analysisImage(still, side = 1152) {
  const k = Math.min(1, side / Math.max(still.width, still.height));
  const c = k < 1 ? grabStill(still, still.width, still.height, side) : still;
  return c.toDataURL("image/jpeg", 0.8);
}

/** 相手のまわりを正方形に切り抜く。画面から消えた相手の札に添える */
export function cropSubject(still, box, side = 240) {
  const w = box.w * still.width, h = box.h * still.height, size = Math.min(still.width, still.height, Math.max(w, Math.min(h, w * 1.5)) * 1.16), limit = (v, max) => Math.min(Math.max(0, v), max);
  // 縦に長い相手は、顔のある上のほうを残す
  const x = limit((box.x + box.w / 2) * still.width - size / 2, still.width - size), y = limit(box.y * still.height + (h > size ? -size * 0.05 : (h - size) / 2), still.height - size), c = makeCanvas(side, side);
  c.getContext("2d").drawImage(still, x, y, size, size, 0, 0, side, side);
  return c;
}

/** 写真の下に付ける記録票。日時と「ツヨサ計」の名を入れる */
function drawSlip(ctx, w, y, h, at, lang) {
  ctx.fillStyle = INK.enamel; ctx.fillRect(0, y, w, h);
  ctx.fillStyle = INK.navy; ctx.fillRect(0, y, w, Math.max(1, h * 0.05));
  const step = h * 0.2;
  ctx.fillStyle = "rgba(15,35,80,.55)";
  for (let x = step, i = 1; x < w; x += step, i++) ctx.fillRect(x, y + h * 0.05, Math.max(1, h * 0.022), h * (i % 5 ? 0.09 : 0.17));
  const base = y + h * 0.73;
  ctx.textBaseline = "alphabetic"; ctx.fillStyle = INK.navy; ctx.textAlign = "left";
  ctx.font = `900 ${h * 0.4}px ${TEXT}, sans-serif`; const brand = lang === "en" ? "Tsuyosa Meter" : "ツヨサ計"; ctx.fillText(brand, h * 0.42, base);
  const d = new Date(at), two = n => String(n).padStart(2, "0");
  ctx.textAlign = "right"; ctx.font = `600 ${h * 0.44}px ${DIGITS}, ${TEXT}, sans-serif`;
  const stamp = `${d.getFullYear()}.${two(d.getMonth() + 1)}.${two(d.getDate())}  ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
  ctx.fillText(stamp, w - h * 0.42, base);
}

/**
 * @param {{still:HTMLCanvasElement, meters:{id:string, box:object, reading:object, change:string}[], lang:string, at:number, seal?:boolean}} shot
 * @returns {Promise<{image:Blob, thumb:Blob, width:number, height:number}>}
 */
export async function composePhoto({ still, meters, lang, at, seal = true }) {
  const { width:w, height:h } = still, slip = Math.round(Math.max(30, Math.min(w, h) * 0.066)), c = makeCanvas(w, h + slip), ctx = c.getContext("2d");
  ctx.drawImage(still, 0, 0);
  const area = { x:0, y:0, w, h }, now = 100_000, shownAt = now - METER_DONE - 1000;
  new Hud(ctx).drawMeters({ now, area, view:area, meters:meters.map((m, i) => ({ ...m, lang, from:m.reading.previous ? valueOf(m.reading.previous) ?? 0 : 0, shownAt, sealAt:seal ? shownAt : null, phase:i })) });
  drawSlip(ctx, w, h, slip, at, lang);
  const small = grabStill(c, c.width, c.height, THUMB);
  const [image, thumb] = await Promise.all([toJpeg(c, 0.88), toJpeg(small, 0.8)]);
  return { image, thumb, width:c.width, height:c.height };
}
