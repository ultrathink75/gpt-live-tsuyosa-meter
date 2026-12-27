// 測るもの（モード）ごとの違い。計測の流れ（scanner.js）は共通で、答えの読み方と言葉だけを差し替える。
import { Board, announcement, readingRecord } from "./board.js";
import { TipsyBoard, tipsyAnnouncement, tipsyRecord } from "./tipsy-board.js";
import { confirmDeclared, normalizeReport } from "../shared/observation.js";
import { alertOf, confirmCues, linkSpeech, normalizeTipsy } from "../shared/tipsy.js";

export const MEASURES = {
  power:{
    board:() => new Board(), announce:announcement, record:readingRecord,
    nobody:"はっきり写っている相手がいないため、計測できませんでした。",
    /** @returns {{seen:object[], context?:object, care?:boolean, young?:number}} */
    read:(report, { estimatePerson, heard }) => ({ seen:normalizeReport(report, { estimatePerson }).map(o => confirmDeclared(o, heard)) }),
  },
  tipsy:{
    board:() => new TipsyBoard(), announce:tipsyAnnouncement, record:tipsyRecord,
    nobody:"はっきり写っている大人がいないため、計測しませんでした。",
    read:(report, { lines, how }) => {
      const { seen, young, resting } = normalizeTipsy(report), link = linkSpeech(seen, lines, how);
      return { seen, young, care:resting > 0 || alertOf(lines.map(l => l.text).join("。")) === "care", context:{ speech:{ index:link.index, cues:confirmCues(report?.speech, link.lines), why:link.why } } };
    },
  },
};

/** 途中でモードを変えたときに、GPT-Live へ送るふるまいの指示。1 回に送れるのは 500 トークンまで */
export const SWITCHED = {
  power:"測るものを「戦闘力」に戻しました。これからは、まだ測っていない人・動物・キャラクターがはっきり映ったとき、武器・構え・姿が変わったとき、計測を頼まれたときに、計測を委任してください。結果は、特徴と戦闘力の数値をひとことで伝えます。酔っ払い度の話はもうしません。この切り替えのことは口に出さないでください。",
  tipsy:"測るものを「酔っ払い度」に変えました。持ち物・身ぶり・服装・話の内容だけで決める、遊びの数値です。これからは、まだ測っていない大人や動物がはっきり映ったとき、測った相手が飲み物を手にした、乾杯した、肩を組んだ、歌った、頭にネクタイを巻いたとき、「酔ってない」「もう一杯」のような話をしたとき、計測を頼まれたときに、計測を委任してください。武器では委任しません。顔色や体調には触れず、飲酒を勧めず、運転してよいかを聞かれたら「この数値では分かりません。飲んだら運転しないでください」と答えます。戦闘力の話はもうしません。この切り替えのことは口に出さないでください。",
};
