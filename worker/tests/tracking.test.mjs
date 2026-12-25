import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { iou } from "../../public/js/board.js";
import { Frame, trackSize } from "../../public/js/tracker/frame.js";
import { frameBox, Smooth } from "../../public/js/tracker/geometry.js";
import { Tracks } from "../../public/js/tracks.js";

const W = 320, H = 184;
function noise(seed, w, h, scale, base, range) {
  const gw = Math.ceil(w / scale) + 2, gh = Math.ceil(h / scale) + 2, g = new Float32Array(gw * gh * 3);
  let s = seed;
  for (let i = 0; i < g.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; g[i] = s / 0x7fffffff; }
  const out = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
    const fx = x / scale, fy = y / scale, ix = fx | 0, iy = fy | 0, u = fx - ix, v = fy - iy, at = (a, b) => g[(b * gw + a) * 3 + c];
    out[(y * w + x) * 3 + c] = base[c] + range * ((at(ix, iy) * (1 - u) + at(ix + 1, iy) * u) * (1 - v) + (at(ix, iy + 1) * (1 - u) + at(ix + 1, iy + 1) * u) * v - 0.5);
  }
  return { w, h, data:out };
}
const wall = noise(3, 420, 260, 9, [120, 118, 110], 120), other = noise(77, 420, 260, 34, [40, 52, 70], 130);
const white = { w:420, h:260, data:new Uint8Array(420 * 260 * 3).fill(250) }, show = noise(51, 100, 62, 8, [60, 120, 90], 110), next = noise(90, 100, 62, 14, [180, 160, 200], 140);
const toy = noise(12, 60, 90, 7, [190, 90, 70], 170), toy2 = noise(31, 50, 60, 6, [70, 150, 100], 170);
/** 模様のある物を、模様のある背景の上で動かす */
function render(time, things, { background = wall, pan = 0 } = {}) {
  const rgba = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const s = (Math.min(259, y + 30) * 420 + Math.min(419, Math.max(0, Math.round(x + 40 + pan)))) * 3, d = (y * W + x) * 4;
    rgba[d] = background.data[s]; rgba[d + 1] = background.data[s + 1]; rgba[d + 2] = background.data[s + 2]; rgba[d + 3] = 255;
  }
  // seen は、右側から隠れていくときに見えている割合
  for (const { sprite, x, y, w, h, seen = 1 } of things) for (let j = Math.max(0, Math.ceil(y)); j < Math.min(H, y + h); j++) for (let i = Math.max(0, Math.ceil(x)); i < Math.min(W, x + w * seen); i++) {
    const s = (Math.min(sprite.h - 1, ((j - y) / h * sprite.h) | 0) * sprite.w + Math.min(sprite.w - 1, ((i - x) / w * sprite.w) | 0)) * 3, d = (j * W + i) * 4;
    rgba[d] = sprite.data[s]; rgba[d + 1] = sprite.data[s + 1]; rgba[d + 2] = sprite.data[s + 2];
  }
  return new Frame(rgba, W, H, time);
}
const unit = t => ({ x:t.x / W, y:t.y / H, w:t.w / W, h:t.h / H });
const walk = t => ({ sprite:toy, x:70 + 60 * Math.sin(t / 900), y:40 + 12 * Math.sin(t / 500), w:60 * (1 + 0.15 * Math.sin(t / 1500)), h:90 * (1 + 0.15 * Math.sin(t / 1500)) });

describe("追跡", () => {
  test("撮ったあと 2 秒動いていても、早送りで追いつき、そのまま付いていく", async () => {
    const tracks = new Tracks();
    let t = 0;
    for (; t < 2000; t += 33) tracks.push(render(t, [walk(t)]), { pin:t === 0 });
    const joined = tracks.anchor("a", unit(walk(0)), 0);
    for (let i = 0; i < 3; i++, t += 33) { tracks.push(render(t, [walk(t)])); await new Promise(r => setTimeout(r, 2)); }
    assert.equal(await joined, true);
    let worst = 1;
    for (; t < 6000; t += 33) { tracks.push(render(t, [walk(t)])); worst = Math.min(worst, iou(tracks.view()[0].box, unit(walk(t)))); }
    assert.ok(worst > 0.6, "重なりの最小 " + worst);
  });
  test("カメラを振っても、2 体を取り違えない", async () => {
    const tracks = new Tracks(), a = t => ({ ...walk(t), x:30 + t * 0.012 }), b = t => ({ sprite:toy2, x:230 - t * 0.012, y:70, w:50, h:60 });
    const frame = t => render(t, [a(t), b(t)], { pan:t * 0.015 });
    tracks.push(frame(0), { pin:true });
    await Promise.all([tracks.anchor("a", unit(a(0)), 0), tracks.anchor("b", unit(b(0)), 0)]);
    for (let t = 33; t < 4000; t += 33) tracks.push(frame(t));
    const view = Object.fromEntries(tracks.view().map(v => [v.id, v.box]));
    assert.ok(iou(view.a, unit(a(3993))) > 0.6 && iou(view.b, unit(b(3993))) > 0.6);
  });
  test("隠れてすぐ戻れば見つけ直し、いなくなれば知らせて消す", async () => {
    const gone = [], tracks = new Tracks({ onLeave:id => gone.push(id) });
    tracks.push(render(0, [walk(0)]), { pin:true });
    await tracks.anchor("a", unit(walk(0)), 0);
    let t = 33;
    for (; t < 1000; t += 33) tracks.push(render(t, [walk(t)]));
    for (let seen = 1; seen > 0; seen -= 0.08, t += 33) tracks.push(render(t, [{ ...walk(1000), seen }]));
    for (; t < 2000; t += 33) tracks.push(render(t, []));
    assert.equal(tracks.view()[0].lost, true);
    const back = { ...walk(0), x:200, y:60 };
    for (; t < 3000; t += 33) tracks.push(render(t, [back]));
    assert.equal(tracks.view()[0]?.lost, false);
    assert.ok(iou(tracks.view()[0].box, unit(back)) > 0.5);
    for (; t < 6500; t += 33) tracks.push(render(t, []));
    assert.deepEqual([gone, tracks.size], [["a"], 0]);
  });
  test("場面が切り替わったら、すぐに消して早送りもやめる", async () => {
    const gone = [], back = [], tracks = new Tracks({ onLeave:id => gone.push(id), onReturn:id => back.push(id) });
    tracks.push(render(0, [walk(0)]), { pin:true });
    await tracks.anchor("a", unit(walk(0)), 0);
    for (let t = 33; t < 600; t += 33) tracks.push(render(t, [walk(t)]));
    assert.deepEqual(gone, []);
    tracks.push(render(633, [], { background:other }));
    assert.deepEqual([gone, tracks.size], [["a"], 0]);
    assert.equal(await tracks.anchor("a", unit(walk(0)), 0), false);
    for (let t = 666; t < 2000; t += 33) tracks.push(render(t, [], { background:other }));
    assert.deepEqual([back, tracks.size], [[], 0]);
  });
  test("画面が一瞬光っただけなら、測り直さずに同じ相手へ戻す", async () => {
    const gone = [], back = [], tracks = new Tracks({ onLeave:id => gone.push(id), onReturn:id => back.push(id) });
    tracks.push(render(0, [walk(0)]), { pin:true });
    await tracks.anchor("a", unit(walk(0)), 0);
    let t = 33;
    for (; t < 600; t += 33) tracks.push(render(t, [walk(t)]));
    for (; t < 750; t += 33) tracks.push(render(t, [], { background:white }));
    assert.deepEqual([gone, back, tracks.size], [["a"], [], 0]);
    for (; t < 1500; t += 33) tracks.push(render(t, [walk(t)]));
    assert.deepEqual([gone, back, tracks.size], [["a"], ["a"], 1]);
    assert.ok(iou(tracks.view()[0].box, unit(walk(t - 33))) > 0.6);
  });
  test("1 コマで大きく動いても、すぐに見つけ直す", async () => {
    const tracks = new Tracks(), at = t => ({ ...walk(0), x:40 + (t > 900 ? 62 : 0), y:50 });
    tracks.push(render(0, [at(0)]), { pin:true });
    await tracks.anchor("a", unit(at(0)), 0);
    let t = 33;
    for (; t < 1000; t += 33) tracks.push(render(t, [at(t)]));
    assert.ok(iou(tracks.view()[0]?.box ?? { x:0, y:0, w:0, h:0 }, unit(at(999))) > 0.6);
  });
  test("部屋の中のテレビだけが切り替わったら、そこの相手だけをすぐに消す", async () => {
    const gone = [], tracks = new Tracks({ onLeave:id => gone.push(id) }), tv = sprite => ({ sprite, x:205, y:24, w:100, h:62 }), hero = { sprite:toy2, x:235, y:30, w:36, h:50 };
    const frame = (t, on) => render(t, [{ ...walk(t), x:30 + 20 * Math.sin(t / 900) }, tv(on ? show : next), ...(on ? [hero] : [])]);
    tracks.push(frame(0, true), { pin:true });
    await Promise.all([tracks.anchor("person", unit({ ...walk(0), x:30 }), 0), tracks.anchor("hero", unit(hero), 0)]);
    let t = 33;
    for (; t < 1200; t += 33) tracks.push(frame(t, true));
    assert.deepEqual([gone, tracks.size], [[], 2]);
    tracks.push(frame(t, false));
    assert.deepEqual([gone, tracks.view().map(v => v.id)], [["hero"], ["person"]]);
    for (t += 33; t < 3000; t += 33) tracks.push(frame(t, false));
    assert.ok(iou(tracks.view()[0].box, unit({ ...walk(t - 33), x:30 + 20 * Math.sin((t - 33) / 900) })) > 0.6);
  });
  test("高精度エンジンが途中で壊れても、標準のエンジンで続ける", async () => {
    const why = [], tracks = new Tracks({ onFallback:r => why.push(r) });
    tracks.push(render(0, [walk(0)]), { pin:true });
    await tracks.anchor("a", unit(walk(0)), 0);
    const calls = [];
    tracks.useMask({ kind:"mask", add:(...a) => calls.push(["add", ...a]), remove() {}, clear() {}, close:() => calls.push(["close"]), results:() => [], update:async () => { throw new Error("device lost"); } });
    assert.equal(tracks.engine, "mask");
    tracks.push(render(33, [walk(33)]), { source:{} });
    await new Promise(r => setTimeout(r, 5));
    assert.equal(tracks.engine, "flow");
    for (let t = 66; t < 1500; t += 33) tracks.push(render(t, [walk(t)]));
    assert.ok(iou(tracks.view()[0].box, unit(walk(1485))) > 0.6);
    assert.deepEqual([calls.map(c => c[0]), why], [["add", "close"], ["broken"]]);
    // 重すぎる端末でも、標準のエンジンに戻る
    let done = 0;
    const slow = { kind:"mask", count:41, ms:200, add() {}, remove() {}, clear() {}, close() {}, results:() => [], update:async () => { done++; return true; } };
    tracks.useMask(slow);
    tracks.push(render(1518, [walk(1518)]), { source:{} });
    await new Promise(r => setTimeout(r, 5));
    assert.deepEqual([done, tracks.engine, why.at(-1)], [1, "flow", "slow"]);
  });
  test("寸法と枠の単位", () => {
    assert.deepEqual(trackSize(1280, 720), [320, 184]);
    assert.deepEqual(trackSize(720, 1280), [184, 320]);
    const near = (a, b) => Object.keys(b).every(k => Math.abs(a[k] - b[k]) < 1e-9);
    assert.ok(near(frameBox({ left:0.1, top:0.2, right:0.5, bottom:0.9 }, { width:100, height:50 }), { x:0.1, y:0.2, w:0.4, h:0.7 }));
    assert.ok(near(frameBox({ left:10, top:10, right:50, bottom:45 }, { videoWidth:100, videoHeight:50 }), { x:0.1, y:0.2, w:0.4, h:0.7 }));
    assert.equal(frameBox({ left:0.5, top:0.5, right:0.5, bottom:0.5 }, { width:1, height:1 }), null);
    const s = new Smooth(); s.next(0, 0);
    for (let i = 0; i < 60; i++) s.next(1, 1 / 30);
    assert.ok(Math.abs(s.value - 1) < 0.02);
  });
});
