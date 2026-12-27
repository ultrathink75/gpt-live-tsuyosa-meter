// GPT-Live-1.2 の会話を作り、利用時間を記録する。
import type { Identity } from "./access.ts";
import { database, limits, type Limits } from "./database.ts";
import { failure, isId, json, readJson } from "./http.ts";
import { callOpenAI, httpHint, postJson } from "./openai.ts";
import { EAGERNESS, MODEL, VOICES, greeting, liveInstructions } from "./prompt.ts";

const MAX_SECONDS = 4 * 3600;
// 画面は 30 秒ごとに利用時間を送る。4 回分届かなければ、その会話は終わったとみなして枠を返す
export const INACTIVE_MS = 130_000;
const PENDING_MS = 90_000, ANSWER_MS = 60_000;
const seconds = (n: unknown) => Math.max(0, Math.min(MAX_SECONDS, Math.floor(Number(n) || 0)));

// 時間の上限があるときは、同じ残り時間を複数の端末に割り当てないよう、同時に 1 つだけにする
const TIME_LEFT = "(SELECT COALESCE(SUM(seconds),0) FROM sessions WHERE day=?) < ?";
const AVAILABLE = `(?=0 OR (SELECT COUNT(*) FROM sessions WHERE day=?) < ?)
  AND (?=0 OR (${TIME_LEFT} AND NOT EXISTS (SELECT 1 FROM sessions WHERE state<>'closed')))`;
const availableArgs = (l: Limits) => [l.maxSessions, l.day, l.maxSessions, l.maxSeconds, l.day, l.maxSeconds];

/** 途中で消えた会話を片づける。成立しなかった接続は回数に数えない */
export async function sweep(d: D1Database, now: number) {
  await d.batch([
    d.prepare("DELETE FROM answers WHERE expires<=?").bind(now),
    d.prepare("DELETE FROM sessions WHERE state='pending' AND created_at<=?").bind(now - PENDING_MS),
    d.prepare("UPDATE sessions SET state='closed', reason='unreported' WHERE state='open' AND last_seen<=?").bind(now - INACTIVE_MS),
  ]);
}

/** 会話の開始に使う設定。画面から受け取るのは選択肢の値だけ */
export function sessionConfig(options: Record<string, unknown>) {
  const speech = options.speech !== false, reconnect = options.reconnect === true;
  return {
    model: MODEL,
    instructions: liveInstructions({ mode: options.mode === "tipsy" ? "tipsy" : "power", speech, estimatePerson: options.estimatePerson !== false, reconnect }),
    input: speech && !reconnect ? greeting() : [],
    speech_eagerness: EAGERNESS.includes(String(options.eagerness)) ? String(options.eagerness) : "medium",
    audio: { output: { voice: VOICES.includes(String(options.voice)) ? String(options.voice) : VOICES[0] } },
    // 計測はアプリが受け持つ。GPT-Live は「いま測って」と知らせるだけなので、裏のモデルは使わない。
    // 知らせた直後の「確認します」のような相づちは、アプリが空の thinking を返して止める
    delegation: { type: "client", acknowledgement_delay_ms: 800 },
    // 会話の録音を OpenAI 側に残さない（既定も false だが、明示しておく）
    store: false,
  };
}

export async function createSession(request: Request, env: Env, who: Identity): Promise<Response> {
  const read = await readJson(request, 96 * 1024);
  if (!read.ok) return read.res;
  const { sdp, requestId: rid, previous, takeover, options } = read.body as Record<string, any>;
  if (typeof sdp !== "string" || !/m=audio/.test(sdp) || !/m=video/.test(sdp)) return json(400, { error: "接続の情報に、音声か映像が入っていません。" });
  if (!isId(rid)) return json(400, { error: "接続 ID が不正です。" });

  let d: D1Database, l: Limits;
  const now = Date.now();
  try {
    d = await database(env);
    // つなぎ直しのときは、切れた会話を先に閉じて枠を空ける
    if (isId(previous?.rid)) await d.prepare(`UPDATE sessions SET state='closed', seconds=MAX(seconds,?), reason=COALESCE(reason,'reconnected')
      WHERE rid=? AND owner=? AND confirmed=0`).bind(seconds(previous.seconds), previous.rid, who.owner).run();
    await sweep(d, now);
    if (takeover === true) await d.prepare("UPDATE sessions SET state='closed', reason='replaced' WHERE owner=? AND state<>'closed'").bind(who.owner).run();
    l = await limits(env);
  } catch {
    // 上限を確かめられないときは、料金のかかる会話を始めない
    return failure("session", "database", 503, { error: "利用記録（D1）を使えないため、1 日の上限を確かめられません。会話は始めませんでした。" });
  }
  if (l.blocked) return json(429, { error: l.blocked, limits: l });
  const reserved = await d.prepare(`INSERT OR IGNORE INTO sessions(rid, owner, day, created_at, last_seen, state)
    SELECT ?,?,?,?,?,'pending' WHERE ${AVAILABLE}`).bind(rid, who.owner, l.day, now, now, ...availableArgs(l)).run();
  if (!reserved.meta.changes) {
    const mine = await d.prepare("SELECT 1 FROM sessions WHERE owner=? AND state<>'closed'").bind(who.owner).first();
    return json(409, { busy: true, mine: !!mine, limits: l, error: mine ? "別の画面で計測が続いています。" : "ほかの人が計測中です。終わってから、もう一度始めてください。" });
  }

  let done = false;
  try {
    const call = await callOpenAI(env, "session", "/v1/live/sessions", postJson({ session: sessionConfig(options ?? {}), transport: { type: "webrtc", sdp } }), 20_000);
    if (!call.ok) return call.res;
    if (!call.res.ok) return failure("session", "upstream", call.res.status, { error: `会話を始められませんでした。${httpHint(call.res.status)}` });
    const result = await call.res.json().catch(() => null) as { session?: { id?: string }; transport?: { sdp?: string } } | null;
    const answer = result?.transport?.sdp;
    if (typeof answer !== "string" || !answer.trim()) return failure("session", "invalid_response", 502, { error: "接続の応答を確かめられませんでした。" });
    // 待っているあいだに中止されていたら、応答を渡さない
    const [opened] = await d.batch([
      d.prepare("UPDATE sessions SET state='open', last_seen=?, openai_session_id=? WHERE rid=? AND state='pending'").bind(Date.now(), String(result?.session?.id ?? "").slice(0, 120) || null, rid),
      d.prepare("INSERT OR REPLACE INTO answers(rid, expires, sdp) SELECT rid, ?, ? FROM sessions WHERE rid=? AND state='open'").bind(Date.now() + ANSWER_MS, answer, rid),
    ]);
    if (!opened.meta.changes) return json(409, { error: "接続は中止されました。" });
    done = true;
    return json(201, { rid, transport: { type: "webrtc", sdp: answer }, limits: await limits(env).catch(() => l) });
  } finally {
    if (!done) await d.prepare("DELETE FROM sessions WHERE rid=? AND state='pending'").bind(rid).run().catch(() => console.warn({ event: "session_cleanup_failed" }));
  }
}

/** 接続の応答だけが失われたときに、新しい会話を作らず同じ応答を取り直す */
export async function recover(request: Request, env: Env, who: Identity): Promise<Response> {
  const read = await readJson(request, 1024);
  if (!read.ok) return read.res;
  if (!isId(read.body.rid)) return json(400, { error: "接続 ID が不正です。" });
  const d = await database(env);
  const row = await d.prepare("SELECT a.sdp FROM answers a JOIN sessions s USING(rid) WHERE rid=? AND s.owner=? AND s.state='open' AND a.expires>?")
    .bind(read.body.rid, who.owner, Date.now()).first<{ sdp: string }>();
  if (!row) return json(404, { error: "取り直せる接続がありません。" });
  return json(200, { rid: read.body.rid, transport: { type: "webrtc", sdp: row.sdp }, limits: await limits(env) });
}

/** 利用時間の記録。確定値（session.closed の値）は、途中の値より優先する */
export async function usage(request: Request, env: Env, who: Identity): Promise<Response> {
  const read = await readJson(request, 2048);
  if (!read.ok) return read.res;
  const { rid, seconds: value, confirmed, ended, reason } = read.body;
  if (!isId(rid)) return json(400, { error: "接続 ID が不正です。" });
  const d = await database(env), n = seconds(value), final = confirmed === true && ended === true ? 1 : 0;
  const row = await d.prepare(`UPDATE sessions SET
      seconds = CASE WHEN ?1=1 THEN ?2 WHEN confirmed=1 THEN seconds ELSE MAX(seconds, ?2) END,
      confirmed = MAX(confirmed, ?1),
      last_seen = CASE WHEN state='closed' THEN last_seen ELSE ?3 END,
      state = CASE WHEN ?4=1 THEN 'closed' ELSE state END,
      reason = CASE WHEN ?4=1 THEN COALESCE(reason, ?5) ELSE reason END
    WHERE rid=?6 AND owner=?7 RETURNING state, reason`)
    .bind(final, n, Date.now(), ended === true ? 1 : 0, typeof reason === "string" ? reason.slice(0, 40) : null, rid, who.owner)
    .first<{ state: string; reason: string | null }>();
  if (!row) return json(404, { error: "その記録は見つかりません。" });
  let l = await limits(env);
  if (row.state !== "closed" && l.remainingSeconds === 0) {
    await d.prepare("UPDATE sessions SET state='closed', reason='daily_limit' WHERE rid=? AND state<>'closed'").bind(rid).run();
    return json(200, { ok: true, ended: true, reason: "daily_limit", limits: l });
  }
  return json(200, { ok: true, ended: row.state === "closed", reason: row.reason, limits: l });
}

/** 画像の判定を受け付けてよい会話か */
export async function activeSession(env: Env, who: Identity, rid: unknown): Promise<boolean> {
  if (!isId(rid)) return false;
  const d = await database(env);
  return !!await d.prepare("SELECT 1 FROM sessions WHERE rid=? AND owner=? AND state='open' AND last_seen>?").bind(rid, who.owner, Date.now() - INACTIVE_MS).first();
}
