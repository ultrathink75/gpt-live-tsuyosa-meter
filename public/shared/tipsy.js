// 酔っ払い度の決め方（TipsyRule）。強さの調整は、このファイルの係数だけで行う。ブラウザと Worker の両方から読む。
// AI は「見えた物と身ぶり」「聞こえた言い回し」の印だけを返し、数値はこの式が決める。
// 実際に酔っているか、どれだけ飲んだか、運転してよいか、体調がよいかは、この数値では分からない。
import { isPrivateTrait, normalizeBox } from "./observation.js";

export const TIPSY_RULE = Object.freeze({
  // 映像の手がかり。飲み物は中身を問わず、量や杯数でも上がらない（飲む量を競う遊びにしない）
  video: { drink:0.2, cheers:0.2, arm_around:0.15, singing:0.2, dancing:0.15, party_goods:0.15, loosened:0.1, tie_on_head:0.4, laughing:0.1, big_gesture:0.1 },
  // 場の手がかり。写っている全員に同じだけ足す。杯数や空いたグラスは数えない
  scene: { feast:0.08 },
  // 話の内容の手がかり。声の調子やろれつは使わない
  speech: { confess:0.3, deny:0.35, again:0.2, kanpai:0.15, love:0.15, preach:0.15 },
  rememberMs: 120_000,    // 一度確かめた話の手がかりを、同じ相手に残しておく時間
  step: 6,                // これより小さい差は、変わっていないとみなす
});
export const VIDEO_CUES = Object.keys(TIPSY_RULE.video), SPEECH_CUES = Object.keys(TIPSY_RULE.speech);

const CUES = {
  ja: { drink:"飲み物", cheers:"乾杯のしぐさ", arm_around:"肩を組む", singing:"熱唱", dancing:"踊り", party_goods:"宴会グッズ", loosened:"着くずし", tie_on_head:"頭にネクタイ", laughing:"大笑い", big_gesture:"大きな身ぶり", feast:"宴会の卓",
    confess:"「酔った」宣言", deny:"「酔ってない」宣言", again:"「もう一杯」宣言", kanpai:"乾杯の声", love:"「みんな大好き」", preach:"語りモード" },
  en: { drink:"Drink in hand", cheers:"Raising a toast", arm_around:"Arm in arm", singing:"Belting it out", dancing:"Dancing", party_goods:"Party goods", loosened:"Loosened up", tie_on_head:"Tie on head", laughing:"Big laugh", big_gesture:"Big gestures", feast:"Party table",
    confess:"Says \"I'm drunk\"", deny:"Says \"not drunk\"", again:"Says \"one more\"", kanpai:"Says \"cheers\"", love:"Loves everyone", preach:"Life lessons" },
};
const pick = lang => lang === "en" ? "en" : "ja";
export const cueName = (cue, lang) => CUES[pick(lang)][cue] ?? cue;

// 段階。低い数値が「しらふ」に見えないよう、いちばん下は「まだまだ」と呼ぶ
const TIERS = [[80, "extreme", "大トラ", "Party animal"], [60, "strong", "千鳥足", "Wobbly"], [40, "active", "ごきげん", "Merry"], [20, "calm", "ほろ酔い", "Tipsy"], [0, "calm", "まだまだ", "Warming up"]];
const tierOf = score => TIERS.find(([from]) => score >= from) ?? TIERS.at(-1);
export const tipsyTier = score => score == null ? "none" : tierOf(score)[1];
export const tipsyMood = (score, lang) => tierOf(score)[pick(lang) === "en" ? 3 : 2];
export const TIPSY_MARKS = [20, 40, 60, 80];
export const tipsyPosition = score => Math.min(1, Math.max(0, (score ?? 0) / 100));

/** 手がかりが重なるほど 100 に近づき、100 は超えない。順番や個数の数え方では変わらない */
const gather = (cues, weights) => 1 - [...new Set(cues)].reduce((rest, c) => rest * (1 - (weights[c] ?? 0)), 1);

/**
 * 酔っ払い度 = 100 ×（1 − 手がかりごとの（1 − 重み）の積）
 * @param {{video:string[], speech?:string[]}} cues video には場の手がかり（feast）も入る。speech は、その人の分とした発言の手がかり
 * @returns {{score:number, fromVideo:number, fromSpeech:number}} fromSpeech は、話を足して増えた分
 */
export function computeTipsy({ video, speech = [] }, rule = TIPSY_RULE) {
  const seen = gather(video, { ...rule.video, ...rule.scene }), all = 1 - (1 - seen) * (1 - gather(speech, rule.speech));
  const score = Math.round(all * 100), fromVideo = Math.round(seen * 100);
  return { score, fromVideo, fromSpeech:score - fromVideo };
}

// ---- 観察の形 ------------------------------------------------------------
export const MAX_TIPSY = 4;
const string = description => ({ type:"string", description });
const oneOf = (values, description) => ({ type:"string", enum:values, description });
const flag = description => ({ type:"boolean", description });
const SUBJECT = {
  type: "object",
  additionalProperties: false,
  properties: {
    kind: oneOf(["person", "animal", "character"], "person=実在の人, animal=実在の動物, character=漫画やアニメなどの架空のキャラクター"),
    track: string("計測済みの一覧にある相手と同じなら、その札（A など）。初めての相手は空文字"),
    box: { type:"array", items:{ type:"integer" }, description:"相手の全身を囲む枠 [左, 上, 右, 下]。画像の左上を 0,0、右下を 999,999 とする整数" },
    age_group: oneOf(["adult", "young"], "young=小学生以下の子どもにはっきり見える。adult=それ以外。10 歳代か大人か迷うときも adult"),
    resting: flag("テーブルや床に突っ伏す、横になる、ぐったりもたれるなど、起きて過ごしているように見えなければ true"),
    talking: flag("この瞬間に、口を開けて話している、またはマイクに向かっているのがはっきり見えれば true"),
    cues: { type:"array", items:oneOf(VIDEO_CUES, "見えた手がかり"), description:"その人自身に、はっきり見えた手がかりだけ。なければ空の配列" },
    drink_ja: string("手に持っている飲み物の入れ物や名前（ジョッキ、湯のみなど）。中身がお酒かどうかは推測しない。なければ空文字"),
    drink_en: string("drink_ja の英語"),
    name_ja: string("character なら名前、animal なら種類（柴犬など）。日本語。人は空文字"),
    name_en: string("name_ja の英語"),
    traits_ja: { type:"array", items:{ type:"string" }, description:"人を見分けるための服装や持ち物を最大2つ。各8文字以内の日本語" },
    traits_en: { type:"array", items:{ type:"string" }, description:"traits_ja と同じ内容の英語" },
  },
};
SUBJECT.required = Object.keys(SUBJECT.properties);
const SPEECH = {
  type: "object",
  additionalProperties: false,
  properties: { cue:oneOf(SPEECH_CUES, "言い回しの種類"), quote:string("根拠にした発言の一部を、そのまま写したもの。4〜20文字") },
  required: ["cue", "quote"],
};
export const TIPSY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    subjects: { type:"array", items:SUBJECT, description:"主な相手を大きく写っている順に最大4体。いなければ空の配列" },
    speech: { type:"array", items:SPEECH, description:"直前の発言にあった言い回し。なければ空の配列。だれの発言かは推測しない" },
    feast: flag("料理と飲み物が並んだ宴会の卓が写っていれば true。杯数や空いたグラスは数えない"),
  },
  required: ["subjects", "speech", "feast"],
};

const oneLine = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, max);
const choose = (list, allowed) => [...new Set(Array.isArray(list) ? list : [])].filter(c => allowed.includes(c));
// 顔色・目つき・歩き方など、体の状態への言及。指示に反して返ってきても表示しない
const CONDITION = /酔|泥酔|酩酊|顔色|赤ら|顔が|赤い顔|目が|うつろ|充血|ろれつ|千鳥足|ふらつ|眠そう|具合|\b(?:drunk\w*|intoxicat\w*|tipsy|flushed|red[- ]?face\w*|bloodshot|glazed|slurr\w*|stagger\w*|sleepy)\b/iu;
export const isConditionTrait = text => CONDITION.test(text) || isPrivateTrait(text);

/**
 * モデルの返答を検証して、酔っ払い度の Observation にそろえる。
 * 小学生以下に見える子どもは外し、突っ伏している相手は、その人だけ外して resting で数を知らせる。ほかの相手は測る。
 * 宴会の卓が写っていれば、場の手がかり feast を全員に足す。
 */
export function normalizeTipsy(raw) {
  const out = [], scene = raw?.feast === true ? Object.keys(TIPSY_RULE.scene) : [];
  let young = 0, resting = 0;
  for (const s of Array.isArray(raw?.subjects) ? raw.subjects : []) {
    if (out.length >= MAX_TIPSY) break;
    const box = normalizeBox(s?.box);
    if (!box || !["person", "animal", "character"].includes(s.kind)) continue;
    const person = s.kind === "person";
    if (person && s.resting === true) { resting++; continue; }
    if (s.kind !== "animal" && s.age_group !== "adult") { young++; continue; }
    const traits = [], video = [...choose(s.cues, VIDEO_CUES), ...scene];
    for (const [i, ja] of (Array.isArray(s.traits_ja) ? s.traits_ja : []).entries()) {
      const pair = [oneLine(ja, 16), oneLine(s.traits_en?.[i], 32)];
      if ((pair[0] || pair[1]) && !pair.some(isConditionTrait)) traits.push(pair);
      if (traits.length === 2) break;
    }
    const drink = video.includes("drink") ? [oneLine(s.drink_ja, 10), oneLine(s.drink_en, 24)].map(t => isConditionTrait(t) ? "" : t) : ["", ""];
    out.push({
      kind:s.kind, box, track:/^[A-Z]$/.test(s.track ?? "") ? s.track : "", video, talking:s.talking === true,
      drinkJa:drink[0], drinkEn:drink[1], nameJa:person ? "" : oneLine(s.name_ja, 20), nameEn:person ? "" : oneLine(s.name_en, 40),
      traitsJa:traits.map(t => t[0]).filter(Boolean), traitsEn:traits.map(t => t[1]).filter(Boolean),
    });
  }
  return { seen:out, young, resting };
}

// ---- 話の内容 ------------------------------------------------------------
const clean = text => String(text ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** 2 つの文に、続けて n 文字同じところがあるか */
const shares = (a, b, n) => { for (let i = 0; i + n <= a.length; i++) if (b.includes(a.slice(i, i + n))) return true; return false; };
export const wantsTipsy = text => /測っ|測定|計測|はかっ|はかり直|測り直|もう(?:一|1|いっ)(?:回|度)|酔っ?払い?度|酔い度|戦闘力|measure|scan/iu.test(text);

/**
 * 根拠に使ってよい発言だけを残す。計測の頼みと、マイクに回り込んだアプリ自身の声を除く。
 * @param {{text:string, from:number, to:number}[]} lines @param {string} appVoice アプリが最近話した言葉
 */
export function usableSpeech(lines, appVoice = "") {
  const own = clean(appVoice), out = [];
  for (const line of lines) {
    const text = (line.text.match(/[^。！？!?\n]+[。！？!?]*/gu) ?? []).filter(part => {
      const c = clean(part);
      return c && !wantsTipsy(part) && !(c.length >= 3 && own.includes(c)) && !shares(c, own, 8);
    }).join("").trim();
    if (text) out.push({ ...line, text });
  }
  return out;
}

/**
 * 発言を、写っているだれかに結び付ける。文字起こしには話した人の区別がないので、決めた順で選ぶ。
 * 話しているのが見えた人が 1 人だけならその人、そうでなければ、いちばん大きく写っている人（seen の先頭）の分にする。
 * @param {object[]} seen normalizeTipsy の seen @param {{text:string, from:number, to:number}[]} lines usableSpeech の結果
 * @param {{owner?:"auto"|"subject"|"off"}} how subject は、話している人にかかわらず、いちばん大きく写っている人の分にする
 * @returns {{index:number, lines:object[], why:"linked"|"off"|"silent"|"unknown"}}
 */
export function linkSpeech(seen, lines, { owner = "auto" } = {}) {
  const none = why => ({ index:-1, lines:[], why });
  if (owner === "off") return none("off");
  if (!lines.length) return none("silent");
  if (!seen.length) return none("unknown");
  const talking = seen.flatMap((o, i) => o.talking ? [i] : []);
  return { index:owner === "auto" && talking.length === 1 ? talking[0] : 0, lines, why:"linked" };
}

/** 根拠の言葉が、実際の文字起こしにある手がかりだけを残す */
export function confirmCues(raw, lines) {
  const heard = lines.map(l => clean(l.text));
  return choose((Array.isArray(raw) ? raw : []).filter(s => { const q = clean(s?.quote); return q.length >= 2 && heard.some(h => h.includes(q)); }).map(s => s.cue), SPEECH_CUES);
}

// ---- 遊びを止めるとき ------------------------------------------------------
const CARE = /気持ち(?:が)?(?:悪|わる)|吐き(?:そう|気)|吐いちゃ|吐いた|息が(?:苦し|でき)|意識が|救急車|頭(?:を)?(?:打っ|ぶつけ)|倒れ(?:た|そう)|しびれ/u;
const DRIVE = /運転(?:して|する|でき|しても|で帰)|(?:(?<![電列汽])車|クルマ|バイク|自転車|原付)で(?:帰|行|送)/u, NOT_DRIVE = /代行|運転(?:は)?(?:しない|しません|できない|しちゃ|だめ|ダメ)|乗せて(?:もら|くれ)/u;
/** 体調の訴えや、運転の話が聞こえたら知らせる */
export const alertOf = text => CARE.test(text) ? "care" : DRIVE.test(text) && !NOT_DRIVE.test(text) ? "drive" : null;
export const ALERTS = {
  care: "体調は、このアプリでは分かりません。具合の悪そうな人がいたら、一人にせず付き添ってください。呼んでも反応がない、息がおかしいときは、119 番へ。",
  drive: "酔っ払い度は、低くても「運転してよい」という意味ではありません。飲んだら、車・バイク・自転車を運転しないでください。",
};
export const DISCLAIMER = {
  ja: "遊びの数値です。運転や体調の判断には使えません",
  en: "Just for fun. Not a guide to driving or health",
};

// ---- 表示の文字 ------------------------------------------------------------
/** 見出し。年代や性別は出さず、服装で呼ぶ */
export function tipsyTitle(o, lang = "ja") {
  const l = pick(lang), name = l === "ja" ? o.nameJa : o.nameEn, trait = (l === "ja" ? o.traitsJa : o.traitsEn)[0];
  if (o.kind === "character") return name || (l === "ja" ? "キャラクター" : "Character");
  if (o.kind === "animal") return name || (l === "ja" ? "動物" : "Animal");
  return trait ? (l === "ja" ? `${trait}の人` : trait) : l === "ja" ? "人" : "Person";
}
/** 段階の名前と、効いている順の手がかり。重みが同じなら、話の手がかりを先に出す */
export function tipsyTraits(reading, lang = "ja", max = 3) {
  const l = pick(lang), { observation:o, speech } = reading, all = { ...TIPSY_RULE.video, ...TIPSY_RULE.scene, ...TIPSY_RULE.speech };
  const cues = [...speech, ...o.video].sort((a, b) => all[b] - all[a]).map(c => c === "drink" ? (l === "ja" ? o.drinkJa : o.drinkEn) || cueName(c, l) : cueName(c, l));
  return [tipsyMood(reading.tipsy, l), ...cues].slice(0, max);
}
const WHY = { ja:{ off:"話は使わない設定", silent:"話は聞こえず", unknown:"話した人が不明" }, en:{ off:"speech off", silent:"no speech", unknown:"speaker unclear" } };
/** 何を根拠にしたか。映像だけか、話も足したか */
export function tipsyBasis(reading, lang = "ja") {
  const l = pick(lang), { fromVideo:v, fromSpeech:s, speech, why } = reading;
  if (speech.length) return l === "ja" ? `映像 ${v}＋話 ${s}` : `Video ${v} + talk ${s}`;
  const note = WHY[l][why];
  return l === "ja" ? `映像だけ${note ? `（${note}）` : ""}` : `Video only${note ? ` (${note})` : ""}`;
}
