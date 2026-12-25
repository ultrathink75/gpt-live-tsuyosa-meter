// 応答と障害記録の共通部品。

export const json = (status: number, body: unknown, extra: Record<string, string> = {}) => Response.json(body, {
  status,
  headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", ...extra },
});

export type Failure = "configuration" | "binding" | "upstream" | "invalid_response" | "database" | "storage" | "unexpected";

// 障害は、固定の処理名と分類だけを記録する。本文、画像、URL、例外の文面、セッション ID は残さない。
export function report(operation: string, category: Failure, status: number, code?: string): string {
  const diagnosticId = crypto.randomUUID().replaceAll("-", "").slice(0, 16);
  console.error({ event: "app_failure", diagnosticId, operation, category, status, code });
  return diagnosticId;
}

export function failure(operation: string, category: Failure, status: number, body: { error: string; [key: string]: unknown }, code?: string) {
  const diagnosticId = report(operation, category, status, code);
  return json(status, { ...body, code, diagnosticId, error: `${body.error}（照会番号 ${diagnosticId}）` }, { "X-Diagnostic-Id": diagnosticId });
}

export const sameOrigin = (request: Request) => request.headers.get("Origin") === new URL(request.url).origin;

type Read = { ok: true; body: Record<string, unknown> } | { ok: false; res: Response };

/** 上限を超えたら、最後まで読まずに断る */
export async function readBytes(request: Request, max: number): Promise<Uint8Array | null> {
  if (Number(request.headers.get("Content-Length") ?? "0") > max) return null;
  if (!request.body) return new Uint8Array();
  const chunks: Uint8Array[] = [], reader = request.body.getReader();
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out;
}

export async function readJson(request: Request, max: number): Promise<Read> {
  const bytes = await readBytes(request, max);
  if (!bytes) return { ok: false, res: json(413, { error: "送られた内容が大きすぎます。" }) };
  try {
    const body = JSON.parse(new TextDecoder().decode(bytes));
    if (body && typeof body === "object" && !Array.isArray(body)) return { ok: true, body };
  } catch { /* 下で断る */ }
  return { ok: false, res: json(400, { error: "JSON を読めませんでした。" }) };
}

export const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isId = (value: unknown): value is string => typeof value === "string" && ID.test(value);

// 無制限を表すのは明示的な 0 だけ。空欄や誤記を 0 と読み替えない。
export function setting(value: string | undefined, fallback: number, fractional = false): number {
  const raw = String(value ?? "").trim();
  if (!/^\d+(?:\.\d+)?$/.test(raw)) return fallback;
  const n = Number(raw);
  if (n === 0) return /^0+(?:\.0+)?$/.test(raw) ? 0 : fallback;
  return n <= 1e9 && (fractional || Number.isInteger(n)) ? n : fallback;
}
