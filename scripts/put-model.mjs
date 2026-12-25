// 高精度な追跡（MediaPipe MaskTracker）のモデルを取得し、内容を確かめてから R2 に置く。
//   npm run model            取得して R2 に置く
//   npm run model -- --light 軽いモデル（スマホで重いとき）
//   npm run model -- --get   取得と確認だけ
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readConfig, worker } from "./config.mjs";

const REPO = "https://huggingface.co/litert-community/MediaPipe-MaskTracker-EdgeTAM";
const MODELS = {
  standard:{ file:"edgetam_S512_m2_fp16.task", sha256:"7db57811cc546e85f6437bf84f99b32ed9d01da563e202fd9148124246aa8c5e" },
  light:{ file:"edgetam_S256_m2_fp16.task", sha256:"96d3b494082c7a36940cab7bbd49f0a65b02969489bdf65b35bd0efcd0a8ed6a" },
};
const { file, sha256 } = MODELS[process.argv.includes("--light") ? "light" : "standard"], folder = join(worker, ".models"), path = join(folder, file);
const digest = data => createHash("sha256").update(data).digest("hex"), stop = text => { console.error(text); process.exit(1); };

if (!existsSync(path) || digest(readFileSync(path)) !== sha256) {
  console.log(`${file} を取得しています（約 36MB）。`);
  const res = await fetch(`${REPO}/resolve/main/${file}`).catch(e => stop("取得できませんでした: " + e.message));
  if (!res.ok) stop(`取得できませんでした（HTTP ${res.status}）。${REPO} をブラウザで開き、${file} を ${folder} に置いてから、もう一度実行してください。`);
  const data = Buffer.from(await res.arrayBuffer());
  if (digest(data) !== sha256) stop("取得した内容が、確認済みのモデルと一致しません。配布元で新しい版に変わった可能性があります。docs/tracking.md を見てください。");
  mkdirSync(folder, { recursive:true });
  writeFileSync(path, data);
}
console.log("モデルの内容を確認しました。");
if (process.argv.includes("--get")) process.exit(0);

const bucket = readConfig()?.r2_buckets?.find(b => b.binding === "BUCKET")?.bucket_name;
if (!bucket) stop("wrangler.local.jsonc に R2（BUCKET）の設定がありません。DEPLOY.md の手順 2 を確かめてください。");
const run = spawnSync(process.execPath, [join(worker, "node_modules/wrangler/bin/wrangler.js"), "r2", "object", "put", `${bucket}/models/mask-tracker.task`, "--file", path, "--content-type", "application/octet-stream", "--remote", "-c", "wrangler.local.jsonc"], { cwd:worker, stdio:"inherit" });
process.exit(run.status ?? 1);
