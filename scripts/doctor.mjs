// 設定の抜けや書き間違いを、デプロイの前後に確かめる。値そのものは表示しない。
//   npm run doctor                                   手元の設定だけ
//   npm run doctor -- https://<公開 URL>             ログインなしで開けないことも確かめる
import { existsSync } from "node:fs";
import { join } from "node:path";
import { readConfig, worker } from "./config.mjs";

let bad = 0;
const check = (ok, name, fix = "") => { console.log(`${ok ? "○" : "×"} ${name}${ok || !fix ? "" : "\n    → " + fix}`); if (!ok) bad++; };
const note = text => console.log("・ " + text);
const filled = v => typeof v === "string" && v.trim() !== "" && !/[<>]/.test(v);

const [major, minor] = process.versions.node.split(".").map(Number);
check(major > 22 || (major === 22 && minor >= 18), `Node.js ${process.versions.node}`, "22.18 以上を入れてください");
check(existsSync(join(worker, "node_modules/wrangler")), "必要な部品", "worker フォルダで npm ci を実行してください");
let config = null;
try { config = readConfig(); check(!!config, "worker/wrangler.local.jsonc", "cp -n wrangler.jsonc wrangler.local.jsonc で作ってください（DEPLOY.md の手順 1）"); }
catch (e) { check(false, "worker/wrangler.local.jsonc の書き方", "JSON として読めません: " + e.message); }

if (config) {
  check(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(config.name ?? ""), `Worker の名前 ${config.name}`, "英小文字・数字・ハイフンで 63 文字までにしてください");
  const d1 = config.d1_databases?.find(d => d.binding === "DB"), r2 = config.r2_buckets?.find(b => b.binding === "BUCKET"), oidc = config.federated_credentials?.find(f => f.binding === "OPENAI"), vars = config.vars ?? {};
  check(/^[0-9a-f-]{36}$/.test(d1?.database_id ?? ""), "D1 の database_id", "npx wrangler d1 create で出た ID を入れてください（手順 2）");
  if (r2) check(filled(r2.bucket_name), "R2 のバケット名"); else note("R2 の設定がないので、撮影した画像は端末だけに残ります");
  if (oidc) check(filled(oidc.identity_provider_id) && filled(oidc.service_account_id), "OpenAI の 2 つの ID", "<…> を手順 4 の値に置き換えてください。1 回目のデプロイなら、ブロックごとコメントアウトします");
  else note("OPENAI バインディングがありません。1 回目のデプロイ（Worker ID を調べるため）なら、このままで正しい状態です");
  check(/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(vars.ACCESS_TEAM_DOMAIN ?? ""), "ACCESS_TEAM_DOMAIN", "<チーム名>.cloudflareaccess.com の形で入れてください（手順 3）");
  check(/^[0-9a-f]{64}$/.test(vars.ACCESS_AUD ?? ""), "ACCESS_AUD", "Access のアプリの Application Audience (AUD) Tag を入れてください（手順 3）");
  for (const key of ["DAILY_MAX_MINUTES", "DAILY_MAX_SESSIONS", "DAILY_MAX_SCANS", "DAILY_MAX_CAPTURES"]) if (vars[key] === "0") note(`${key} が 0 なので、上限がありません`);
}

const url = process.argv[2];
if (url) {
  for (const path of ["/", "/api/config"]) {
    const res = await fetch(new URL(path, url), { redirect:"manual" }).catch(() => null), to = res?.headers.get("location") ?? "";
    check(!!res && ((res.status >= 300 && res.status < 400 && /cloudflareaccess\.com/.test(to)) || [401, 403].includes(res.status)), `ログインなしで ${path} を開けない（HTTP ${res?.status ?? "接続できません"}）`,
      "Access の保護範囲が All traffic になっているか確かめてください（手順 3）");
  }
}
console.log(bad ? `\n${bad} 件を直してください。` : "\n問題は見つかりませんでした。");
process.exit(bad ? 1 : 0);
