import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, beforeEach, describe, test } from "node:test";
import { Response, SDP, jpeg, start, token, uuid } from "./helpers.mjs";

let app, scanAnswer;
const subject = { kind:"person", track:"", box:[100, 100, 500, 900], character_id:"none", size:"human", build:5, muscle:5, weapon:"none", weapon_ja:"", weapon_en:"",
  stance:"relaxed", age:"30s", gender:"male", name_ja:"", name_en:"", traits_ja:[], traits_en:[], declared_source:"none", declared_ja:"", declared_en:"" };
const message = text => ({ status:"completed", output:[{ type:"reasoning" }, { type:"message", content:[{ type:"output_text", text }] }], usage:{ input_tokens:4100, output_tokens:210 } });

before(async () => {
  app = await start({ openai:path => path === "/v1/responses" ? scanAnswer?.() : undefined });
});
after(() => app.stop());
beforeEach(async () => {
  scanAnswer = () => message(JSON.stringify({ subjects:[subject] }));
  app.calls.length = 0;
  await app.call("/api/limits");
  for (const t of ["sessions", "answers", "daily_actions", "readings", "captures"]) await app.db.prepare(`DELETE FROM ${t}`).run();
});
const open = async (extra = {}) => {
  const rid = uuid(), r = await app.call("/api/session", { body:{ sdp:SDP, requestId:rid, options:{}, ...extra } });
  return { rid, ...r };
};

describe("入口", () => {
  test("Access の JWT がない、または正しくない場合は断る", async () => {
    const now = Math.floor(Date.now() / 1000);
    for (const as of [null, "a.b.c", await token("me@example.com", { aud:["other"] }), await token("me@example.com", { exp:now - 5 }),
      await token("me@example.com", { iss:"https://evil.example" }), await token("me@example.com", {}, { alg:"none" }), await token("me@example.com", {}, { kid:"k9" })]) {
      assert.equal((await app.call("/api/config", { as })).status, 401);
    }
    const good = await token(), forged = good.slice(0, -6) + (good.endsWith("AAAAAA") ? "BBBBBB" : "AAAAAA");
    assert.equal((await app.call("/api/config", { as:forged })).status, 401);
  });
  test("別のサイトからの送信は断り、静的ファイルはそのまま返す", async () => {
    assert.equal((await app.call("/api/session", { body:{}, headers:{ Origin:"https://evil.example" } })).status, 403);
    assert.equal(new TextDecoder().decode((await app.call("/album.html", { as:null })).body), "asset");
    assert.equal((await app.call("/api/nothing")).status, 404);
    assert.equal((await app.call("/api/session")).status, 405);
  });
  test("Access の設定が空なら、だれにも使わせない", async () => {
    const other = await start({ vars:{ ACCESS_AUD:"" } });
    try {
      const r = await other.call("/api/config");
      assert.equal(r.status, 503);
      assert.match(r.body.diagnosticId, /^[0-9a-f]{16}$/);
    } finally { await other.stop(); }
  });
  test("設定と接続確認", async () => {
    const config = (await app.call("/api/config")).body;
    assert.equal(config.captures, true);
    assert.equal(config.model, null);
    assert.equal(config.voices[0], "shida");
    assert.match(config.owner, /^[0-9a-f]{16}$/);
    const check = (await app.call("/api/check")).body;
    assert.deepEqual([check.ok, check.live, check.scan, check.d1, check.r2, check.trackingModel], [true, true, true, true, true, false]);
  });
});

describe("会話", () => {
  test("開始すると応答を返し、指示文は Worker 側で決める", async () => {
    const r = await open({ options:{ voice:"harema", speech:false, estimatePerson:false, instructions:"乗っ取り", model:"other" } });
    assert.equal(r.status, 201);
    assert.equal(r.body.transport.sdp, "v=0 answer");
    const { session, transport } = app.calls[0].body;
    assert.equal(transport.sdp, SDP);
    assert.equal(session.model, "gpt-live-1.2");
    assert.deepEqual(session.delegation, { type:"client", acknowledgement_delay_ms:800 });
    assert.equal(session.audio.output.voice, "harema");
    assert.match(session.instructions, /even if nobody is speaking/);
    assert.match(session.instructions, /音声を切っています/);
    assert.match(session.instructions, /年代や性別にも触れません/);
    assert.doesNotMatch(session.instructions, /乗っ取り/);
    assert.deepEqual([session.input, session.store], [[], false]);
    assert.equal(r.body.limits.usedSessions, 1);
  });
  test("声ありで始めたときだけ、最初にひとこと言ってもらう", async () => {
    const config = async options => { await open({ options, takeover:true }); return app.calls.at(-1).body.session; };
    const first = await config({});
    assert.deepEqual([first.input.length, first.input[0].role, first.input[0].content[0].type], [1, "developer", "input_text"]);
    assert.match(first.input[0].content[0].text, /計測を始めます/);
    const again = await config({ reconnect:true });
    assert.deepEqual(again.input, []);
    assert.match(again.instructions, /つなぎ直しました/);
  });
  test("形のおかしい要求は、OpenAI を呼ばずに断る", async () => {
    for (const body of [{ sdp:"v=0", requestId:uuid() }, { sdp:SDP, requestId:"1" }, { requestId:uuid() }]) assert.equal((await app.call("/api/session", { body })).status, 400);
    assert.equal((await app.call("/api/session", { body:{ sdp:SDP + "x".repeat(100_000), requestId:uuid() }, tooBig:true })).status, 413);
    assert.equal((await app.call("/api/session", { body:"{", raw:true })).status, 400);
    assert.equal(app.calls.length, 0);
  });
  test("同時に 1 つだけ。自分の別の画面からは引き継げる", async () => {
    const first = await open(), second = await open();
    assert.deepEqual([second.status, second.body.busy, second.body.mine], [409, true, true]);
    const stranger = await app.call("/api/session", { body:{ sdp:SDP, requestId:uuid(), takeover:true }, as:await token("other@example.com") });
    assert.deepEqual([stranger.status, stranger.body.mine], [409, false]);
    assert.equal((await open({ takeover:true })).status, 201);
    const old = await app.call("/api/usage", { body:{ rid:first.rid, seconds:20 } });
    assert.deepEqual([old.body.ended, old.body.reason], [true, "replaced"]);
  });
  test("失敗した接続は回数に数えず、枠も残さない", async () => {
    const broken = await start({ openai:path => path === "/v1/live/sessions" ? new Response("{}", { status:429 }) : undefined });
    try {
      const r = await broken.call("/api/session", { body:{ sdp:SDP, requestId:uuid(), options:{} } });
      assert.equal(r.status, 429);
      assert.match(r.body.error, /照会番号/);
      assert.equal((await broken.call("/api/limits")).body.usedSessions, 0);
      assert.equal((await broken.db.prepare("SELECT COUNT(*) AS n FROM sessions").first()).n, 0);
    } finally { await broken.stop(); }
  });
  test("応答だけが失われたら、同じ会話の応答を本人だけが取り直せる", async () => {
    const { rid } = await open();
    assert.equal((await app.call("/api/recover", { body:{ rid } })).body.transport.sdp, "v=0 answer");
    assert.equal((await app.call("/api/recover", { body:{ rid }, as:await token("other@example.com") })).status, 404);
    await app.db.prepare("UPDATE answers SET expires=1").run();
    assert.equal((await app.call("/api/recover", { body:{ rid } })).status, 404);
    assert.equal(app.calls.length, 1);
  });
  test("つなぎ直すと、切れた会話を閉じてから始める", async () => {
    const first = await open(), again = await open({ previous:{ rid:first.rid, seconds:95 }, options:{ reconnect:true } });
    assert.equal(again.status, 201);
    assert.match(app.calls[1].body.session.instructions, /つなぎ直しました/);
    const row = await app.db.prepare("SELECT state, seconds, reason FROM sessions WHERE rid=?").bind(first.rid).first();
    assert.deepEqual(row, { state:"closed", seconds:95, reason:"reconnected" });
  });
  test("利用時間は増える方向だけに進み、確定値が最後に決める", async () => {
    const { rid } = await open(), post = body => app.call("/api/usage", { body:{ rid, ...body } });
    assert.equal((await post({ seconds:40 })).body.limits.usedSeconds, 40);
    assert.equal((await post({ seconds:30 })).body.limits.usedSeconds, 40);
    assert.equal((await post({ seconds:66, ended:true, reason:"user" })).body.ended, true);
    assert.equal((await post({ seconds:61, confirmed:true, ended:true })).body.limits.usedSeconds, 61);
    assert.equal((await post({ seconds:90 })).body.limits.usedSeconds, 61);
    assert.equal((await app.call("/api/usage", { body:{ rid, seconds:1 }, as:await token("other@example.com") })).status, 404);
    assert.equal((await app.db.prepare("SELECT reason FROM sessions WHERE rid=?").bind(rid).first()).reason, "user");
  });
  test("1 日の時間と回数の上限で止まる", async () => {
    const small = await start({ vars:{ DAILY_MAX_MINUTES:"1", DAILY_MAX_SESSIONS:"2" } });
    try {
      const rid = uuid(), begin = id => small.call("/api/session", { body:{ sdp:SDP, requestId:id, options:{} } });
      assert.equal((await begin(rid)).status, 201);
      const over = await small.call("/api/usage", { body:{ rid, seconds:60 } });
      assert.deepEqual([over.body.ended, over.body.reason], [true, "daily_limit"]);
      const blocked = await begin(uuid());
      assert.equal(blocked.status, 429);
      assert.match(blocked.body.error, /利用時間の上限（1 分）/);
      await small.db.prepare("UPDATE sessions SET seconds=1").run();
      assert.equal((await begin(uuid())).status, 201);
      await small.db.prepare("UPDATE sessions SET state='closed'").run();
      assert.match((await begin(uuid())).body.error, /回数の上限（2 回）/);
    } finally { await small.stop(); }
  });
  test("連絡の途絶えた会話は、枠を返す", async () => {
    const { rid } = await open();
    await app.db.prepare("UPDATE sessions SET last_seen=last_seen-200000").run();
    assert.equal((await open()).status, 201);
    assert.equal((await app.db.prepare("SELECT reason FROM sessions WHERE rid=?").bind(rid).first()).reason, "unreported");
  });
});

describe("画像の判定", () => {
  const image = "data:image/jpeg;base64," + Buffer.from(jpeg()).toString("base64");
  test("計測中の会話だけが使え、決められた形で返る", async () => {
    assert.equal((await app.call("/api/scan", { body:{ rid:uuid(), image } })).status, 409);
    const { rid } = await open();
    assert.equal((await app.call("/api/scan", { body:{ rid, image }, as:await token("other@example.com") })).status, 409);
    const r = await app.call("/api/scan", { body:{ rid, image, heard:"戦闘力は？", known:[{ tag:"A", text:"男性・眼鏡" }, { tag:"悪い", text:"x" }], estimatePerson:true } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.subjects, [subject]);
    assert.deepEqual(r.body.tokens, { input:4100, output:210 });
    const sent = app.calls.at(-1).body;
    assert.equal(sent.model, "gpt-6-luna");
    assert.equal(sent.store, false);
    assert.equal(sent.text.format.strict, true);
    assert.equal(sent.input[0].content[1].image_url, image);
    assert.match(sent.input[0].content[0].text, /A: 男性・眼鏡/);
    assert.doesNotMatch(sent.input[0].content[0].text, /悪い/);
    assert.match(sent.instructions, /frieza_1st_form: フリーザ/);
    assert.equal(r.body.subjects.length, 1);
  });
  test("酔っ払い度では、手がかりだけを尋ねる指示と形に替え、年代や性別は尋ねない", async () => {
    const { rid } = await open({ options:{ mode:"tipsy" } }), live = app.calls.at(-1).body.session;
    assert.match(live.instructions, /映った大人や動物の「酔っ払い度」/);
    assert.match(live.instructions, /一人にしないこと.*119 番/);
    assert.match(live.instructions, /お酒を勧めません/);
    assert.match(live.instructions, /飲んだら運転しないでください/);
    assert.doesNotMatch(live.instructions, /武器/);
    const person = { kind:"person", cues:["drink"] }, speech = [{ cue:"deny", quote:"酔ってない" }];
    scanAnswer = () => message(JSON.stringify({ subjects:[person], speech }));
    const r = await app.call("/api/scan", { body:{ rid, image, mode:"tipsy", heard:"酔ってないよ", estimatePerson:true } });
    assert.deepEqual([r.body.subjects, r.body.speech, r.body.feast], [[person], speech, false]);
    const sent = app.calls.at(-1).body, asked = Object.keys(sent.text.format.schema.properties.subjects.items.properties);
    assert.deepEqual([sent.text.format.name, sent.text.format.strict, sent.store], ["tipsy_report", true, false]);
    for (const key of ["age", "gender", "build", "muscle"]) assert.ok(!asked.includes(key), key);
    assert.match(sent.instructions, /顔の赤さ、目つき、眠そうな様子/);
    assert.match(sent.instructions, /小学生以下の子どもにはっきり見えるときだけ/);
    assert.match(sent.input[0].content[0].text, /酔ってないよ/);
    // 知らない値は、戦闘力として扱う
    scanAnswer = () => message('{"subjects":[]}');
    const other = await app.call("/api/scan", { body:{ rid, image, mode:"別のもの" } });
    assert.equal(app.calls.at(-1).body.text.format.name, "subject_report");
    assert.equal(other.body.speech, undefined);
  });
  test("推定しない設定では、人の年代や性別を答えさせない", async () => {
    const { rid } = await open();
    await app.call("/api/scan", { body:{ rid, image, estimatePerson:false } });
    assert.match(app.calls.at(-1).body.instructions, /age と gender は必ず unknown/);
  });
  test("壊れた画像や、読めない答えは断る", async () => {
    const { rid } = await open();
    for (const bad of ["", "data:image/png;base64,AAAA", "data:image/jpeg;base64,AAAA", "https://example.com/a.jpg"]) assert.equal((await app.call("/api/scan", { body:{ rid, image:bad } })).status, 400);
    scanAnswer = () => message("{");
    assert.equal((await app.call("/api/scan", { body:{ rid, image } })).status, 502);
    scanAnswer = () => ({ status:"incomplete", output:[] });
    assert.equal((await app.call("/api/scan", { body:{ rid, image } })).status, 502);
    scanAnswer = () => ({ status:"completed", output:[{ type:"message", content:[{ type:"refusal", refusal:"no" }] }] });
    assert.deepEqual((await app.call("/api/scan", { body:{ rid, image } })).body, { subjects:[], refused:true });
  });
  test("1 日の回数を超えたら、OpenAI を呼ばない", async () => {
    const small = await start({ vars:{ DAILY_MAX_SCANS:"2" }, openai:path => path === "/v1/responses" ? message('{"subjects":[]}') : undefined });
    try {
      const rid = uuid();
      await small.call("/api/session", { body:{ sdp:SDP, requestId:rid, options:{} } });
      const results = await Promise.all([1, 2, 3, 4].map(() => small.call("/api/scan", { body:{ rid, image } })));
      assert.deepEqual(results.map(r => r.status).sort(), [200, 200, 429, 429]);
      assert.equal(small.calls.filter(c => c.path === "/v1/responses").length, 2);
      assert.deepEqual((await small.call("/api/limits")).body.actions.scan, { used:2, max:2 });
    } finally { await small.stop(); }
  });
});

describe("撮影の保管", () => {
  const reading = (extra = {}) => ({ subjectId:uuid(), kind:"person", change:"new", characterId:null, power:216, previousPower:100, displayJa:"216", displayEn:"216", titleJa:"男性", titleEn:"Male", traitsJa:"竹刀", traitsEn:"Bamboo sword", previousJa:"100", previousEn:"100", ...extra });
  const form = (meta = {}, image = jpeg(), thumb = jpeg(200, 9)) => {
    const f = new FormData(), full = { id:uuid(), takenAt:Date.now(), width:1280, height:720, source:"camera", reason:"new", readings:[reading()], ...meta };
    f.set("meta", JSON.stringify(full)); f.set("image", new Blob([image], { type:"image/jpeg" })); f.set("thumb", new Blob([thumb], { type:"image/jpeg" }));
    return { f, meta:full };
  };
  const save = async (...args) => { const { f, meta } = form(...args); return { meta, ...await app.call("/api/captures", { body:f, tooBig:args[1]?.length > 3_200_000 }) }; };

  const ownerOf = async () => (await app.call("/api/config")).body;

  test("保存、一覧、画像の取得、削除", async () => {
    const saved = await save({ takenAt:Date.UTC(2026, 11, 25, 3, 4, 5) });
    assert.equal(saved.status, 201);
    const keys = (await app.bucket.list()).objects.map(o => o.key);
    assert.equal(keys.length, 2);
    assert.match(keys[0], /^captures\/[0-9a-f]{16}\/2026-12-25\/120405-[0-9a-f]{8}\.jpg$/);
    assert.doesNotMatch(keys.join(), /example/);
    const list = (await app.call("/api/captures")).body;
    assert.deepEqual([list.total.n, list.next, list.captures[0].power, list.captures[0].readings[0].titleJa], [1, null, 216, "男性"]);
    const path = `/api/captures/${saved.meta.id}`, image = await app.call(path + "/image");
    assert.deepEqual([image.status, image.headers.get("Content-Type"), image.body.length], [200, "image/jpeg", 600]);
    assert.equal((await app.call(path + "/thumb")).body.length, 200);
    assert.equal((await app.call(path + "/image", { headers:{ "If-None-Match":image.headers.get("ETag") } })).status, 304);
    const gone = await app.call("/api/captures/delete", { body:{ ids:[saved.meta.id, uuid()] } });
    assert.deepEqual(gone.body.deleted, [saved.meta.id]);
    assert.equal((await app.bucket.list()).objects.length, 0);
    assert.equal((await app.db.prepare("SELECT COUNT(*) AS n FROM readings").first()).n, 0);
  });
  test("ほかの人の画像は、見ることも消すこともできない", async () => {
    const { meta } = await save(), as = await token("other@example.com");
    assert.equal((await app.call("/api/captures", { as })).body.captures.length, 0);
    assert.equal((await app.call(`/api/captures/${meta.id}/image`, { as })).status, 404);
    assert.deepEqual((await app.call("/api/captures/delete", { body:{ ids:[meta.id] }, as })).body.deleted, []);
    assert.equal((await app.call("/api/captures", { body:form({ id:meta.id }).f, as })).status, 409);
    assert.equal((await app.call(`/api/captures/${meta.id}/image`)).status, 200);
    await app.call("/api/captures/delete", { body:{ ids:[meta.id] } });
  });
  test("送り直しても二重に保存しない", async () => {
    const { f, meta } = form(), again = form({ id:meta.id });
    assert.equal((await app.call("/api/captures", { body:f })).status, 201);
    assert.equal((await app.call("/api/captures", { body:again.f })).status, 200);
    assert.equal((await app.call("/api/captures")).body.total.n, 1);
    assert.equal((await app.call("/api/limits")).body.actions.capture.used, 1);
    await app.call("/api/captures/delete", { body:{ ids:[meta.id] } });
  });
  test("並べ替え、絞り込み、続きの読み込み", async () => {
    const owner = (await app.call("/api/config")).body.owner, subjectId = uuid(), at = Date.UTC(2026, 11, 1);
    const rows = Array.from({ length:85 }, (_, i) => ({ id:uuid(), at:at + Math.floor(i / 2) * 1000, power:i % 7 ? i * 3 : null, kind:i % 5 ? "person" : "animal" }));
    for (let i = 0; i < rows.length; i += 25) await app.db.batch(rows.slice(i, i + 25).flatMap(r => [
      app.db.prepare("INSERT INTO captures VALUES (?,?,?,?,10,10,5,'camera','new',?,0)").bind(r.id, owner, r.at, "k" + r.id, r.power),
      app.db.prepare("INSERT INTO readings(capture_id,position,subject_id,kind,change,power,display_ja,display_en,title_ja,title_en) VALUES (?,0,?,?,'new',?,'','','','')").bind(r.id, r.power === 9 ? subjectId : uuid(), r.kind, r.power),
    ]));
    for (const query of ["", "sort=power"]) {
      const seen = [];
      let next = null;
      do {
        const page = (await app.call(`/api/captures?${query}${next ? "&cursor=" + next : ""}`)).body;
        seen.push(...page.captures); next = page.next;
      } while (next);
      assert.equal(new Set(seen.map(c => c.id)).size, 85);
      const values = seen.map(c => query ? c.power ?? -1 : c.takenAt);
      assert.deepEqual(values, values.toSorted((a, b) => b - a));
    }
    assert.equal((await app.call("/api/captures?kind=animal")).body.captures.length, 17);
    assert.equal((await app.call("/api/captures?subject=" + subjectId)).body.captures.length, 1);
  });
  test("酔っ払い度は戦闘力と別の列に残し、それぞれの順に並べられる", async () => {
    const drunk = tipsy => reading({ mode:"tipsy", power:999, previousPower:5, tipsy, previousTipsy:20, displayJa:String(tipsy), traitsJa:"ごきげん風・ジョッキ／映像だけ" });
    const at = Date.UTC(2026, 11, 26), saved = [];
    for (const [i, r] of [drunk(48), reading({ power:300 }), drunk(85), drunk(101)].entries()) saved.push((await save({ takenAt:at + i * 1000, readings:[r] })).meta.id);
    const ids = async query => (await app.call("/api/captures?" + query)).body.captures.map(c => c.id);
    assert.deepEqual((await ids("sort=tipsy")).slice(0, 2), [saved[2], saved[0]]);
    assert.equal((await ids("sort=power"))[0], saved[1]);
    assert.deepEqual(await ids(""), saved.toReversed());
    const all = (await app.call("/api/captures")).body.captures, first = all.find(c => c.id === saved[0]);
    assert.deepEqual([first.power, first.readings[0].mode, first.readings[0].power, first.readings[0].tipsy, first.readings[0].previousTipsy], [null, "tipsy", null, 48, 20]);
    assert.deepEqual([all.find(c => c.id === saved[1]).readings[0].mode, all.find(c => c.id === saved[1]).readings[0].tipsy], ["power", null]);
    assert.equal(all.find(c => c.id === saved[3]).readings[0].tipsy, null);
    assert.ok(all.every(c => !("place" in c)));
    await app.call("/api/captures/delete", { body:{ ids:saved } });
  });
  test("前の版で作った表には列だけを足し、すでにある記録は変えない", async () => {
    const old = await start();
    try {
      const schema = readFileSync(new URL("../src/schema.sql", import.meta.url), "utf8").replace(/^\s*--.*$/gm, "").replace(/\n\s*(?:mode|tipsy|previous_tipsy) [^\n]*/g, "");
      assert.doesNotMatch(schema, /tipsy/);
      await old.db.batch(schema.split(";").map(s => s.trim()).filter(Boolean).map(s => old.db.prepare(s)));
      const { owner } = await ownerOf(), id = uuid();
      await old.db.batch([
        old.db.prepare("INSERT INTO captures VALUES (?,?,1764900000000,'k',10,10,5,'camera','new',216,0)").bind(id, owner),
        old.db.prepare("INSERT INTO readings(capture_id,position,subject_id,kind,change,power,display_ja,display_en,title_ja,title_en) VALUES (?,0,?,'person','new',216,'216','216','男性','Male')").bind(id, uuid()),
      ]);
      // 同時に来ても、足し終わる
      const lists = await Promise.all([1, 2, 3].map(() => old.call("/api/captures")));
      for (const { status, body } of lists) assert.deepEqual([status, body.captures[0].power, body.captures[0].readings[0].mode, body.captures[0].readings[0].displayJa], [200, 216, "power", "216"]);
      assert.equal((await old.call("/api/captures", { body:form({ readings:[reading({ mode:"tipsy", tipsy:36 })] }).f })).status, 201);
    } finally { await old.stop(); }
  });
  test("画像でない物、大きすぎる物、内容のおかしい物は断る", async () => {
    assert.equal((await save({}, new Uint8Array(600))).status, 400);
    assert.equal((await save({}, jpeg(3_000_001))).status, 400);
    const big = await save({}, jpeg(3_400_000));
    assert.ok(big.status === 413 || big.reset, `413 か、読み切らずに切られるはず（${big.status}）`);
    assert.equal((await save({ id:"x" })).status, 400);
    assert.equal((await save({ readings:Array(5).fill(reading()) })).status, 400);
    assert.equal((await save({ readings:[reading({ kind:"robot" })] })).status, 400);
    assert.equal((await app.call("/api/captures", { body:{ a:1 } })).status, 415);
    assert.equal((await app.bucket.list()).objects.length, 0);
  });
  test("R2 がなければ、画面側に残すよう知らせる", async () => {
    const other = await start({ bucket:false });
    try {
      assert.equal((await other.call("/api/config")).body.captures, false);
      assert.deepEqual([(await other.call("/api/captures")).body.local, (await other.call("/api/captures", { body:form().f })).body.local], [true, true]);
      assert.equal((await other.call("/api/model/mask-tracker")).status, 404);
    } finally { await other.stop(); }
  });
});

describe("モデルの配布と定期整理", () => {
  test("R2 に置いたモデルを、版の印を付けて配る", async () => {
    await app.bucket.put("models/mask-tracker.task", new Uint8Array(5000));
    const { model } = (await app.call("/api/config")).body;
    assert.equal(model.bytes, 5000);
    const r = await app.call(model.url);
    assert.deepEqual([r.status, r.body.length, r.headers.get("Content-Length")], [200, 5000, "5000"]);
    assert.match(r.headers.get("Cache-Control"), /private.*immutable/);
    assert.equal((await app.call(model.url, { headers:{ "If-None-Match":r.headers.get("ETag") } })).status, 304);
    await app.bucket.delete("models/mask-tracker.task");
  });
  test("古い会話と、保存期間を過ぎた画像だけを片づける", async () => {
    const other = await start({ vars:{ CAPTURE_RETENTION_DAYS:"30" } });
    try {
      const { body:{ owner } } = await other.call("/api/config"), now = Date.now(), ids = [uuid(), uuid()];
      for (const [i, days] of [40, 5].entries()) {
        await other.bucket.put(`captures/${ids[i]}.jpg`, "x"); await other.bucket.put(`captures/${ids[i]}.thumb.jpg`, "x");
        await other.db.prepare("INSERT INTO captures VALUES (?,?,?,?,10,10,5,'camera','new',1,0)").bind(ids[i], owner, now - days * 86400000, `captures/${ids[i]}.jpg`).run();
      }
      await other.db.prepare("INSERT INTO sessions(rid,owner,day,created_at,last_seen,state) VALUES ('a','o','2026-01-01',0,0,'open'),('b','o','2026-01-01',0,0,'pending')").run();
      const worker = await other.mf.getWorker();
      assert.equal((await worker.scheduled({ cron:"20 18 * * *" })).outcome, "ok");
      assert.deepEqual((await other.bucket.list()).objects.map(o => o.key).sort(), [`captures/${ids[1]}.jpg`, `captures/${ids[1]}.thumb.jpg`]);
      assert.deepEqual((await other.db.prepare("SELECT rid, state FROM sessions").all()).results, [{ rid:"a", state:"closed" }]);
    } finally { await other.stop(); }
  });
});
