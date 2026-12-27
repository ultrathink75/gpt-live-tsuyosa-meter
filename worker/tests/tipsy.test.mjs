import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { Captions } from "../../public/js/captions.js";
import { MEASURES, SWITCHED } from "../../public/js/measures.js";
import { Scanner } from "../../public/js/scanner.js";
import { Settings } from "../../public/js/settings.js";
import { TipsyBoard, tipsyAnnouncement, tipsyRecord } from "../../public/js/tipsy-board.js";
import { GAUGES, basisOf, titleOf, traitsOf, valueText } from "../../public/shared/reading.js";
import { SPEECH_CUES, TIPSY_RULE, TIPSY_SCHEMA, VIDEO_CUES, alertOf, computeTipsy, confirmCues, cueName, isConditionTrait, linkSpeech, normalizeTipsy, tipsyMood, tipsyTier, usableSpeech } from "../../public/shared/tipsy.js";

const raw = (extra = {}) => ({ kind:"person", track:"", box:[100, 100, 400, 900], age_group:"adult", resting:false, talking:false, cues:[], drink_ja:"", drink_en:"", name_ja:"", name_en:"", traits_ja:["白いシャツ", "眼鏡"], traits_en:["White shirt", "Glasses"], ...extra });
const seen = (...list) => normalizeTipsy({ subjects:list.map(raw) }).seen;
const score = (video, speech) => computeTipsy({ video, speech }).score;
const line = (text, to = 10_000) => ({ text, from:to - 1000, to });

describe("酔っ払い度の決め方", () => {
  test("手がかりが重なるほど上がり、100 は超えない", () => {
    assert.deepEqual([score([]), score(["drink"]), score(["drink", "cheers"]), score(["drink", "cheers", "tie_on_head"])], [0, 20, 36, 62]);
    assert.equal(score(["drink", "cheers", "tie_on_head"], ["deny"]), 75);
    assert.equal(score(["cheers", "drink"]), score(["drink", "cheers"]));
    assert.equal(score(["drink", "drink"]), 20);
    const all = score(VIDEO_CUES, SPEECH_CUES);
    assert.ok(all > 90 && all <= 100);
  });
  test("話は足すだけ。映像の分と話の分の合計が、画面の数値と一致する", () => {
    for (const video of [[], ["drink"], ["drink", "singing"], VIDEO_CUES]) for (const speech of [[], ["deny"], ["again", "love"], SPEECH_CUES]) {
      const r = computeTipsy({ video, speech });
      assert.equal(r.fromVideo + r.fromSpeech, r.score);
      assert.ok(r.score >= computeTipsy({ video }).score);
    }
  });
  test("飲む量や杯数、顔色や年代は、係数にも質問にも入れない", () => {
    const asked = JSON.stringify([Object.keys(TIPSY_RULE.video), Object.keys(TIPSY_RULE.speech), Object.keys(TIPSY_SCHEMA.properties.subjects.items.properties)]);
    assert.doesNotMatch(asked, /empt|count|amount|face|eye|gait|stagger|slur|emotion|gender|"age"|build/);
  });
  test("段階。低い数値を「しらふ」と呼ばない", () => {
    assert.deepEqual([0, 19, 20, 40, 60, 80, 100].map(s => tipsyMood(s, "ja")), ["まだまだ", "まだまだ", "ほろ酔い", "ごきげん", "千鳥足", "大トラ", "大トラ"]);
    for (const s of [0, 20, 40, 60, 80]) assert.doesNotMatch(tipsyMood(s, "ja") + tipsyMood(s, "en"), /しらふ|素面|sober/i);
    assert.deepEqual([null, 0, 45, 60, 80].map(tipsyTier), ["none", "calm", "active", "strong", "extreme"]);
    assert.deepEqual([0, 50, 100].map(GAUGES.tipsy.position), [0, 0.5, 1]);
    for (const c of [...VIDEO_CUES, "feast", ...SPEECH_CUES]) for (const l of ["ja", "en"]) assert.notEqual(cueName(c, l), c);
  });
  test("判定モデルに渡すスキーマは、構造化出力の決まりを満たす", () => {
    const visit = s => { if (s.type === "object") { assert.equal(s.additionalProperties, false); assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort()); Object.values(s.properties).forEach(visit); } if (s.type === "array") visit(s.items); };
    visit(TIPSY_SCHEMA);
  });
});

describe("測らない相手と、出さない言葉", () => {
  test("未成年に見える人と、突っ伏している人だけは点数を付けない。ほかの相手は測る", () => {
    const r = normalizeTipsy({ subjects:[raw({ age_group:"young", cues:["cheers"] }), raw({ resting:true, cues:["drink"] }), raw({ cues:["drink"] }), raw({ age_group:undefined })] });
    assert.deepEqual([r.seen.length, r.young, r.resting], [1, 2, 1]);
    const read = MEASURES.tipsy.read({ subjects:[raw({ resting:true }), raw({ cues:["drink"] })], speech:[] }, { lines:[], how:{} });
    assert.deepEqual([read.care, read.seen.length], [true, 1]);
  });
  test("外すのは、小学生以下にはっきり見える子どもだけ。迷う人は大人として測るよう頼む", () => {
    assert.match(TIPSY_SCHEMA.properties.subjects.items.properties.age_group.description, /小学生以下.*迷うときも adult/);
    assert.deepEqual(seen({ age_group:"adult", cues:["drink"] }).map(o => o.video), [["drink"]]);
  });
  test("大笑いと大きな身ぶりは、軽く足す", () => {
    assert.deepEqual([score(["laughing"]), score(["big_gesture"]), score(["drink", "laughing"])], [10, 10, 28]);
    assert.deepEqual(seen({ cues:["laughing", "big_gesture"] })[0].video, ["laughing", "big_gesture"]);
  });
  test("宴会の卓が写っていれば、写っている全員に少しだけ足す", () => {
    const list = normalizeTipsy({ subjects:[raw({ cues:["drink"] }), raw({ box:[600, 100, 900, 900] })], speech:[], feast:true }).seen;
    assert.deepEqual(list.map(o => o.video), [["drink", "feast"], ["feast"]]);
    const [a, b] = new TipsyBoard().apply(list, { now:0 });
    assert.deepEqual([a.reading.tipsy, b.reading.tipsy], [26, 8]);
    assert.deepEqual(traitsOf(a.reading, "ja"), ["ほろ酔い", "飲み物", "宴会の卓"]);
    assert.deepEqual(normalizeTipsy({ subjects:[raw()], feast:"yes" }).seen[0].video, []);
  });
  test("動物も測る。手がかりがなければ 0", () => {
    const [cat, dog] = seen({ kind:"animal", age_group:"young", name_ja:"三毛猫", name_en:"Calico cat", traits_ja:[] }, { kind:"animal", cues:["party_goods"], name_ja:"柴犬", traits_ja:[] });
    assert.deepEqual([cat.kind, cat.video, dog.video], ["animal", [], ["party_goods"]]);
    const [e] = new TipsyBoard().apply([cat], { now:0 });
    assert.deepEqual([e.reading.tipsy, titleOf(e.reading, "ja"), titleOf(e.reading, "en")], [0, "三毛猫", "Calico cat"]);
    assert.equal(titleOf(new TipsyBoard().apply(seen({ kind:"animal", traits_ja:[] }), { now:0 })[0].reading, "ja"), "動物");
  });
  test("体の状態や体型、国籍への言及は、返ってきても表示しない", () => {
    for (const t of ["赤い顔", "顔が赤い", "目がうつろ", "千鳥足", "泥酔", "眠そう", "Flushed", "Red-faced", "Slurring", "小太り", "日本人"]) assert.ok(isConditionTrait(t), t);
    for (const t of ["白いシャツ", "赤いネクタイ", "紺のスーツ", "眼鏡", "Red tie", "White shirt"]) assert.ok(!isConditionTrait(t), t);
    const [o] = seen({ traits_ja:["赤い顔", "紺のスーツ"], traits_en:["Red face", "Navy suit"], name_ja:"山田太郎" });
    assert.deepEqual([o.traitsJa, o.nameJa], [["紺のスーツ"], ""]);
  });
  test("壊れた答えは既定に直す", () => {
    const [o] = seen({ cues:["drink", "drink", "飲みすぎ", null], drink_ja:"ジョッキ", track:"AB" });
    assert.deepEqual([o.video, o.drinkJa, o.track], [["drink"], "ジョッキ", ""]);
    assert.equal(seen({ cues:[], drink_ja:"ジョッキ" })[0].drinkJa, "");
    assert.deepEqual(normalizeTipsy(null), { seen:[], young:0, resting:0 });
  });
});

describe("だれの話か", () => {
  const one = seen({}), second = { box:[600, 100, 900, 900] };
  const why = (list, lines, how) => { const r = linkSpeech(list, lines, how); return [r.index, r.why]; };
  test("話しているのが見えた人が 1 人ならその人、そうでなければいちばん大きく写っている人の分にする", () => {
    assert.deepEqual(why(one, [line("酔ってない")]), [0, "linked"]);                          // 撮っている人の声でも、写っている人の分にする
    assert.deepEqual(why(seen({}, { ...second, talking:true }), [line("酔ってない")]), [1, "linked"]);
    assert.deepEqual(why(seen({}, second), [line("酔ってない")]), [0, "linked"]);
    assert.deepEqual(why(seen({ talking:true }, { ...second, talking:true }), [line("酔ってない")]), [0, "linked"]);
    assert.deepEqual(why(seen({}, { ...second, talking:true }), [line("酔ってない")], { owner:"subject" }), [0, "linked"]);
  });
  test("声がない、使わない設定、だれも写っていないとき", () => {
    assert.deepEqual(why(one, []), [-1, "silent"]);
    assert.deepEqual(why(one, [line("酔ってない")], { owner:"off" }), [-1, "off"]);
    assert.deepEqual(why([], [line("酔ってない")]), [-1, "unknown"]);
    assert.deepEqual(linkSpeech(one, [line("酔った", 1000), line("もう一杯")]).lines.map(l => l.text), ["酔った", "もう一杯"]);
  });
  test("計測の頼みと、回り込んだアプリの声は、根拠にしない", () => {
    const app = "ジョッキで乾杯、36。ほろ酔い風。酔っ払い度は、飲んだら運転しないでください";
    assert.deepEqual(usableSpeech([line("酔っ払い度は？"), line("もう一杯！測って"), line("ジョッキで乾杯 36"), line("えー、ほろ酔い風")], app).map(l => l.text), ["もう一杯！", "えー、ほろ酔い風"]);
    assert.deepEqual(usableSpeech([line("測って")]), []);
  });
  test("根拠の言葉が、文字起こしに本当にある手がかりだけを使う", () => {
    const lines = [line("いやいや、酔ってないって！")];
    assert.deepEqual(confirmCues([{ cue:"deny", quote:"酔ってないって" }, { cue:"again", quote:"もう一杯" }, { cue:"love", quote:"" }, { cue:"hack", quote:"酔ってない" }, null], lines), ["deny"]);
    assert.deepEqual(confirmCues("x", lines), []);
  });
});

describe("遊びを止める言葉", () => {
  test("体調の訴えと、運転の話を聞き分ける", () => {
    for (const t of ["気持ち悪い", "吐きそう", "息が苦しい", "救急車呼んで", "頭を打った"]) assert.equal(alertOf(t), "care", t);
    for (const t of ["車で帰るわ", "運転して帰る", "自転車で帰ろう"]) assert.equal(alertOf(t), "drive", t);
    for (const t of ["代行で車で帰る", "運転しないよ", "もう一杯", "電車で帰る", "タクシーで帰る", "気持ちいい", "歩いて帰る"]) assert.equal(alertOf(t), null, t);
    const read = MEASURES.tipsy.read({ subjects:[raw({ cues:["drink"] })], speech:[] }, { lines:[line("ちょっと気持ち悪い")], how:{} });
    assert.deepEqual([read.care, read.seen.length], [true, 1]);
  });
});

describe("酔っ払い度の計測盤", () => {
  const box = { x:0.1, y:0.1, w:0.3, h:0.8 }, at = (e, b = box) => new Map([[e.subject.id, b]]);
  test("手がかりが増えると測り直し、同じなら黙っている", () => {
    const b = new TipsyBoard(), [first] = b.apply(seen({ cues:["drink"], drink_ja:"ジョッキ", drink_en:"Beer mug" }), { now:0 });
    assert.deepEqual([first.change, first.reading.tipsy, first.reading.power, titleOf(first.reading, "ja"), titleOf(first.reading, "en")], ["new", 20, null, "白いシャツの人", "White shirt"]);
    assert.deepEqual(traitsOf(first.reading, "ja"), ["ほろ酔い", "ジョッキ"]);
    assert.equal(basisOf(first.reading, "ja"), "映像だけ（話は聞こえず）");
    assert.equal(b.apply(seen({ cues:["drink"] }), { now:3000, tracked:at(first) })[0].change, "same");
    const [more] = b.apply(seen({ cues:["drink", "cheers"], traits_ja:["シャツ"] }), { now:6000, tracked:at(first), speech:{ index:0, cues:["deny"], why:"linked" } });
    assert.deepEqual([more.change, more.reading.tipsy, more.reading.previous.tipsy, titleOf(more.reading, "ja")], ["changed", 58, 20, "白いシャツの人"]);
    assert.equal(basisOf(more.reading, "ja"), "映像 36＋話 22");
    assert.match(tipsyAnnouncement([more]), /白いシャツの人、「酔ってない」宣言、.*酔っ払い度は 58、ごきげん。前の 20 から上がった/);
    assert.match(tipsyAnnouncement([more]), /もっと飲むようには勧めない/);
    assert.match(b.summary(), /左の白いシャツの人・眼鏡（酔っ払い度 58、/);
  });
  test("話の手がかりは、話した人にだけ、しばらく残る", () => {
    const b = new TipsyBoard(), both = () => seen({ cues:["drink"] }, { box:[600, 100, 900, 900], cues:["drink"], traits_ja:["紺のスーツ"], traits_en:["Navy suit"] });
    const [l, r] = b.apply(both(), { now:0, speech:{ index:1, cues:["confess"], why:"linked" } });
    assert.deepEqual([l.reading.tipsy, r.reading.tipsy], [20, 44]);
    const tracked = new Map([[l.subject.id, l.subject.box], [r.subject.id, r.subject.box]]);
    assert.equal(b.apply(both(), { now:60_000, tracked })[1].change, "same");
    const [, later] = b.apply(both(), { now:130_000, tracked });
    assert.deepEqual([later.change, later.reading.tipsy], ["changed", 20]);
  });
  test("だれの話か分からないときは、理由を添えて映像だけで出す", () => {
    const [e] = new TipsyBoard().apply(seen({ cues:["drink"] }), { now:0, speech:{ index:-1, cues:[], why:"unknown" } });
    assert.deepEqual([basisOf(e.reading, "ja"), basisOf(e.reading, "en")], ["映像だけ（話した人が不明）", "Video only (speaker unclear)"]);
  });
  test("アルバムの記録に、発言の言葉そのものは入れない", () => {
    const b = new TipsyBoard(), [e] = b.apply(seen({ cues:["drink"] }), { now:0, speech:{ index:0, cues:["deny"], why:"linked" } }), r = tipsyRecord(e);
    assert.deepEqual([r.mode, r.tipsy, r.power, r.displayJa, r.kind], ["tipsy", 48, null, "48", "person"]);
    assert.equal(r.traitsJa, "ごきげん・「酔ってない」宣言・飲み物／映像 20＋話 28");
    assert.equal(valueText(e.reading, "ja"), "48");
  });
  test("GPT-Live に渡す一覧と切り替えの指示は、500 トークンに収まる長さ", () => {
    const b = new TipsyBoard(), cues = VIDEO_CUES;
    b.apply(normalizeTipsy({ subjects:[0, 1, 2, 3].map(i => raw({ box:[i * 240, 100, i * 240 + 200, 900], cues, traits_ja:["長い名前の青いシャツ", "とても大きな眼鏡"] })) }).seen, { now:0 });
    for (const t of [b.summary(), ...Object.values(SWITCHED)]) assert.ok(t.length < 420, String(t.length));
  });
});

describe("計測の流れ", () => {
  const run = async ({ mode = "tipsy", report, lines = [], voice = false }) => {
    const said = [], events = [], link = { say:t => said.push(["say", t]), think:t => said.push(["think", t]) };
    const s = new Scanner({ board:MEASURES[mode].board(), tracks:{ positions:() => new Map(), anchor:async () => true, drop() {} }, grab:async () => ({ time:performance.now(), at:0, still:null, image:"x" }),
      scan:async r => { events.push(["scan", r.mode, r.heard]); return report; }, heard:() => "前の聞き取り", estimatePerson:() => true, mode:() => mode, talk:at => ({ lines:lines.map(t => ({ text:t, from:at - 900, to:at - 100 })), how:{ at } }), link:() => link, speech:() => true });
    for (const t of ["result", "care", "young", "trouble"]) s.on(t, d => events.push([t, d]));
    s.request({ id:"d1", voice });
    for (let i = 0; i < 100 && s.running; i++) await new Promise(r => setTimeout(r, 5));
    return { said, events, of:t => events.filter(e => e[0] === t) };
  };
  test("映像と話を合わせ、結果を声で伝える", async () => {
    const r = await run({ report:{ subjects:[raw({ cues:["drink"], talking:true })], speech:[{ cue:"again", quote:"もう一杯" }] }, lines:["もう一杯いこう"] });
    assert.deepEqual(r.of("scan")[0].slice(1), ["tipsy", "もう一杯いこう"]);
    assert.equal(r.of("result")[0][1].entries[0].reading.tipsy, 36);
    assert.match(r.said.find(s => s[0] === "say")[1], /酔っ払い度は 36/);
  });
  test("突っ伏した人がいたら、その人は測らずに気づかう案内を先に伝え、ほかの人は測る", async () => {
    const r = await run({ report:{ subjects:[raw({ cues:["cheers"] }), raw({ resting:true })], speech:[] } });
    assert.deepEqual([r.of("care").length, r.of("result").length, r.of("result")[0][1].entries.length], [1, 1, 1]);
    assert.match(r.said[0][1], /一人にせず.*119.*酔っ払い度は 20/);
  });
  test("未成年に見える人だけなら、測らずに知らせる", async () => {
    const r = await run({ report:{ subjects:[raw({ age_group:"young" })], speech:[] }, voice:true });
    assert.equal(r.of("young").length, 1);
    assert.match(r.said[0][1], /大人がいないため/);
  });
  test("戦闘力では、これまでと同じ頼み方をする", async () => {
    const r = await run({ mode:"power", report:{ subjects:[] }, lines:["酔ってない"] });
    assert.deepEqual(r.of("scan")[0].slice(1), ["power", "前の聞き取り"]);
  });
});

describe("字幕と設定", () => {
  test("発言を間で分け、アプリの声とは別に覚える", () => {
    const c = new Captions(null);
    c.add({ who:"you", text:"もう" }, 1000); c.add({ who:"you", text:"一杯" }, 1500); c.add({ who:"ai", text:"計測を始めます" }, 2000); c.add({ who:"you", text:"酔ってない" }, 9000);
    assert.deepEqual(c.utterances(9500).map(u => [u.text, u.from, u.to]), [["もう一杯", 1000, 1500], ["酔ってない", 9000, 9000]]);
    assert.equal(c.said(9500), "計測を始めます");
    assert.deepEqual(c.utterances(52_000).map(u => u.text), ["酔ってない"]);
    c.forget();
    assert.deepEqual([c.utterances(9500), c.said(9500)], [[], ""]);
  });
  test("「酔っ払い度は？」は、酔っ払い度のときだけ計測の頼みになる", () => {
    const c = new Captions(null);
    c.add({ who:"you", text:"酔っ払い度は？" }, 1000);
    assert.equal(c.asking(1100), false);
    c.mode = "tipsy";
    assert.equal(c.asking(1100), true);
  });
  test("はじめは戦闘力。知らない値は使わない", () => {
    assert.equal(new Settings(null).get("mode"), "power");
    assert.equal(new Settings({ getItem:() => '{"mode":"x","voiceOwner":"y"}' }).get("mode"), "power");
    assert.equal(new Settings({ getItem:() => '{"mode":"tipsy"}' }).get("mode"), "tipsy");
  });
});
