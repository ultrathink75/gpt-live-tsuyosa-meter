// 酔っ払い度の計測盤。同じ相手の見分け方は戦闘力の計測盤と同じで、値の決め方と伝え方だけが違う。DOM には触れない。
import { Board, place } from "./board.js";
import { basisOf, titleOf, traitsOf, valueText } from "../shared/reading.js";
import { MAX_TIPSY, TIPSY_RULE, computeTipsy, tipsyMood } from "../shared/tipsy.js";

const uuid = () => crypto.randomUUID();

export class TipsyBoard extends Board {
  describe(s) { return [titleOf(s.last, "ja"), ...s.last.observation.traitsJa.slice(1)].join("・"); }

  /**
   * @param {object[]} observations normalizeTipsy の seen
   * @param {{now:number, tracked?:Map<string,object>, fresh?:boolean, speech?:{index:number, cues:string[], why:string}}} context
   *   speech は、本人の発言だと確かめられた手がかり。index はその人の番号で、だれの話か分からなければ -1
   */
  apply(observations, { now, tracked = new Map(), fresh = false, speech = { index:-1, cues:[], why:"silent" } }) {
    const matched = this.match(observations, { now, tracked });
    return observations.slice(0, MAX_TIPSY).map((raw, i) => {
      const known = matched.get(i), last = known?.last, subject = known ?? { id:uuid(), tag:this.nextTag(), readings:[], firstAt:now, heard:new Map() };
      // 呼び名が測るたびに変わらないよう、服装は最初の見立てを使い続ける
      const o = known && !fresh && last.observation.traitsJa.length ? { ...raw, traitsJa:last.observation.traitsJa, traitsEn:last.observation.traitsEn } : raw;
      // 話すのをやめたとたんに数値が落ちないよう、確かめた話の手がかりは少しのあいだ残す
      if (i === speech.index) for (const c of speech.cues) subject.heard.set(c, now);
      for (const [c, at] of subject.heard) if (now - at > TIPSY_RULE.rememberMs) subject.heard.delete(c);
      const cues = [...subject.heard.keys()], { score, fromVideo, fromSpeech } = computeTipsy({ video:o.video, speech:cues });
      const moved = !!last && (Math.abs(last.tipsy - score) >= TIPSY_RULE.step || tipsyMood(last.tipsy) !== tipsyMood(score));
      const change = !known ? "new" : moved ? "changed" : fresh ? "repeat" : known.visible ? "same" : "back";
      subject.kind = o.kind;
      subject.base = { nameJa:o.nameJa };
      Object.assign(subject, { visible:true, goneAt:null, box:o.box, lastAt:now, missed:0 });
      if (change === "new" || change === "changed" || change === "repeat") {
        const previous = change === "changed" ? { mode:"tipsy", tipsy:last.tipsy } : last?.previous ?? null;
        subject.last = { id:uuid(), subjectId:subject.id, at:now, mode:"tipsy", observation:o, previous, power:null, characterId:null, tipsy:score, fromVideo, fromSpeech, speech:cues, why:i === speech.index ? "linked" : speech.why };
        subject.readings.push(subject.last);
        if (subject.readings.length > 30) subject.readings.shift();
      }
      this.subjects.set(subject.id, subject);
      return { subject, reading:subject.last, change };
    });
  }

  summary() {
    const list = this.visible;
    if (!list.length) return "計測済みの相手は、いま画面にいません。大人がはっきり映ったら、計測を委任してください。";
    return "計測済み（同じ様子なら測り直さない）: " + list.slice(0, 6).map(s => `画面の${place(s.box)}の${this.describe(s)}（酔っ払い度 ${valueText(s.last, "ja")}、${traitsOf(s.last, "ja").slice(1).join("・") || "手がかりなし"}）`).join("。") + "。";
  }
}

/** 声で伝える内容。画面の数値と同じ文字列を使う */
export function tipsyAnnouncement(entries) {
  const news = entries.filter(e => ["new", "changed", "repeat"].includes(e.change));
  if (!news.length) return "";
  const lines = news.slice(0, 2).map(({ reading, change }) => {
    const [mood, ...cues] = traitsOf(reading, "ja", 3), before = change === "changed" ? reading.previous.tipsy : null;
    const trend = before === null || before === reading.tipsy ? "" : `。前の ${before} から${reading.tipsy > before ? "上がった" : "下がった"}`;
    return `${[titleOf(reading, "ja"), ...cues].join("、")}。酔っ払い度は ${reading.tipsy}、${mood}${trend}`;
  });
  if (news.length > 2) lines.push(`ほかに ${news.length - 2} 人も計測した`);
  return `計測の結果: ${lines.join("。")}。手がかりと数値を、ひとことで楽しく伝えてください。もっと飲むようには勧めないでください。`;
}

/** アルバムに残す内容。発言の言葉そのものは入れない */
export function tipsyRecord({ subject, reading, change }) {
  const before = reading.previous, traits = l => [traitsOf(reading, l).join(l === "ja" ? "・" : ", "), basisOf(reading, l)].join(l === "ja" ? "／" : " / ");
  return {
    subjectId:subject.id, kind:subject.kind, change:change === "back" ? "same" : change, characterId:null, mode:"tipsy",
    power:null, previousPower:null, tipsy:reading.tipsy, previousTipsy:before?.tipsy ?? null,
    displayJa:valueText(reading, "ja"), displayEn:valueText(reading, "en"), titleJa:titleOf(reading, "ja"), titleEn:titleOf(reading, "en"),
    traitsJa:traits("ja"), traitsEn:traits("en"), previousJa:before ? valueText(before, "ja") : null, previousEn:before ? valueText(before, "en") : null,
  };
}
