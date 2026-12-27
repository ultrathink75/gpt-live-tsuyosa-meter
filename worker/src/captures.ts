// 撮影した画像の保管。画像は R2、場所と計測の内容は D1 に置く。
import type { Identity } from "./access.ts";
import { database, dayAt, spend, timeZone } from "./database.ts";
import { failure, isId, json, readBytes, readJson } from "./http.ts";

const MAX_IMAGE = 3_000_000, MAX_THUMB = 200_000, MAX_META = 16_384, PAGE = 40;
const KINDS = ["person", "animal", "character", "other"], CHANGES = ["new", "changed", "repeat", "same"];
const REASONS = ["new", "changed", "voice", "manual"], SOURCES = ["camera", "screen", "demo"];
export const capturesEnabled = (env: Env) => !!env.BUCKET;

const text = (value: unknown, max: number) => String(value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max);
const integer = (value: unknown, min: number, max: number) => Number.isInteger(value) && (value as number) >= min && (value as number) <= max ? value as number : null;
const isJpeg = (b: Uint8Array) => b.length > 100 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const thumbKey = (key: string) => key.replace(/\.jpg$/, ".thumb.jpg");

type Reading = Record<string, string | number | null>;
type Capture = { id: string; takenAt: number; width: number; height: number; source: string; reason: string; power: number | null; readings: Reading[] };

function parseMeta(raw: unknown): Capture | null {
  let m: any;
  try { m = JSON.parse(String(raw)); } catch { return null; }
  const takenAt = integer(m?.takenAt, Date.UTC(2025, 0), Date.now() + 86_400_000), width = integer(m?.width, 16, 8192), height = integer(m?.height, 16, 8192);
  if (!isId(m?.id) || !takenAt || !width || !height || !Array.isArray(m.readings) || m.readings.length > 4) return null;
  const readings: Reading[] = [];
  for (const r of m.readings) {
    if (!isId(r?.subjectId) || !KINDS.includes(r.kind) || !CHANGES.includes(r.change)) return null;
    const tipsy = r.mode === "tipsy";
    readings.push({
      subjectId: r.subjectId, kind: r.kind, change: r.change, characterId: text(r.characterId, 60) || null, mode: tipsy ? "tipsy" : "power",
      power: tipsy ? null : integer(r.power, 0, 1e15), previousPower: tipsy ? null : integer(r.previousPower, 0, 1e15),
      tipsy: tipsy ? integer(r.tipsy, 0, 100) : null, previousTipsy: tipsy ? integer(r.previousTipsy, 0, 100) : null,
      displayJa: text(r.displayJa, 40), displayEn: text(r.displayEn, 60), titleJa: text(r.titleJa, 40), titleEn: text(r.titleEn, 80),
      traitsJa: text(r.traitsJa, 80), traitsEn: text(r.traitsEn, 160), previousJa: text(r.previousJa, 40) || null, previousEn: text(r.previousEn, 60) || null,
    });
  }
  const powers = readings.map(r => r.power).filter((p): p is number => p !== null);
  return { id: m.id, takenAt, width, height, readings, power: powers.length ? Math.max(...powers) : null,
    source: SOURCES.includes(m.source) ? m.source : "camera", reason: REASONS.includes(m.reason) ? m.reason : "manual" };
}

export async function saveCapture(request: Request, env: Env, who: Identity, ctx: ExecutionContext): Promise<Response> {
  if (!capturesEnabled(env)) return json(503, { error: "画像の置き場（R2）が設定されていません。", local: true });
  const type = request.headers.get("Content-Type") ?? "";
  if (!type.startsWith("multipart/form-data")) return json(415, { error: "送信の形式が不正です。" });
  const raw = await readBytes(request, MAX_IMAGE + MAX_THUMB + MAX_META + 4096);
  if (!raw) return json(413, { error: "画像が大きすぎます。" });
  const form = await new Response(raw, { headers: { "Content-Type": type } }).formData().catch(() => null);
  const part = async (name: string, max: number) => {
    const file = form?.get(name);
    if (!file || typeof file === "string") return null;
    const b = new Uint8Array(await (file as Blob).arrayBuffer());
    return b.length <= max && isJpeg(b) ? b : null;
  };
  const meta = parseMeta(form?.get("meta")), image = await part("image", MAX_IMAGE), thumb = await part("thumb", MAX_THUMB);
  if (!meta || !image || !thumb) return json(400, { error: "撮影の内容が不正です。" });

  const d = await database(env);
  // 応答だけが失われて送り直された場合は、同じ物を二重に保存しない
  const saved = await d.prepare("SELECT owner FROM captures WHERE id=?").bind(meta.id).first<{ owner: string }>();
  if (saved) return saved.owner === who.owner ? json(200, { id: meta.id, stored: true }) : json(409, { error: "その ID は使えません。" });
  const denied = await spend(env, "capture");
  if (denied) return denied;

  const day = dayAt(env, meta.takenAt);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: timeZone(env), hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(meta.takenAt).replaceAll(":", "");
  const key = `captures/${who.owner}/${day}/${time}-${meta.id.slice(0, 8)}.jpg`;
  const discard = () => ctx.waitUntil(env.BUCKET.delete([key, thumbKey(key)]).catch(() => console.warn({ event: "capture_cleanup_failed" })));
  try {
    const put = (k: string, b: Uint8Array) => env.BUCKET.put(k, b, { httpMetadata: { contentType: "image/jpeg" }, customMetadata: { capture: meta.id } });
    await Promise.all([put(key, image), put(thumbKey(key), thumb)]);
  } catch {
    discard();
    return failure("capture", "storage", 502, { error: "画像を R2 に保存できませんでした。" });
  }
  try {
    await d.batch([
      d.prepare(`INSERT INTO captures(id, owner, taken_at, object_key, width, height, bytes, source, reason, power, created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`).bind(meta.id, who.owner, meta.takenAt, key, meta.width, meta.height, image.length + thumb.length, meta.source, meta.reason, meta.power, Date.now()),
      ...meta.readings.map((r, i) => d.prepare(`INSERT INTO readings(capture_id, position, subject_id, kind, character_id, change, power, previous_power,
        display_ja, display_en, title_ja, title_en, traits_ja, traits_en, previous_ja, previous_en, mode, tipsy, previous_tipsy) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .bind(meta.id, i, r.subjectId, r.kind, r.characterId, r.change, r.power, r.previousPower, r.displayJa, r.displayEn, r.titleJa, r.titleEn, r.traitsJa, r.traitsEn, r.previousJa, r.previousEn, r.mode, r.tipsy, r.previousTipsy)),
    ]);
  } catch {
    // 記録に残らない画像を置きっぱなしにしない
    discard();
    return failure("capture", "database", 503, { error: "撮影の記録（D1）を保存できませんでした。" });
  }
  return json(201, { id: meta.id, stored: true });
}

const camel = (row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k.replace(/_([a-z])/g, (_, c) => c.toUpperCase()), v]));

export async function listCaptures(env: Env, url: URL, who: Identity): Promise<Response> {
  if (!capturesEnabled(env)) return json(200, { captures: [], next: null, local: true });
  const d = await database(env), sort = url.searchParams.get("sort");
  const kind = url.searchParams.get("kind"), subject = url.searchParams.get("subject");
  const where = ["c.owner=?"], args: (string | number)[] = [who.owner];
  if (kind && KINDS.includes(kind)) { where.push("EXISTS (SELECT 1 FROM readings r WHERE r.capture_id=c.id AND r.kind=?)"); args.push(kind); }
  if (isId(subject)) { where.push("EXISTS (SELECT 1 FROM readings r WHERE r.capture_id=c.id AND r.subject_id=?)"); args.push(subject); }
  // 続きの位置は「並べ替えに使う値_ID」。途中で画像が増えても、抜けや重なりが出ない
  const cursor = /^(-?\d{1,16})_([0-9a-f-]{36})$/.exec(url.searchParams.get("cursor") ?? "");
  const tipsy = "(SELECT COALESCE(MAX(r.tipsy),-1) FROM readings r WHERE r.capture_id=c.id)";
  const column = sort === "power" ? "COALESCE(c.power,-1)" : sort === "tipsy" ? tipsy : "c.taken_at";
  if (cursor && isId(cursor[2])) { where.push(`(${column}, c.id) < (?, ?)`); args.push(Number(cursor[1]), cursor[2]); }
  const rows = (await d.prepare(`SELECT c.id, c.taken_at, c.width, c.height, c.source, c.reason, c.power, ${column} AS place FROM captures c
    WHERE ${where.join(" AND ")} ORDER BY ${column} DESC, c.id DESC LIMIT ?`).bind(...args, PAGE + 1).all<{ id: string; taken_at: number; place: number }>()).results;
  const page = rows.slice(0, PAGE), last = page.at(-1);
  const readings = page.length ? (await d.prepare("SELECT * FROM readings WHERE capture_id IN (SELECT value FROM json_each(?)) ORDER BY capture_id, position")
    .bind(JSON.stringify(page.map(r => r.id))).all<Record<string, unknown>>()).results : [];
  const total = cursor ? undefined : (await d.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(bytes),0) AS bytes FROM captures WHERE owner=?").bind(who.owner).first<{ n: number; bytes: number }>());
  return json(200, {
    captures: page.map(({ place: _, ...c }) => ({ ...camel(c), readings: readings.filter(r => r.capture_id === c.id).map(camel) })),
    next: rows.length > PAGE && last ? `${last.place}_${last.id}` : null,
    total,
  });
}

export async function captureImage(request: Request, env: Env, who: Identity, id: string, thumb: boolean): Promise<Response> {
  if (!capturesEnabled(env) || !isId(id)) return json(404, { error: "画像が見つかりません。" });
  const row = await (await database(env)).prepare("SELECT object_key FROM captures WHERE id=? AND owner=?").bind(id, who.owner).first<{ object_key: string }>();
  if (!row) return json(404, { error: "画像が見つかりません。" });
  const object = await env.BUCKET.get(thumb ? thumbKey(row.object_key) : row.object_key, { onlyIf: request.headers });
  if (!object) return json(404, { error: "画像の本体が見つかりません。" });
  const headers = {
    "Content-Type": "image/jpeg", ETag: object.httpEtag, "Cache-Control": "private, max-age=604800, immutable", "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox", "Content-Disposition": `inline; filename="tsuyosa-${id.slice(0, 8)}.jpg"`,
  };
  return "body" in object && object.body ? new Response(object.body, { headers }) : new Response(null, { status: 304, headers });
}

/** 先に R2 の画像を消し、消えたことを確かめてから記録を消す。途中で失敗しても、消したつもりの画像が残らない */
async function remove(env: Env, rows: { id: string; object_key: string }[]) {
  if (!rows.length) return;
  await env.BUCKET.delete(rows.flatMap(r => [r.object_key, thumbKey(r.object_key)]));
  const ids = JSON.stringify(rows.map(r => r.id));
  await env.DB.batch([
    env.DB.prepare("DELETE FROM readings WHERE capture_id IN (SELECT value FROM json_each(?))").bind(ids),
    env.DB.prepare("DELETE FROM captures WHERE id IN (SELECT value FROM json_each(?))").bind(ids),
  ]);
}

export async function deleteCaptures(request: Request, env: Env, who: Identity): Promise<Response> {
  if (!capturesEnabled(env)) return json(503, { error: "画像の置き場（R2）が設定されていません。" });
  const read = await readJson(request, 16_384);
  if (!read.ok) return read.res;
  const ids = read.body.ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > 200 || !ids.every(isId)) return json(400, { error: "消す画像の指定が不正です。" });
  const d = await database(env);
  const rows = (await d.prepare("SELECT id, object_key FROM captures WHERE owner=? AND id IN (SELECT value FROM json_each(?))")
    .bind(who.owner, JSON.stringify(ids)).all<{ id: string; object_key: string }>()).results;
  try { await remove(env, rows); } catch { return failure("capture_delete", "storage", 502, { error: "画像を消せませんでした。もう一度試してください。" }); }
  return json(200, { deleted: rows.map(r => r.id) });
}

/** 保存期間を過ぎた画像を消す。1 回の量を限り、残りは翌日に回す */
export async function pruneCaptures(env: Env, days: number, now: number) {
  if (!days || !capturesEnabled(env)) return;
  const rows = (await (await database(env)).prepare("SELECT id, object_key FROM captures WHERE taken_at<? ORDER BY taken_at LIMIT 400")
    .bind(now - days * 86_400_000).all<{ id: string; object_key: string }>()).results;
  await remove(env, rows);
}
