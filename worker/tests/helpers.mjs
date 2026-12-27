// 本物の workerd（Miniflare）で Worker を動かす。D1 と R2 も実物の挙動で確かめ、OpenAI と Access の鍵だけを模擬する。
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Miniflare, Response } from "miniflare";
export { Response };

const root = fileURLToPath(new URL("..", import.meta.url));
let bundle;
function build() {
  if (bundle) return bundle;
  const out = mkdtempSync(join(tmpdir(), "tsuyosa-"));
  execFileSync(process.execPath, [join(root, "node_modules/wrangler/bin/wrangler.js"), "deploy", "--dry-run", "--outdir", out, "-c", "wrangler.jsonc"],
    { cwd:root, stdio:"pipe", env:{ ...process.env, WRANGLER_SEND_METRICS:"false", WRANGLER_HIDE_BANNER:"true" } });
  const modules = { "index.js":{ type:"esm", contents:readFileSync(join(out, "index.js"), "utf8") } };
  for (const f of readdirSync(out)) if (f.endsWith(".sql")) modules[f] = { type:"text", contents:readFileSync(join(out, f), "utf8") };
  rmSync(out, { recursive:true, force:true });
  return bundle = modules;
}

const TEAM = "team.cloudflareaccess.com", AUD = "aud-tag";
const pair = await crypto.subtle.generateKey({ name:"RSASSA-PKCS1-v1_5", modulusLength:2048, publicExponent:new Uint8Array([1, 0, 1]), hash:"SHA-256" }, true, ["sign", "verify"]);
const jwk = { ...await crypto.subtle.exportKey("jwk", pair.publicKey), kid:"k1" };
const b64 = data => Buffer.from(data).toString("base64url");
export async function token(email = "me@example.com", claims = {}, header = {}) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64(JSON.stringify({ alg:"RS256", kid:"k1", ...header })) + "." + b64(JSON.stringify({ iss:"https://" + TEAM, aud:[AUD], exp:now + 600, email, ...claims }));
  return head + "." + b64(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(head)));
}

/** @param {{vars?:Record<string,string>, bucket?:boolean, openai?:(path:string, body:any)=>any}} options */
export async function start({ vars = {}, bucket = true, openai } = {}) {
  const calls = [];
  const settings = { ACCESS_TEAM_DOMAIN:TEAM, ACCESS_AUD:AUD, SCAN_MODEL:"gpt-6-luna", DAILY_MAX_MINUTES:"60", DAILY_MAX_SESSIONS:"30", DAILY_MAX_SCANS:"1000", DAILY_MAX_CAPTURES:"1000", CAPTURE_RETENTION_DAYS:"0", TIMEZONE:"Asia/Tokyo", ...vars };
  const service = handler => ({ type:"fetcher", handler });
  const mf = new Miniflare({ workers:[{
    config:{
      name:"meter", compatibilityDate:"2026-12-01", manifest:{ mainModule:"index.js", modules:build() },
      env:{
        ...Object.fromEntries(Object.entries(settings).map(([k, value]) => [k, { type:"text", value }])),
        DB:{ type:"d1", id:"DB" }, ...(bucket ? { BUCKET:{ type:"r2", name:"BUCKET" } } : {}),
        ASSETS:service(() => new Response("asset")),
        OPENAI:service(async request => {
          const path = new URL(request.url).pathname, text = await request.text(), body = text ? JSON.parse(text) : null;
          calls.push({ path, body, authorization:request.headers.get("Authorization") });
          const answer = await openai?.(path, body);
          if (answer instanceof Response) return answer;
          if (answer) return Response.json(answer);
          if (path === "/v1/live/sessions") return Response.json({ session:{ id:"live_1" }, transport:{ type:"webrtc", sdp:"v=0 answer" } }, { status:201 });
          if (path === "/v1/models") return Response.json({ data:[{ id:"gpt-live-1.2" }, { id:"gpt-6-luna" }] });
          return Response.json({}, { status:404 });
        }),
      },
    },
    dev:{ outboundService:service(request => new URL(request.url).href === `https://${TEAM}/cdn-cgi/access/certs` ? Response.json({ keys:[jwk] }) : new Response("blocked", { status:599 })) },
  }] });
  const origin = "https://meter.example.com", mine = await token();
  const call = async (path, { method, body, as = mine, headers = {}, raw = false, tooBig = false } = {}) => {
    const send = { Origin:origin, ...(as ? { "Cf-Access-Jwt-Assertion":as } : {}) };
    let payload = body;
    if (body instanceof FormData) {
      const encoded = new globalThis.Response(body);
      send["Content-Type"] = encoded.headers.get("Content-Type");
      payload = new Uint8Array(await encoded.arrayBuffer());
    } else if (body && !raw) { send["Content-Type"] = "application/json"; payload = JSON.stringify(body); }
    const request = async () => {
      const res = await mf.dispatchFetch(origin + path, { method:method ?? (body ? "POST" : "GET"), headers:{ ...send, ...headers }, body:payload });
      const type = res.headers.get("Content-Type") ?? "";
      return { status:res.status, headers:res.headers, body:type.includes("json") ? await res.json() : new Uint8Array(await res.arrayBuffer()) };
    };
    // 大きすぎる送信は読み切らずに断るので、送る側が 413 を読み終える前に「切れた」と報告することがある（Windows で多い）。
    // そのときは 1 回だけ送り直し、それでも切れたら reset として返す。断られたことは、保存されていないことで確かめる
    const cut = e => tooBig && /terminated|ECONNRESET|EPIPE|socket/i.test(`${e?.message} ${e?.cause?.code ?? ""} ${e?.cause?.message ?? ""}`);
    return request().catch(e => cut(e) ? request().catch(e2 => cut(e2) ? { status:null, reset:true, headers:new Headers(), body:null } : Promise.reject(e2)) : Promise.reject(e));
  };
  return { mf, call, calls, origin, db:await mf.getD1Database("DB"), bucket:bucket ? await mf.getR2Bucket("BUCKET") : null, stop:() => mf.dispose() };
}

export const SDP = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=video 9 UDP/TLS/RTP/SAVPF 102\r\n";
export const uuid = () => crypto.randomUUID();
export const jpeg = (size = 600, fill = 7) => { const b = new Uint8Array(size).fill(fill); b.set([0xff, 0xd8, 0xff, 0xe0]); return b; };
