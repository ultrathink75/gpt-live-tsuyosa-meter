// 計測（Reading）の見せ方。戦闘力と酔っ払い度の違いを、ここで吸収する。メーター、アルバム、読み上げが同じものを使う。
import { CHARACTER_BY_ID } from "./characters.js";
import { LABELS, readingText, subjectTitle, subjectTraits } from "./format.js";
import { meterPosition, powerTier } from "./power.js";
import { TIPSY_MARKS, tipsyBasis, tipsyPosition, tipsyTier, tipsyTitle, tipsyTraits } from "./tipsy.js";

export const MODES = ["power", "tipsy"];
export const modeOf = value => value === "tipsy" ? "tipsy" : "power";

/** 目盛り。position は値を 0〜1 の振れに、tier は色と音の強さに直す。hot から先は朱になる */
export const GAUGES = {
  power: { label:{ ja:LABELS.ja.power, en:LABELS.en.power }, position:meterPosition, tier:powerTier, hot:meterPosition(10000),
    marks:[[100, "百", "100"], [1000, "千", "1K"], [10000, "万", "10K"], [1e6, "100万", "1M"], [1e8, "億", "100M"]].map(([v, ja, en]) => ({ at:meterPosition(v), ja, en })) },
  tipsy: { label:{ ja:LABELS.ja.tipsy, en:LABELS.en.tipsy }, position:tipsyPosition, tier:tipsyTier, hot:tipsyPosition(80),
    marks:TIPSY_MARKS.map(v => ({ at:tipsyPosition(v), ja:String(v), en:String(v) })) },
};
export const gaugeOf = reading => GAUGES[modeOf(reading.mode)];
const tipsy = reading => modeOf(reading.mode) === "tipsy";
const characterOf = reading => reading.characterId ? CHARACTER_BY_ID.get(reading.characterId) : null;

export const valueOf = reading => (tipsy(reading) ? reading.tipsy : reading.power) ?? null;
export const tierOf = reading => gaugeOf(reading).tier(valueOf(reading));
export const valueText = (reading, lang) => tipsy(reading) ? String(reading.tipsy) : readingText(reading, lang);
export const titleOf = (reading, lang) => tipsy(reading) ? tipsyTitle(reading.observation, lang) : subjectTitle(reading.observation, characterOf(reading), lang);
export const traitsOf = (reading, lang, max) => tipsy(reading) ? tipsyTraits(reading, lang, max) : subjectTraits(reading.observation, characterOf(reading), lang, max);
/** 数値の根拠。戦闘力では出さない */
export const basisOf = (reading, lang) => tipsy(reading) ? tipsyBasis(reading, lang) : "";
