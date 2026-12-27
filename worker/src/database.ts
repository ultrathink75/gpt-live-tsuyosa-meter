// D1 の準備と、1 日の上限。
import schema from "./schema.sql";
import { dayBounds, dayOf } from "./calendar.ts";
import { json, setting } from "./http.ts";

export const timeZone = (env: Env) => env.TIMEZONE?.trim() || "Asia/Tokyo";
const today = (env: Env) => dayBounds(Date.now(), timeZone(env));
export const dayAt = (env: Env, at: number) => dayOf(at, timeZone(env));

const statements = schema.replace(/^\s*--.*$/gm, "").split(";").map(s => s.trim()).filter(Boolean);
const ready = new WeakSet<D1Database>();

// 前の版で作った表に足りない列。足すだけで、すでにある行は書き換えない（mode は既定の power になる）
const ADDED = { mode: "TEXT NOT NULL DEFAULT 'power'", tipsy: "INTEGER", previous_tipsy: "INTEGER" };
async function addColumns(d: D1Database) {
  const missing = async () => {
    const have = new Set((await d.prepare("PRAGMA table_info(readings)").all<{ name: string }>()).results.map(c => c.name));
    return Object.entries(ADDED).filter(([name]) => !have.has(name));
  };
  for (const [name, type] of await missing()) {
    // 別の Worker が同時に足していれば、ここは失敗する。最後にそろっていればよい
    await d.prepare(`ALTER TABLE readings ADD COLUMN ${name} ${type}`).run().catch(() => {});
  }
  if ((await missing()).length) throw new Error("readings の列を足せませんでした");
}

export async function database(env: Env): Promise<D1Database> {
  if (!ready.has(env.DB)) {
    await env.DB.batch(statements.map(s => env.DB.prepare(s)));
    await addColumns(env.DB);
    ready.add(env.DB);
  }
  return env.DB;
}

export type Action = "scan" | "capture";
export const actionLimits = (env: Env): Record<Action, number> => ({
  scan: setting(env.DAILY_MAX_SCANS, 1000),
  capture: setting(env.DAILY_MAX_CAPTURES, 1000),
});

export type Limits = {
  day: string; resetsAt: number;
  maxSeconds: number; usedSeconds: number; remainingSeconds: number | null;
  maxSessions: number; usedSessions: number;
  actions: Record<Action, { used: number; max: number }>;
  blocked: string | null;
};

export async function limits(env: Env): Promise<Limits> {
  const d = await database(env), { day, resetsAt } = today(env);
  // 正の値が、丸めで無制限の 0 にならないようにする
  const minutes = setting(env.DAILY_MAX_MINUTES, 60, true), maxSeconds = minutes ? Math.max(1, Math.round(minutes * 60)) : 0;
  const maxSessions = setting(env.DAILY_MAX_SESSIONS, 30);
  const [sessions, actions] = await d.batch<Record<string, number | string>>([
    d.prepare("SELECT COALESCE(SUM(seconds),0) AS seconds, COUNT(*) AS n FROM sessions WHERE day=? AND state<>'pending'").bind(day),
    d.prepare("SELECT action, used FROM daily_actions WHERE day=?").bind(day),
  ]);
  const usedSeconds = Number(sessions.results[0]?.seconds ?? 0), usedSessions = Number(sessions.results[0]?.n ?? 0);
  const max = actionLimits(env), used = (a: Action) => Number(actions.results.find(r => r.action === a)?.used ?? 0);
  const remainingSeconds = maxSeconds ? Math.max(0, maxSeconds - usedSeconds) : null;
  const blocked = maxSessions && usedSessions >= maxSessions ? `今日の回数の上限（${maxSessions} 回）に達しました。`
    : remainingSeconds === 0 ? `今日の利用時間の上限（${Math.round(maxSeconds / 6) / 10} 分）に達しました。` : null;
  return {
    day, resetsAt, maxSeconds, usedSeconds, remainingSeconds, maxSessions, usedSessions, blocked,
    actions: { scan: { used: used("scan"), max: max.scan }, capture: { used: used("capture"), max: max.capture } },
  };
}

/** 回数を 1 つ使う。判定と加算を 1 つの SQL で行い、同時に来ても上限を超えない */
export async function spend(env: Env, action: Action): Promise<Response | null> {
  const d = await database(env), { day, resetsAt } = today(env), max = actionLimits(env)[action];
  const result = await d.prepare(`INSERT INTO daily_actions(day, action, used) VALUES (?1, ?2, 1)
    ON CONFLICT(day, action) DO UPDATE SET used = used + 1 WHERE ?3 = 0 OR used < ?3`).bind(day, action, max).run();
  if (result.meta.changes) return null;
  const label = action === "scan" ? "計測" : "撮影の保存";
  return json(429, { error: `今日の${label}の上限（${max} 回）に達しました。`, action, resetsAt });
}
