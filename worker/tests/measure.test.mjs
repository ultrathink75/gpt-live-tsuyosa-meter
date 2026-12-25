import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { Board, announcement, iou, readingRecord } from "../../public/js/board.js";
import { CHARACTERS, CHARACTER_BY_ID, familyOf } from "../../public/shared/characters.js";
import { formatPower, readingText, splitDisplay, subjectTitle, subjectTraits } from "../../public/shared/format.js";
import { REPORT_SCHEMA, confirmDeclared, isPrivateTrait, normalizeBox, normalizeReport } from "../../public/shared/observation.js";
import { computePower, meterPosition, powerTier } from "../../public/shared/power.js";
import { buildCharacters } from "../../scripts/build-characters.mjs";

const raw = (extra = {}) => ({ kind:"person", track:"", box:[100, 100, 400, 900], character_id:"none", size:"human", build:5, muscle:5, weapon:"none", weapon_ja:"", weapon_en:"",
  stance:"relaxed", age:"30s", gender:"male", name_ja:"", name_en:"", traits_ja:["眼鏡"], traits_en:["Glasses"], declared_source:"none", declared_ja:"", declared_en:"", ...extra });
const seen = (extra, options) => normalizeReport({ subjects:[raw(extra)] }, options);
const box = { x:0.1, y:0.1, w:0.3, h:0.8 };

describe("戦闘力の決め方", () => {
  test("平均的な大人が 100。武器と構えで上がる", () => {
    assert.equal(computePower({}), 100);
    assert.equal(computePower({ weapon:"melee" }), 180);
    assert.equal(computePower({ weapon:"melee", stance:"ready" }), 216);
    assert.equal(computePower({ size:"small" }), 20);
    assert.equal(computePower({ size:"giant" }), 2500);
    assert.ok(computePower({ build:9, muscle:9 }) > 1000);
    assert.equal(computePower({ size:"tiny", build:0, muscle:0 }), 1);
  });
  test("メーターの振れは単調で、0〜1 に収まる", () => {
    let last = -1;
    for (const p of [0, 1, 20, 100, 216, 1000, 10000, 530000, 1e8, 1e9, 1e12]) { const v = meterPosition(p); assert.ok(v >= last && v >= 0 && v <= 1); last = v; }
    assert.deepEqual([null, 20, 216, 5000, 530000].map(powerTier), ["none", "calm", "active", "strong", "extreme"]);
  });
});

describe("一覧表", () => {
  test("公開している CSV と、アプリが使う一覧が一致する", () => {
    const read = name => readFileSync(new URL("../../data/" + name, import.meta.url), "utf8");
    assert.deepEqual(buildCharacters(read("characters.csv"), read("characters-none.csv")), CHARACTERS);
  });
  test("フリーザの第一形態は 53万", () => {
    const f = CHARACTER_BY_ID.get("frieza_1st_form");
    assert.deepEqual([f.name, f.form, f.display.ja, f.display.en, f.value], ["フリーザ", "第一形態", "53万", "530,000", 530000]);
    assert.equal(familyOf("frieza_1st_form"), familyOf("frieza_final_form"));
    assert.equal(new Set(CHARACTERS.map(c => c.id)).size, CHARACTERS.length);
  });
  test("判定モデルに渡すスキーマは、構造化出力の決まりを満たす", () => {
    const visit = s => {
      if (s.type === "object") { assert.equal(s.additionalProperties, false); assert.deepEqual([...s.required].sort(), Object.keys(s.properties).sort()); Object.values(s.properties).forEach(visit); }
      if (s.type === "array") visit(s.items);
    };
    visit(REPORT_SCHEMA);
    const ids = REPORT_SCHEMA.properties.subjects.items.properties.character_id.enum;
    assert.ok(ids.length <= 500 && ids.join("").length < 15000);
  });
});

describe("表示の文字", () => {
  test("日本語は万と億で区切る", () => {
    assert.deepEqual([216, 10000, 84853, 530000, 150000000].map(n => formatPower(n, "ja")), ["216", "1万", "8万4,853", "53万", "1億5,000万"]);
    assert.equal(formatPower(530000, "en"), "530,000");
  });
  test("数字と単位を分ける", () => {
    assert.deepEqual(splitDisplay("53万").parts, [{ digits:"53", unit:"万" }]);
    assert.deepEqual(splitDisplay("最大18万"), { prefix:"最大", parts:[{ digits:"18", unit:"万" }], suffix:"", text:"" });
    assert.equal(splitDisplay("8,000以上").suffix, "以上");
    assert.equal(splitDisplay("公式値なし").text, "公式値なし");
  });
  test("見た目の印象には「くらい」を付け、英語へすぐ切り替えられる", () => {
    const [o] = seen({ weapon:"melee", weapon_ja:"竹刀", weapon_en:"Bamboo sword", stance:"ready" });
    assert.equal(subjectTitle(o, null, "ja"), "30歳代くらい・男性");
    assert.equal(subjectTitle(o, null, "en"), "Male, about 30s");
    assert.deepEqual(subjectTraits(o, null, "ja"), ["竹刀", "構え", "眼鏡"]);
    assert.deepEqual(subjectTraits(o, null, "en"), ["Bamboo sword", "On guard", "Glasses"]);
  });
});

describe("判定結果の検証", () => {
  test("枠を 0〜1 に直し、順序の取り違えも直す", () => {
    const b = normalizeBox([400, 900, 100, 100]);
    assert.ok(Math.abs(b.x - 100 / 999) < 1e-9 && Math.abs(b.h - 800 / 999) < 1e-9);
    for (const bad of [null, [1, 2, 3], ["a", 1, 2, 3], [5, 5, 6, 6]]) assert.equal(normalizeBox(bad), null);
  });
  test("国籍や体型は、返ってきても表示しない", () => {
    for (const t of ["日本人", "アジア系", "イタリア人", "Asian man", "Japanese", "小太り", "細身", "Overweight", "関西出身", "車椅子"]) assert.ok(isPrivateTrait(t), t);
    for (const t of ["眼鏡", "黒いスーツ", "赤い帽子", "剣道着", "White shirt", "Black jacket", "リュック", "名札"]) assert.ok(!isPrivateTrait(t), t);
    assert.deepEqual(seen({ traits_ja:["日本人", "眼鏡"], traits_en:["Japanese", "Glasses"] })[0].traitsJa, ["眼鏡"]);
  });
  test("人の名前は捨て、推定しない設定では体と年代を平均に戻す", () => {
    const [o] = seen({ name_ja:"山田太郎", build:9, muscle:9 }, { estimatePerson:false });
    assert.deepEqual([o.nameJa, o.build, o.muscle, o.age, o.gender], ["", 5, 5, "unknown", "unknown"]);
    assert.equal(computePower(o), 100);
  });
  test("「日本人男性」と出すのは、本人が名乗ったか字幕にあるときだけ", () => {
    assert.equal(seen({ declared_ja:"日本人男性 30歳代" })[0].declaredJa, "");
    assert.equal(seen({ declared_ja:"日本人男性 30歳代", declared_source:"screen_text" })[0].declaredJa, "日本人男性 30歳代");
    const [o] = seen({ declared_ja:"日本人男性 30歳代", declared_en:"Japanese man, 30s", declared_source:"voice" });
    assert.equal(confirmDeclared(o, "えっと、日本人です。30代です").declaredJa, "日本人男性 30歳代");
    assert.equal(confirmDeclared(o, "戦闘力を測って").declaredJa, "");
    assert.equal(subjectTitle(confirmDeclared(o, "日本人です"), null, "ja"), "日本人男性 30歳代");
  });
  test("壊れた項目は既定値にし、4 体を超えたら切る", () => {
    const list = normalizeReport({ subjects:[raw({ kind:"robot", weapon:"laser", stance:"?", build:99, traits_ja:null }), ...Array(6).fill(raw())] });
    assert.equal(list.length, 4);
    assert.deepEqual([list[0].kind, list[0].weapon, list[0].stance, list[0].build], ["other", "none", "relaxed", 10]);
    assert.deepEqual(normalizeReport(null), []);
    assert.equal(normalizeReport({ subjects:[raw({ kind:"person", character_id:"vegeta" })] })[0].kind, "character");
  });
});

describe("計測盤", () => {
  const board = () => new Board();
  test("武器を構えると測り直し、体格は最初の見立てのまま前の値も残す", () => {
    const b = board(), [first] = b.apply(seen({ build:6, muscle:6 }), { now:0 });
    assert.equal(first.change, "new");
    const [second] = b.apply(seen({ build:9, muscle:3, weapon:"melee", weapon_ja:"竹刀", stance:"ready" }), { now:5000, tracked:new Map([[first.subject.id, box]]) });
    assert.equal(second.change, "changed");
    assert.equal(second.subject.id, first.subject.id);
    assert.equal(second.reading.power, computePower({ build:6, muscle:6, weapon:"melee", stance:"ready" }));
    assert.equal(second.reading.observation.build, 6);
    assert.equal(second.reading.previous.power, first.reading.power);
  });
  test("同じ姿なら何も知らせず、声で頼まれたら見直す", () => {
    const b = board(), [first] = b.apply(seen(), { now:0 }), tracked = new Map([[first.subject.id, box]]);
    const [same] = b.apply(seen({ traits_ja:["帽子"], traits_en:["Hat"] }), { now:3000, tracked });
    assert.equal(same.change, "same");
    assert.deepEqual(same.reading.observation.traitsJa, ["眼鏡"]);
    assert.equal(announcement([same]), "");
    const [again] = b.apply(seen({ muscle:7 }), { now:6000, tracked, fresh:true });
    assert.deepEqual([again.change, again.reading.power], ["changed", 200]);
    assert.equal(b.apply(seen({ muscle:7 }), { now:9000, tracked, fresh:true })[0].change, "repeat");
  });
  test("札が合えば、離れた場所へ動いていても同じ相手とみなす", () => {
    const b = board(), [first] = b.apply(seen(), { now:0 });
    b.leave(first.subject.id, 1000);
    const [back] = b.apply(seen({ track:first.subject.tag, box:[700, 100, 950, 900] }), { now:20000 });
    assert.deepEqual([back.change, back.subject.id], ["back", first.subject.id]);
    b.leave(first.subject.id, 21000);
    assert.equal(b.apply(seen({ track:first.subject.tag }), { now:500000 })[0].change, "new");
  });
  test("二人いても取り違えない", () => {
    const b = board(), report = normalizeReport({ subjects:[raw({ box:[50, 100, 350, 900] }), raw({ box:[600, 100, 900, 900], gender:"female" })] });
    const [l, r] = b.apply(report, { now:0 });
    assert.notEqual(l.subject.tag, r.subject.tag);
    const tracked = new Map([[l.subject.id, { x:0.05, y:0.1, w:0.3, h:0.8 }], [r.subject.id, { x:0.6, y:0.1, w:0.3, h:0.8 }]]);
    const next = b.apply(normalizeReport({ subjects:[raw({ box:[610, 100, 910, 900], gender:"female", weapon:"ranged", weapon_ja:"弓" }), raw({ box:[40, 100, 340, 900] })] }), { now:4000, tracked });
    assert.deepEqual(next.map(e => [e.subject.id === r.subject.id, e.change]), [[true, "changed"], [false, "same"]]);
  });
  test("追跡の枠がずれていても、1 対 1 で特徴が合えば同じ相手。食い違えば別の相手", () => {
    const b = board(), [first] = b.apply(seen(), { now:0 }), far = new Map([[first.subject.id, { x:0.7, y:0.1, w:0.2, h:0.3 }]]);
    assert.equal(b.apply(seen({ weapon:"melee" }), { now:3000, tracked:far })[0].subject.id, first.subject.id);
    assert.notEqual(b.apply(seen({ gender:"female" }), { now:6000, tracked:far })[0].subject.id, first.subject.id);
    const c = board(), cat = (name_ja, extra) => seen({ kind:"animal", size:"small", name_ja, ...extra }), [one] = c.apply(cat("三毛猫"), { now:0 });
    assert.equal(c.apply(cat("猫"), { now:3000 })[0].subject.id, one.subject.id);
    assert.notEqual(c.apply(cat("柴犬", { size:"medium" }), { now:6000 })[0].subject.id, one.subject.id);
  });
  test("続けて判定に出てこなければ、追跡が別の物に付いたとみなす", () => {
    const b = board(), [e] = b.apply(seen(), { now:0 }), tracked = new Map([[e.subject.id, box]]);
    b.apply([], { now:3000, tracked });
    assert.deepEqual(b.doubtful, []);
    b.apply([], { now:6000, tracked });
    assert.deepEqual(b.doubtful, [e.subject.id]);
    b.apply(seen(), { now:9000, tracked });
    assert.deepEqual(b.doubtful, []);
  });
  test("キャラクターは一覧の値。変身で変わり、構えでは変わらない", () => {
    const b = board(), as = (character_id, extra) => seen({ kind:"character", character_id, name_ja:"フリーザ", ...extra });
    const [first] = b.apply(as("frieza_1st_form"), { now:0 }), tracked = new Map([[first.subject.id, box]]);
    assert.equal(readingText(first.reading, "ja"), "53万");
    assert.equal(b.apply(as("frieza_1st_form", { stance:"attacking" }), { now:3000, tracked })[0].change, "same");
    const [second] = b.apply(as("frieza_final_form"), { now:6000, tracked });
    assert.deepEqual([second.change, second.subject.id, readingText(second.reading, "ja"), second.reading.previous.power], ["changed", first.subject.id, "1億2,000万", 530000]);
    assert.match(announcement([second]), /フリーザ、最終形態。戦闘力は 1億2,000万。前の 53万 から上がった/);
    const [none] = board().apply(as("bulma"), { now:0 });
    assert.match(announcement([none]), /公表されていない.*公式値なし/);
  });
  test("GPT-Live に渡す一覧と、アルバムの記録", () => {
    const b = board();
    assert.match(b.summary(), /いま画面にいません/);
    const [e] = b.apply(seen({ weapon:"melee", weapon_ja:"竹刀", weapon_en:"Bamboo sword", stance:"ready" }), { now:0 });
    assert.match(b.summary(), /左の30歳代くらい・男性・竹刀・構え・眼鏡（戦闘力 216、武器あり、構えている）/);
    assert.match(b.known(1)[0].text, /いま画面の左/);
    const r = readingRecord(e);
    assert.deepEqual([r.displayJa, r.titleEn, r.traitsEn, r.previousJa, r.power], ["216", "Male, about 30s", "Bamboo sword, On guard, Glasses", null, 216]);
    b.clear(1000);
    assert.equal(b.visible.length, 0);
    b.prune(1000000);
    assert.equal(b.subjects.size, 0);
  });
  test("枠の重なり", () => {
    assert.ok(Math.abs(iou(box, box) - 1) < 1e-9);
    assert.equal(iou(box, { ...box, x:0.9 }), 0);
  });
});
