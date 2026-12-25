// 観察結果（Observation）の形と検証。AI は見たことだけをこの形で返し、点数は power.js と一覧表が決める。
import { CHARACTERS, CHARACTER_BY_ID } from "./characters.js";
import { AVERAGE } from "./power.js";

export const KINDS = ["person", "animal", "character", "other"];
export const SIZES = ["tiny", "small", "medium", "large", "human", "huge", "giant"];
export const WEAPONS = ["none", "improvised", "melee", "ranged"];
export const STANCES = ["relaxed", "ready", "attacking"];
export const AGES = ["unknown", "child", "teens", "20s", "30s", "40s", "50s", "60s", "70s", "80s_plus"];
export const GENDERS = ["unknown", "male", "female"];
export const DECLARED = ["none", "voice", "screen_text"];
export const MAX_SUBJECTS = 4;
export const GRID = 999;

const string = description => ({ type:"string", description });
const oneOf = (values, description) => ({ type:"string", enum:values, description });
const level = description => ({ type:"integer", description });

const SUBJECT = {
  type: "object",
  additionalProperties: false,
  properties: {
    kind: oneOf(KINDS, "person=実在の人, animal=実在の動物, character=漫画やアニメなどの架空のキャラクター, other=ロボットや人形など"),
    track: string("計測済みの一覧にある相手と同じなら、その札（A など）。初めての相手は空文字"),
    box: { type:"array", items:{ type:"integer" }, description:"被写体の全身を囲む枠 [左, 上, 右, 下]。画像の左上を 0,0、右下を 999,999 とする整数" },
    character_id: oneOf(["none", ...CHARACTERS.map(c => c.id)], "一覧にあるキャラクターと姿が一致するときだけ選ぶ。それ以外は none"),
    size: oneOf(SIZES, "その種の標準的な大きさ。tiny=ハムスター, small=猫, medium=中型犬, large=大型犬, human=人間, huge=馬や熊, giant=象。人は必ず human"),
    build: level("体格 0〜10。5 がその種の平均。人は 0=乳幼児, 2=小さな子ども, 5=平均的な大人, 7=大柄, 9=力士や巨漢の選手"),
    muscle: level("筋肉量 0〜10。5 がその種の平均。7=鍛えている, 9=ボディビルダー級。服で見えなければ 5"),
    weapon: oneOf(WEAPONS, "手に持つ武器。none=なし, improvised=傘や棒など武器になりうる物, melee=刀・竹刀・バット・ナイフなど, ranged=弓・銃など。玩具も同じ扱い"),
    weapon_ja: string("武器の名前（日本語）。なければ空文字"),
    weapon_en: string("武器の名前（英語）。なければ空文字"),
    stance: oneOf(STANCES, "relaxed=普段の姿勢, ready=構えや威嚇, attacking=攻撃の動作中"),
    age: oneOf(AGES, "見た目の印象の年代。人以外は unknown"),
    gender: oneOf(GENDERS, "見た目の印象。人以外や分からないときは unknown"),
    name_ja: string("動物なら種類（柴犬など）、other なら物の名前（日本語）。人は空文字"),
    name_en: string("name_ja の英語"),
    traits_ja: { type:"array", items:{ type:"string" }, description:"服装や持ち物など、見て分かる特徴を最大2つ。各8文字以内の日本語" },
    traits_en: { type:"array", items:{ type:"string" }, description:"traits_ja と同じ内容の英語" },
    declared_source: oneOf(DECLARED, "declared_ja の根拠。voice=本人が声で名乗った, screen_text=画面の字幕や名札に書いてある, none=どちらもない。見た目からの推定は none"),
    declared_ja: string("名乗りや字幕で分かった紹介（例: 日本人男性 30歳代）。declared_source が none なら空文字"),
    declared_en: string("declared_ja の英語"),
  },
};
SUBJECT.required = Object.keys(SUBJECT.properties);

export const REPORT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    subjects: { type:"array", items:SUBJECT, description:"主な被写体を大きく写っている順に最大4体。いなければ空の配列" },
  },
  required: ["subjects"],
};

const oneLine = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max);
const choose = (value, list, fallback) => list.includes(value) ? value : fallback;
const step = value => {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.min(10, Math.max(0, n)) : AVERAGE;
};

// 見た目から推定してはいけない属性と、体型への言及。指示に反して返ってきても表示しない
const ORIGIN = /国籍|人種|民族|出身|日本人|外国人|[ァ-ヶー]+(?:系|人)|[一-龠]{1,3}(?:国人|系)|白人|黒人|アジア|欧米|\b(?:japanese|chinese|korean|asian|caucasian|white|black|hispanic|latin[oa]|african|european|american|indian|arab|foreigner|ethnic\w*|nationality|race)\b(?! (?:belt|shirt|jacket|suit|hat|cap|pants|dress|hoodie|coat|uniform|robe|gi|shoes|bag|t-shirt|sword))/iu;
const BODY = /太っ|太め|肥満|ぽっちゃり|痩せ|やせ|細身|小太り|デブ|ガリ|体重|\b(?:fat|overweight|obese|chubby|skinny|thin|slim|plump)\b/iu;
const HEALTH = /病気|障害|妊娠|車椅子|杖をつ|\b(?:disabled|pregnan\w*|sick|illness)\b/iu;
export const isPrivateTrait = text => ORIGIN.test(text) || BODY.test(text) || HEALTH.test(text);

/** 枠を 0〜1 の {x,y,w,h} にする。順序の取り違えは直し、小さすぎる枠は捨てる */
export function normalizeBox(raw) {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const v = raw.map(Number);
  if (!v.every(Number.isFinite)) return null;
  const clamp = n => Math.min(1, Math.max(0, n / GRID));
  const [x0, x1] = [clamp(v[0]), clamp(v[2])].sort((a, b) => a - b);
  const [y0, y1] = [clamp(v[1]), clamp(v[3])].sort((a, b) => a - b);
  const box = { x:x0, y:y0, w:x1 - x0, h:y1 - y0 };
  return box.w >= 0.015 && box.h >= 0.015 ? box : null;
}

/**
 * モデルの返答を検証して、アプリの Observation にそろえる。形が崩れた項目は既定値にし、枠のない被写体は捨てる。
 * @param {any} raw report_subjects の引数、または /api/scan の結果
 * @param {{estimatePerson?: boolean}} options 人の体格・筋肉量・年代・性別を推定するか
 */
export function normalizeReport(raw, { estimatePerson = true } = {}) {
  const list = Array.isArray(raw?.subjects) ? raw.subjects : [];
  const out = [];
  for (const s of list) {
    if (out.length >= MAX_SUBJECTS) break;
    const box = normalizeBox(s?.box);
    if (!box) continue;
    let kind = choose(s.kind, KINDS, "other");
    const character = CHARACTER_BY_ID.get(s.character_id) ?? null;
    if (character) kind = "character";
    const person = kind === "person";
    const guess = !person || estimatePerson;
    const traits = [];
    for (const [i, ja] of (Array.isArray(s.traits_ja) ? s.traits_ja : []).entries()) {
      const pair = [oneLine(ja, 16), oneLine(s.traits_en?.[i], 32)];
      if (!pair[0] && !pair[1]) continue;
      if (person && pair.some(isPrivateTrait)) continue;
      traits.push(pair);
      if (traits.length === 2) break;
    }
    const weapon = choose(s.weapon, WEAPONS, "none");
    const name = [oneLine(s.name_ja, 20), oneLine(s.name_en, 40)];
    const source = person ? choose(s.declared_source, DECLARED, "none") : "none";
    out.push({
      kind, box, characterId: character?.id ?? null,
      track: /^[A-Z]$/.test(s.track ?? "") ? s.track : "",
      size: person ? "human" : choose(s.size, SIZES, "human"),
      build: guess ? step(s.build) : AVERAGE,
      muscle: guess ? step(s.muscle) : AVERAGE,
      weapon, weaponJa: weapon === "none" ? "" : oneLine(s.weapon_ja, 16), weaponEn: weapon === "none" ? "" : oneLine(s.weapon_en, 32),
      stance: choose(s.stance, STANCES, "relaxed"),
      age: person && guess ? choose(s.age, AGES, "unknown") : "unknown",
      gender: person && guess ? choose(s.gender, GENDERS, "unknown") : "unknown",
      nameJa: person ? "" : name[0], nameEn: person ? "" : name[1],
      traitsJa: traits.map(t => t[0]).filter(Boolean), traitsEn: traits.map(t => t[1]).filter(Boolean),
      declaredSource: source,
      declaredJa: source === "none" ? "" : oneLine(s.declared_ja, 24), declaredEn: source === "none" ? "" : oneLine(s.declared_en, 48),
    });
  }
  return out;
}

/**
 * 「声で名乗った」という根拠が、実際の文字起こしと合うかを確かめる。
 * 紹介文と発言に共通する 2 文字がなければ、名乗りとして扱わない。
 */
export function confirmDeclared(o, spoken) {
  if (o.declaredSource !== "voice") return o;
  const clean = text => String(text ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const heard = clean(spoken), said = clean(o.declaredJa) + " " + clean(o.declaredEn);
  for (let i = 0; i + 2 <= said.length; i++) {
    const pair = said.slice(i, i + 2);
    if (!pair.includes(" ") && heard.includes(pair)) return o;
  }
  return { ...o, declaredSource:"none", declaredJa:"", declaredEn:"" };
}
