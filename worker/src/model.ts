// 高精度な追跡（MediaPipe MaskTracker）のモデルを R2 から配る。
// 25 MiB を超えるため、Workers の静的ファイルには置けない。
import { json } from "./http.ts";

export const MODEL_KEY = "models/mask-tracker.task";

export async function modelInfo(env: Env) {
  const head = await env.BUCKET?.head(MODEL_KEY).catch(() => null);
  return head ? { url: `/api/model/mask-tracker?v=${head.etag.slice(0, 16)}`, bytes: head.size } : null;
}

export async function serveModel(request: Request, env: Env): Promise<Response> {
  const object = await env.BUCKET?.get(MODEL_KEY, { onlyIf: request.headers });
  if (!object) return json(404, { error: "追跡のモデルが R2 にありません。" });
  const headers: Record<string, string> = {
    "Content-Type": "application/octet-stream", ETag: object.httpEtag, "Cache-Control": "private, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff",
  };
  if (!("body" in object) || !object.body) return new Response(null, { status: 304, headers });
  headers["Content-Length"] = String(object.size);
  return new Response(object.body, { headers });
}
