// ツヨサ計の Worker。画面（静的ファイル）と /api/ を受け持つ。
//   GET  /api/config            画面の初期設定
//   GET  /api/check             料金のかからない接続確認
//   GET  /api/limits            今日の残り
//   POST /api/session           GPT-Live-1.2 の会話を始める（SDP の交換）
//   POST /api/recover           接続の応答だけが失われたときの取り直し
//   POST /api/usage             利用時間の記録
//   POST /api/scan              1 枚の画像から特徴を読み取る
//   GET・POST /api/captures     撮影した画像の一覧と保存（/:id/image、/:id/thumb、/delete）
//   GET  /api/model/mask-tracker  高精度な追跡のモデル
// 認証は Cloudflare Access のログインだけ。/api/ はすべて、入口で Access の JWT を確かめる。
import { accessConfigured, identify } from "./access.ts";
import { captureImage, capturesEnabled, deleteCaptures, listCaptures, pruneCaptures, saveCapture } from "./captures.ts";
import { dateFormatter } from "./calendar.ts";
import { database, limits, timeZone } from "./database.ts";
import { failure, json, report, sameOrigin, setting } from "./http.ts";
import { modelInfo, serveModel } from "./model.ts";
import { callOpenAI, httpHint } from "./openai.ts";
import { MODEL, VOICES } from "./prompt.ts";
import { scan } from "./scan.ts";
import { createSession, recover, sweep, usage } from "./sessions.ts";

const POSTS = { "/api/session": createSession, "/api/recover": recover, "/api/usage": usage, "/api/scan": scan } as const;

async function api(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url), { pathname: path } = url, { method } = request;
  if (!accessConfigured(env)) return failure("access", "configuration", 503, { error: "Cloudflare Access の ACCESS_TEAM_DOMAIN と ACCESS_AUD を設定してください。" });
  const who = await identify(request.headers.get("Cf-Access-Jwt-Assertion"), env);
  if (!who) return json(401, { error: "ログインが切れています。ページを開き直して、Cloudflare Access にログインしてください。" });
  if (!env.DB) return failure("config", "configuration", 503, { error: "D1 のバインディング（DB）がありません。DEPLOY.md の手順 2 を確かめてください。" });
  try { dateFormatter(timeZone(env)); } catch { return failure("config", "configuration", 503, { error: "TIMEZONE の値が不正です。" }); }
  if (method !== "GET" && method !== "POST") return json(405, { error: "この方法では受け付けません。" });
  if (method === "POST" && !sameOrigin(request)) return json(403, { error: "このページからは使えません。" });

  if (Object.hasOwn(POSTS, path)) return method === "POST" ? POSTS[path as keyof typeof POSTS](request, env, who) : json(405, { error: "POST で送ってください。" });
  if (path === "/api/captures/delete" && method === "POST") return deleteCaptures(request, env, who);
  if (path === "/api/captures") return method === "POST" ? saveCapture(request, env, who, ctx) : listCaptures(env, url, who);
  if (method !== "GET") return json(405, { error: "GET で開いてください。" });
  const image = /^\/api\/captures\/([0-9a-f-]{36})\/(image|thumb)$/.exec(path);
  if (image) return captureImage(request, env, who, image[1], image[2] === "thumb");
  if (path === "/api/limits") return json(200, await limits(env));
  if (path === "/api/model/mask-tracker") return serveModel(request, env);
  if (path === "/api/check") return check(env);
  if (path === "/api/config") {
    const [l, model] = await Promise.all([limits(env), modelInfo(env)]);
    return json(200, { owner: who.owner, voices: VOICES, scanModel: env.SCAN_MODEL || "gpt-6-luna", captures: capturesEnabled(env), retentionDays: setting(env.CAPTURE_RETENTION_DAYS, 0), model, limits: l });
  }
  return json(404, { error: "そのページはありません。" });
}

/** トークンの交換、モデルの有無、D1、R2 を、料金をかけずに確かめる */
async function check(env: Env): Promise<Response> {
  const started = Date.now(), scanModel = env.SCAN_MODEL || "gpt-6-luna";
  const [d1, r2, model] = await Promise.all([
    database(env).then(() => true, () => false),
    capturesEnabled(env) ? env.BUCKET.list({ limit: 1 }).then(() => true, () => false) : null,
    modelInfo(env),
  ]);
  const base = { d1, r2, trackingModel: !!model };
  const call = await callOpenAI(env, "check", "/v1/models", { method: "GET" }, 8000);
  if (!call.ok) return json(200, { ok: false, ...base, ...(await call.res.json() as object) });
  const data = call.res.ok ? await call.res.json().catch(() => null) as { data?: { id?: unknown }[] } | null : null;
  if (!Array.isArray(data?.data)) return json(200, { ok: false, ...base, status: call.res.status, error: call.res.ok ? "モデルの一覧を読めませんでした。" : httpHint(call.res.status) });
  const ids = new Set(data.data.map(m => m?.id));
  return json(200, { ok: ids.has(MODEL) && ids.has(scanModel) && d1 && r2 !== false, ...base, ms: Date.now() - started, live: ids.has(MODEL), scan: ids.has(scanModel), scanModel });
}

export default {
  async fetch(request, env, ctx) {
    if (!new URL(request.url).pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    try {
      return await api(request, env, ctx);
    } catch {
      return failure("api", "unexpected", 500, { error: "サーバーで問題が起きました。少し待ってから、もう一度試してください。" });
    }
  },
  async scheduled(_event, env) {
    const now = Date.now();
    try {
      await sweep(await database(env), now);
      await pruneCaptures(env, setting(env.CAPTURE_RETENTION_DAYS, 0), now);
    } catch {
      throw new Error("定期整理に失敗しました（照会番号 " + report("maintenance", "database", 500) + "）");
    }
  },
} satisfies ExportedHandler<Env>;
