// 計測盤。被写体（Subject）と、その計測の履歴（Reading）を持ち、
// 観察結果から戦闘力を決め、「初めて・変わった・同じ」を見分ける。DOM には触れない。
import { CHARACTER_BY_ID, familyOf } from "../shared/characters.js";
import { readingText, subjectTitle, subjectTraits } from "../shared/format.js";
import { computePower } from "../shared/power.js";
import { MAX_SUBJECTS } from "../shared/observation.js";

const REMEMBER_MS = 180_000;      // 画面から消えた相手を、同じ札のまま覚えておく時間
const uuid = () => crypto.randomUUID();

export function iou(a, b) {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h / (a.w * a.h + b.w * b.h - w * h) : 0;
}

export const place = box => { const x = box.x + box.w / 2; return x < 0.36 ? "左" : x > 0.64 ? "右" : "中央"; };
const sameFamily = (a, b) => a && b && familyOf(a) === familyOf(b);

/** 見た目の特徴に、はっきりした食い違いがないか */
function alike(o, s) {
  if (o.kind === "character" || s.kind === "character") return sameFamily(o.characterId, s.last.characterId);
  const { base } = s, differ = key => o[key] !== "unknown" && base[key] !== "unknown" && o[key] !== base[key];
  if (o.kind !== s.kind || differ("gender")) return false;
  return !o.nameJa || !base.nameJa || o.size === base.size && [...o.nameJa].some(c => base.nameJa.includes(c));
}

/** 観察結果から計測値を決める。キャラクターは一覧表の値、それ以外は係数の掛け算 */
export function measure(o) {
  const character = o.characterId ? CHARACTER_BY_ID.get(o.characterId) : null;
  if (character) return { power:character.value, display:character.display, characterId:character.id };
  return { power:computePower(o), display:null, characterId:null };
}

export class Board {
  constructor() { this.subjects = new Map(); this.serial = 0; this.doubtful = []; }

  get visible() { return [...this.subjects.values()].filter(s => s.visible); }
  get(id) { return this.subjects.get(id); }

  nextTag() {
    const used = new Set([...this.subjects.values()].map(s => s.tag));
    for (let i = 0; i < 26; i++) { const tag = String.fromCharCode(65 + (this.serial + i) % 26); if (!used.has(tag)) { this.serial += i + 1; return tag; } }
    return "Z";
  }

  /** 画像を判定するモデルに渡す、計測済みの相手の一覧 */
  known(now) {
    return [...this.subjects.values()].filter(s => s.visible || now - s.goneAt < REMEMBER_MS)
      .sort((a, b) => b.visible - a.visible || (b.goneAt ?? 0) - (a.goneAt ?? 0)).slice(0, 8)
      .map(s => ({ tag:s.tag, text:`${this.describe(s)}。${s.visible ? `いま画面の${place(s.box)}` : "いまは画面の外"}` }));
  }
  describe(s) {
    const { observation:o, characterId } = s.last, character = characterId ? CHARACTER_BY_ID.get(characterId) : null;
    return [subjectTitle(o, character, "ja"), ...subjectTraits(o, character, "ja", 4)].join("・");
  }

  /**
   * 判定に出てきた相手を、覚えている相手と照らし合わせる。
   * @returns {Map<number, object>} 判定の番号 → 同じ相手
   */
  match(observations, { now, tracked = new Map() }) {
    this.prune(now);
    const pairs = [];
    observations.forEach((o, i) => {
      for (const s of this.subjects.values()) {
        if (!s.visible && now - s.goneAt > REMEMBER_MS) continue;
        const box = tracked.get(s.id), overlap = box ? iou(o.box, box) : 0, named = o.track && o.track === s.tag;
        const same = o.kind === s.kind || sameFamily(o.characterId, s.last.characterId);
        // 札が合えば同じ相手とみなす。札がなくても、枠が大きく重なり種類も同じなら同じ相手
        const score = (named ? (same ? 1 : 0.4) : 0) + (same ? overlap : overlap > 0.6 ? overlap * 0.6 : 0);
        if (score >= 0.4) pairs.push({ i, s, score });
      }
    });
    pairs.sort((a, b) => b.score - a.score);
    const matched = new Map(), used = new Set();
    for (const { i, s } of pairs) if (!matched.has(i) && !used.has(s.id)) { matched.set(i, s); used.add(s.id); }
    // 追跡の枠がずれていて結び付かなくても、残りが 1 対 1 で特徴も合えば、同じ相手とみなす
    for (const kind of new Set(observations.map(o => o.kind))) {
      const rest = observations.flatMap((o, i) => o.kind === kind && !matched.has(i) ? [i] : []), left = [...this.subjects.values()].filter(s => s.visible && s.kind === kind && !used.has(s.id));
      if (rest.length === 1 && left.length === 1 && alike(observations[rest[0]], left[0])) { matched.set(rest[0], left[0]); used.add(left[0].id); }
    }
    // 映っているはずなのに、判定に続けて出てこなかった相手は、追跡が別の物に付いたとみなす
    this.doubtful = [];
    for (const s of this.subjects.values()) if (s.visible) { s.missed = used.has(s.id) ? 0 : (s.missed ?? 0) + 1; if (s.missed >= 2) this.doubtful.push(s.id); }
    return matched;
  }

  /**
   * 判定の結果を反映する。
   * @param {object[]} observations normalizeReport の結果
   * @param {{now:number, tracked?:Map<string,{x:number,y:number,w:number,h:number}>, fresh?:boolean}} context
   *   tracked は撮影した瞬間に追跡していた枠。fresh は声で頼まれた計測（体格なども測り直す）
   */
  apply(observations, { now, tracked = new Map(), fresh = false }) {
    const matched = this.match(observations, { now, tracked });
    const entries = observations.slice(0, MAX_SUBJECTS).map((raw, i) => {
      const known = matched.get(i), o = { ...raw };
      // 測り直しで数値が揺れないよう、体の特徴は最初の見立てを使い続ける。声で頼まれたときだけ見直す
      if (known && !fresh && !o.characterId && known.kind === o.kind) {
        const b = known.base;
        Object.assign(o, { size:b.size, build:b.build, muscle:b.muscle });
        if (b.age !== "unknown") o.age = b.age;
        if (b.gender !== "unknown") o.gender = b.gender;
        if (b.nameJa) { o.nameJa = b.nameJa; o.nameEn = b.nameEn; }
        if (!o.declaredJa && known.declared) Object.assign(o, known.declared);
        if (known.last.observation.traitsJa.length) { o.traitsJa = known.last.observation.traitsJa; o.traitsEn = known.last.observation.traitsEn; }
      }
      const result = measure(o), last = known?.last;
      // キャラクターの値は姿だけで決まるので、武器や構えが変わっても測り直しにはしない
      const moved = !!last && (last.characterId !== result.characterId || (!result.characterId &&
        (last.power !== result.power || last.observation.weapon !== o.weapon || last.observation.stance !== o.stance)));
      const introduced = !!last && !!o.declaredJa && o.declaredJa !== last.observation.declaredJa;
      const change = !known ? "new" : moved ? "changed" : introduced || fresh ? "repeat" : known.visible ? "same" : "back";
      const subject = known ?? { id:uuid(), tag:this.nextTag(), readings:[], firstAt:now };
      subject.kind = o.characterId ? "character" : o.kind;
      if (!known || fresh || known.kind !== o.kind) subject.base = { size:o.size, build:o.build, muscle:o.muscle, age:o.age, gender:o.gender, nameJa:o.nameJa, nameEn:o.nameEn };
      if (o.declaredJa) subject.declared = { declaredSource:o.declaredSource, declaredJa:o.declaredJa, declaredEn:o.declaredEn };
      Object.assign(subject, { visible:true, goneAt:null, box:o.box, lastAt:now, missed:0 });
      if (change === "new" || change === "changed" || change === "repeat") {
        const previous = change === "changed" ? { power:last.power, display:last.display, characterId:last.characterId } : last?.previous ?? null;
        subject.last = { id:uuid(), subjectId:subject.id, at:now, observation:o, previous, ...result };
        subject.readings.push(subject.last);
        if (subject.readings.length > 30) subject.readings.shift();
      }
      this.subjects.set(subject.id, subject);
      return { subject, reading:subject.last, change };
    });
    return entries;
  }

  /** 追跡が切れて表示が消えた */
  leave(id, now) {
    const s = this.subjects.get(id);
    if (!s || !s.visible) return false;
    s.visible = false;
    s.goneAt = now;
    return true;
  }
  /** 光の点滅などで一度消えた相手が、測り直さずに戻った */
  comeBack(id) {
    const s = this.subjects.get(id);
    if (!s || s.visible) return null;
    s.visible = true;
    s.goneAt = null;
    return s;
  }
  clear(now) { for (const s of this.subjects.values()) this.leave(s.id, now); }
  prune(now) { for (const [id, s] of this.subjects) if (!s.visible && now - s.goneAt > REMEMBER_MS) this.subjects.delete(id); }

  /** GPT-Live に渡す「計測済み」の一覧。同じ相手を何度も測らせないために使う */
  summary() {
    const list = this.visible;
    if (!list.length) return "計測済みの相手は、いま画面にいません。人・動物・キャラクターがはっきり映ったら、計測を委任してください。";
    return "計測済み（同じ姿なら測り直さない）: " + list.slice(0, 6).map(s => {
      const o = s.last.observation, state = s.kind === "character" ? "" : `、${o.weapon === "none" ? "武器なし" : "武器あり"}、${o.stance === "relaxed" ? "普段の姿勢" : o.stance === "ready" ? "構えている" : "攻撃中"}`;
      return `画面の${place(s.box)}の${this.describe(s)}（戦闘力 ${readingText(s.last, "ja")}${state}）`;
    }).join("。") + "。";
  }
}

/** 声で伝える内容。画面の数値と同じ文字列を使う */
export function announcement(entries) {
  const news = entries.filter(e => e.change === "new" || e.change === "changed" || e.change === "repeat");
  if (!news.length) return "";
  const lines = news.slice(0, 2).map(({ subject, reading, change }) => {
    const o = reading.observation, character = reading.characterId ? CHARACTER_BY_ID.get(reading.characterId) : null;
    const who = [subjectTitle(o, character, "ja"), ...subjectTraits(o, character, "ja", 2)].join("、"), text = readingText(reading, "ja");
    if (character && reading.power == null && character.sourceType === "なし") return `${who}。原作で数値が公表されていないため「${text}」と表示した`;
    const before = change === "changed" && reading.previous ? reading.previous : null;
    const trend = !before || before.power == null || before.power === reading.power ? "" : `。前の ${readingText(before, "ja")} から${reading.power > before.power ? "上がった" : "下がった"}`;
    return `${who}。戦闘力は ${text}${trend}`;
  });
  if (news.length > 2) lines.push(`ほかに ${news.length - 2} 体も計測した`);
  return `計測の結果: ${lines.join("。")}。特徴と数値を、ひとことで伝えてください。`;
}

/** アルバムに残す内容。日本語と英語の両方を持たせ、あとから切り替えられるようにする */
export function readingRecord({ subject, reading, change }) {
  const o = reading.observation, character = reading.characterId ? CHARACTER_BY_ID.get(reading.characterId) : null, before = reading.previous;
  return {
    subjectId:subject.id, kind:subject.kind, change:change === "back" ? "same" : change, characterId:reading.characterId,
    power:reading.power, previousPower:before?.power ?? null,
    displayJa:readingText(reading, "ja"), displayEn:readingText(reading, "en"),
    titleJa:subjectTitle(o, character, "ja"), titleEn:subjectTitle(o, character, "en"),
    traitsJa:subjectTraits(o, character, "ja").join("・"), traitsEn:subjectTraits(o, character, "en").join(", "),
    previousJa:before ? readingText(before, "ja") : null, previousEn:before ? readingText(before, "en") : null,
  };
}
