// 戦闘力の決め方（PowerRule）。強さの調整は、このファイルの係数だけで行う。
// ブラウザと Worker の両方から読む。

export const POWER_RULE = Object.freeze({
  // 基準値。人間の平均的な大人が 100。動物は、その種の標準的な大きさで決める
  base: { tiny:2, small:20, medium:45, large:90, human:100, huge:600, giant:2500 },
  // 体格は 2.5 段階、筋肉量は 2 段階で 2 倍になる。5 がその種の平均
  buildStep: 2.5,
  muscleStep: 2,
  weapon: { none:1, improvised:1.3, melee:1.8, ranged:2.5 },
  stance: { relaxed:1, ready:1.2, attacking:1.5 },
});

export const AVERAGE = 5;

/**
 * @param {{size?:string, build?:number, muscle?:number, weapon?:string, stance?:string}} o
 * @param {typeof POWER_RULE} rule
 */
export function computePower(o, rule = POWER_RULE) {
  const base = rule.base[o.size ?? "human"] ?? rule.base.human;
  const build = 2 ** (((o.build ?? AVERAGE) - AVERAGE) / rule.buildStep);
  const muscle = 2 ** (((o.muscle ?? AVERAGE) - AVERAGE) / rule.muscleStep);
  const weapon = rule.weapon[o.weapon ?? "none"] ?? 1;
  const stance = rule.stance[o.stance ?? "relaxed"] ?? 1;
  return Math.max(1, Math.round(base * build * muscle * weapon * stance));
}

// メーターの振れ（0〜1）。1 から 10 億までを対数で並べ、日常の値も見分けられるように少し持ち上げる
export const METER_MAX = 1e9;
export function meterPosition(power) {
  if (!(power > 0)) return 0;
  const t = Math.log10(power + 1) / Math.log10(METER_MAX);
  return Math.min(1, Math.max(0, t) ** 0.8);
}

// 段階。色と音の強さを変えるために使う
export function powerTier(power) {
  if (power == null) return "none";
  if (power < 100) return "calm";
  if (power < 1000) return "active";
  if (power < 10000) return "strong";
  return "extreme";
}
