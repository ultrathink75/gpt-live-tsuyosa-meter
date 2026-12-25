// Worker の /api/ を呼ぶ。Access のログイン切れを見分け、画面に出せる日本語の説明に直す。
export const LOGIN = "ログインが切れました。ページを開き直して、もう一度ログインしてください。";

export class ApiError extends Error {
  constructor(message, { status = 0, body = null, login = false } = {}) { super(message); this.name = "ApiError"; this.status = status; this.body = body; this.login = login; }
}

export async function api(path, { json, form, method, timeout = 20_000, signal, keepalive } = {}) {
  const limit = AbortSignal.timeout(timeout), body = form ?? (json === undefined ? undefined : JSON.stringify(json));
  const res = await fetch(path, {
    method:method ?? (body === undefined ? "GET" : "POST"), body, keepalive, cache:"no-store",
    // ログインが切れていると、Access が別の場所へ転送しようとする
    redirect:"manual", signal:signal && AbortSignal.any ? AbortSignal.any([limit, signal]) : limit,
    headers:json === undefined ? undefined : { "Content-Type":"application/json" },
  });
  if (res.type === "opaqueredirect") throw new ApiError(LOGIN, { status:401, login:true });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status === 401 ? LOGIN : data?.error ?? `サーバーで問題が起きました（HTTP ${res.status}）。`, { status:res.status, body:data, login:res.status === 401 });
  if (!data) throw new ApiError("サーバーの応答を読み取れませんでした。");
  return data;
}

/** ブラウザが出す英語のエラーを、次にすることが分かる日本語に置き換える */
export function errorText(e) {
  if (e instanceof ApiError || /[ぁ-んァ-ヶ一-龠]/u.test(e?.message ?? "")) return e.message;
  return {
    NotAllowedError:"カメラかマイクの使用が許可されていません。ブラウザのサイト設定で許可してから、もう一度始めてください。",
    NotFoundError:"カメラかマイクが見つかりません。接続を確かめてください。",
    NotReadableError:"カメラかマイクを使えません。ほかのアプリで使っていたら閉じて、もう一度始めてください。",
    OverconstrainedError:"選んだ機器を使えません。設定で別の機器を選んでください。",
    TypeError:"通信できませんでした。電波の状態を確かめて、もう一度試してください。",
    TimeoutError:"時間内に応答がありませんでした。少し待ってから、もう一度試してください。",
    AbortError:"処理を中止しました。",
  }[e?.name] ?? "予期しない問題が起きました。もう一度試してください。";
}
