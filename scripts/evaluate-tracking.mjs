// 標準の追跡を、公開の評価用動画と正解の枠で測る。係数（public/js/tracker/flow.js の TUNE）を変えたときに使う。
//   node scripts/evaluate-tracking.mjs <opencv_extra の testdata/cv/tracking フォルダ>
// ffmpeg が必要。動画は https://github.com/opencv/opencv_extra の testdata/cv/tracking にある。
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { iou } from "../public/js/board.js";
import { FlowTracker } from "../public/js/tracker/flow.js";
import { Frame, trackSize } from "../public/js/tracker/frame.js";

const root = process.argv[2];
if (!root || !existsSync(root)) { console.error("評価用動画のフォルダを指定してください。"); process.exit(1); }
// david は、正解の枠が 300 コマ目から始まる
for (const [name, W, H, from] of [["david", 320, 240, 300], ["dudek", 720, 480, 0], ["faceocc2", 320, 240, 0]]) {
  const [w, h] = trackSize(W, H), size = w * h * 4, video = [join(root, name, "data", name + ".webm"), join(root, name, name + ".webm")].find(existsSync);
  const raw = spawnSync("ffmpeg", ["-v", "error", "-i", video, "-vf", `scale=${w}:${h}:flags=area`, "-f", "rawvideo", "-pix_fmt", "rgba", "-"], { maxBuffer:2 ** 31 - 1 }).stdout;
  const truth = readFileSync(join(root, name, "gt.txt"), "utf8").trim().split("\n").map(l => { const [x, y, a, b] = l.split(/[,\s]+/).map(Number); return { x:x * w / W, y:y * h / H, w:a * w / W, h:b * h / H }; });
  for (const every of [1, 2]) {
    const tracker = new FlowTracker(), scores = [];
    let ms = 0;
    for (let i = 0; i < truth.length && (from + i + 1) * size <= raw.length; i += every) {
      const started = performance.now(), frame = new Frame(raw.subarray((from + i) * size, (from + i + 1) * size), w, h, i * 40);
      if (i === 0) tracker.add(1, truth[0], frame);
      tracker.update(frame);
      ms += performance.now() - started;
      const [r] = tracker.results();
      scores.push(r.lost ? 0 : iou(r.box, truth[i]));
    }
    const n = scores.length;
    console.log(`${name.padEnd(9)} 1 秒 ${25 / every} コマ  平均の重なり ${(scores.reduce((a, b) => a + b, 0) / n).toFixed(2)}  半分以上重なった割合 ${Math.round(scores.filter(s => s > 0.5).length / n * 100)}%  1 コマ ${(ms / n).toFixed(1)}ms`);
  }
}
