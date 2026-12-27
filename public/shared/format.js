// 数値と文言の表示。日本語と英語の両方を同じ観察結果から作り、切り替えを即時にする。

const comma = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** 計算した戦闘力を表示用の文字列にする。日本語は 1 万以上を「万」「億」で区切る */
export function formatPower(power, lang = "ja") {
  if (power == null || !Number.isFinite(power)) return lang === "ja" ? "――" : "—";
  const n = Math.round(power);
  if (lang !== "ja" || n < 10000) return comma(n);
  const oku = Math.floor(n / 1e8), man = Math.floor(n % 1e8 / 1e4), rest = n % 1e4;
  return (oku ? comma(oku) + "億" : "") + (man ? comma(man) + "万" : "") + (rest ? comma(rest) : "");
}

/**
 * 表示用の文字列を、大きく見せる数字と、小さく添える語に分ける。
 * 「最大18万」→ { prefix:"最大", parts:[{digits:"18",unit:"万"}], suffix:"" }
 */
export function splitDisplay(text) {
  const match = /^([^\d.]*)([\d.,]+(?:[億万][\d,]*)*)(.*)$/u.exec(text.trim());
  if (!match) return { prefix:"", parts:[], suffix:"", text:text.trim() };
  const [, prefix, body, tail] = match;
  const parts = [];
  for (const [, digits, unit] of body.matchAll(/([\d.,]+)([億万]?)/gu)) parts.push({ digits, unit });
  let suffix = tail.trim();
  // 「キリ」は数値の単位なので、数字のすぐ後ろに置く
  const kiri = /^(キリ|kiri)\s*/u.exec(suffix);
  if (kiri) {
    parts[parts.length - 1].unit = kiri[1];
    suffix = suffix.slice(kiri[0].length);
  }
  return { prefix:prefix.trim(), parts, suffix, text:"" };
}

const AGE = {
  ja: { child:"子ども", teens:"10歳代", "20s":"20歳代", "30s":"30歳代", "40s":"40歳代", "50s":"50歳代", "60s":"60歳代", "70s":"70歳代", "80s_plus":"80歳以上" },
  en: { child:"Child", teens:"Teens", "20s":"20s", "30s":"30s", "40s":"40s", "50s":"50s", "60s":"60s", "70s":"70s", "80s_plus":"80+" },
};
const GENDER = { ja:{ male:"男性", female:"女性" }, en:{ male:"Male", female:"Female" } };
const KIND = {
  ja: { person:"人", animal:"動物", character:"キャラクター", other:"被写体" },
  en: { person:"Person", animal:"Animal", character:"Character", other:"Subject" },
};
const STANCE = {
  ja: { ready:"構え", attacking:"攻撃中" },
  en: { ready:"On guard", attacking:"Attacking" },
};
const ANIMAL_STANCE = {
  ja: { ready:"威嚇", attacking:"攻撃中" },
  en: { ready:"Threatening", attacking:"Attacking" },
};
const WEAPON = {
  ja: { improvised:"身近な物", melee:"武器", ranged:"飛び道具" },
  en: { improvised:"Improvised weapon", melee:"Weapon", ranged:"Ranged weapon" },
};

const pick = lang => lang === "en" ? "en" : "ja";
export const kindName = (kind, lang) => KIND[pick(lang)][kind] ?? KIND[pick(lang)].other;

/** 見出しに出す特徴。見た目の印象は「くらい」を付け、名乗りや字幕で分かった内容はそのまま出す */
export function subjectTitle(o, character, lang = "ja") {
  const l = pick(lang);
  if (character) return l === "ja" ? character.name : character.nameEn.replace(/\s*\(.*\)$/, "");
  const declared = l === "ja" ? o.declaredJa : o.declaredEn;
  if (declared) return declared;
  if (o.kind === "person") {
    const age = AGE[l][o.age], gender = GENDER[l][o.gender];
    if (l === "ja") return [age && (o.age === "child" ? age : age + "くらい"), gender].filter(Boolean).join("・") || KIND.ja.person;
    if (age && gender) return o.age === "child" ? `${age}, ${gender.toLowerCase()}` : `${gender}, about ${age}`;
    return gender ?? (age ? (o.age === "child" ? age : `About ${age}`) : KIND.en.person);
  }
  return (l === "ja" ? o.nameJa : o.nameEn) || kindName(o.kind, l);
}

/** 見出しの下に添える特徴。武器と構えを先に出す */
export function subjectTraits(o, character, lang = "ja", max = 3) {
  const l = pick(lang), list = [];
  if (character) {
    const form = l === "ja" ? character.form : (/\((.*)\)$/.exec(character.nameEn)?.[1] ?? "");
    if (form && form !== "通常") list.push(form);
  }
  if (o.weapon && o.weapon !== "none") list.push((l === "ja" ? o.weaponJa : o.weaponEn) || WEAPON[l][o.weapon]);
  if (o.stance && o.stance !== "relaxed") list.push((o.kind === "animal" ? ANIMAL_STANCE : STANCE)[l][o.stance]);
  // キャラクターは名前と姿で分かるので、服装などは添えない
  if (!character) for (const t of (l === "ja" ? o.traitsJa : o.traitsEn) ?? []) if (t && !list.includes(t)) list.push(t);
  return list.slice(0, max);
}

/** 画面に出す戦闘力。キャラクターは一覧表の文言をそのまま使う */
export function readingText(reading, lang = "ja") {
  if (reading.display) return reading.display[pick(lang)];
  return formatPower(reading.power, lang);
}

export const LABELS = {
  ja: { power:"戦闘力", tipsy:"酔っ払い度", before:"前回", official:"公式の値", noOfficial:"公式値なし", at:"計測" },
  en: { power:"Power", tipsy:"Tipsiness", before:"Before", official:"Official value", noOfficial:"No official value", at:"Measured" },
};
