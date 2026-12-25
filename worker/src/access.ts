// Cloudflare Access の JWT を確かめる。署名・aud・iss・期限がすべて正しい場合だけ通す。

type Jwk = JsonWebKey & { kid?: string };
let cache: { team: string; at: number; checkedAt: number; keys: Jwk[] } | null = null;

export type Identity = { email: string; owner: string };

function bytes(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "="));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const decode = (part: string) => JSON.parse(new TextDecoder().decode(bytes(part))) as Record<string, unknown>;

export const accessConfigured = (env: Env) => !!(env.ACCESS_TEAM_DOMAIN && env.ACCESS_AUD);
// "myteam.cloudflareaccess.com" でも "https://…/" でも受け付ける
const teamHost = (env: Env) => env.ACCESS_TEAM_DOMAIN.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");

// 鍵は 10 分使い回す。知らない鍵 ID が来たら切り替わったとみて取り直すが、
// でたらめな ID で取得を繰り返させられないよう、前回から 30 秒は待つ。
async function keys(env: Env, kid: unknown): Promise<Jwk[]> {
  const team = teamHost(env), now = Date.now();
  if (cache && cache.team === team && now - cache.at < 600_000) {
    if (cache.keys.some(k => k.kid === kid) || now - cache.checkedAt < 30_000) return cache.keys;
    cache.checkedAt = now;
  }
  const res = await fetch(`https://${team}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error("certs");
  const data = await res.json() as { keys?: Jwk[] };
  cache = { team, at: now, checkedAt: now, keys: data.keys ?? [] };
  return cache.keys;
}

// 画像の持ち主を分けるための印。R2 のキーや D1 にメールアドレスを残さないよう、短いハッシュにする
async function ownerOf(subject: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(subject)));
  return [...digest.slice(0, 8)].map(b => b.toString(16).padStart(2, "0")).join("");
}

export async function identify(token: string | null, env: Env): Promise<Identity | null> {
  if (!token || !accessConfigured(env)) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const header = decode(parts[0]), payload = decode(parts[1]), now = Math.floor(Date.now() / 1000);
    if (header.alg !== "RS256") return null;
    if (typeof payload.exp !== "number" || payload.exp <= now) return null;
    if (typeof payload.nbf === "number" && payload.nbf > now + 60) return null;
    if (payload.iss !== `https://${teamHost(env)}`) return null;
    if (!(Array.isArray(payload.aud) ? payload.aud : [payload.aud]).includes(env.ACCESS_AUD.trim())) return null;
    const jwk = (await keys(env, header.kid)).find(k => k.kid === header.kid);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, bytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    if (!valid) return null;
    const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
    const subject = email || [payload.common_name, payload.sub].find(v => typeof v === "string" && v) as string | undefined;
    return subject ? { email, owner: await ownerOf(subject) } : null;
  } catch {
    console.warn({ event: "access_verification_failed" });
    return null;
  }
}
