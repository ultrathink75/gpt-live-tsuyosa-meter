// OpenAI の呼び出し。env.OPENAI（OIDC バインディング）が短期のトークンを付けて送るので、API キーは要らない。
import { failure } from "./http.ts";

const API = "https://api.openai.com";

const HINTS: Record<string, string> = {
  openai_exchange_denied: "OpenAI がトークンの交換を断りました。Workload Identity Provider の Issuer URL と Audience、マッピングの sub（worker:<Worker ID>）と execution（deployed）、wrangler の 2 つの ID を確かめてください。",
  openai_config_invalid: "identity_provider_id か service_account_id が OpenAI に見つかりません。値をそのまま写したか確かめてください。",
  openai_path_not_allowed: "このパスは、バインディングでは使えません。",
  openai_host_not_allowed: "送り先が https://api.openai.com 以外になっています。",
  openai_unavailable: "トークンの交換が一時的に失敗しました。少し待ってから、もう一度試してください。",
};

export function httpHint(status: number): string {
  if (status === 400) return "リクエストの内容が受け付けられませんでした。";
  if (status === 401) return "認証されませんでした。サービスアカウントとプロジェクトを確かめてください。";
  if (status === 403) return "権限が足りません。マッピングの Permissions を確かめてください。";
  if (status === 404) return "モデルかパスが見つかりません。プロジェクトでモデルを使えるか確かめてください。";
  if (status === 429) return "利用上限、クレジットの残高、またはレート制限です。";
  return status >= 500 ? "OpenAI 側のエラーです。時間をおいて試してください。" : `HTTP ${status}`;
}

type Call = { ok: true; res: Response } | { ok: false; res: Response };

export async function callOpenAI(env: Env, operation: string, path: string, init: RequestInit, ms: number): Promise<Call> {
  if (!env.OPENAI) return { ok: false, res: failure(operation, "configuration", 503, { error: "OPENAI バインディングがありません。federated_credentials の設定を確かめてください。" }) };
  const signal = AbortSignal.timeout(ms);
  try {
    return { ok: true, res: await env.OPENAI.fetch(API + path, { ...init, signal }) };
  } catch (e) {
    if (signal.aborted) return { ok: false, res: failure(operation, "upstream", 504, { error: "OpenAI の応答が時間内に届きませんでした。" }) };
    // 例外の文面は「分類: 説明」の形。知っている分類だけを使い、文面そのものは記録しない
    const name = (e instanceof Error ? e.message : String(e)).match(/^([a-z_]+):/)?.[1] ?? "";
    const code = Object.hasOwn(HINTS, name) ? name : "unknown";
    return { ok: false, res: failure(operation, "binding", 502, { error: `OpenAI を呼べませんでした。${HINTS[code] ?? "wrangler tail で記録を確かめてください。"}` }, code) };
  }
}

export const postJson = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
