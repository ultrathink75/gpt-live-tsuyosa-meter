// 計測の流れ。GPT-Live から「いま測って」と届いたら、1 枚撮り、判定し、計測盤に反映して、声で伝える内容を返す。
import { Emitter } from "./emitter.js";
import { MEASURES } from "./measures.js";
import { MAX_SUBJECTS } from "../shared/observation.js";

const MIN_GAP = 2500;       // 続けて測るときに、あける時間
const SAME_MOMENT = 1200;   // 撮影のすぐ後に重ねて届いた合図は、同じ出来事とみなす
const CARE_SAY = "まず、具合の悪そうな人がいたら一人にせず、呼んでも反応がないときは 119 番へ、と落ち着いた声で短く伝えてください。この部分では冗談を言わないでください。";
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** 出来事: state {scanning} / result {shot, entries, voice, timing} / care {}（体調を気づかう案内を出す。計測は続ける）/ young {}（子どもに見えて測らなかった）/ trouble {error} */
export class Scanner extends Emitter {
  /**
   * @param {{board:import("./board.js").Board, tracks:import("./tracks.js").Tracks,
   *   grab:()=>Promise<{time:number, at:number, image:string, still:any}|null>, scan:(request:object)=>Promise<{subjects:any[]}>,
   *   heard:()=>string, estimatePerson:()=>boolean, mode?:()=>"power"|"tipsy", talk?:(at:number)=>{lines:object[], how:object}, link:()=>{say:Function, think:Function}|null, speech:()=>boolean}} parts
   */
  constructor(parts) { super(); Object.assign(this, parts); this.waiting = []; this.running = false; this.lastAt = -Infinity; this.epoch = 0; }

  /** @param {{id?:string|null, voice?:boolean}} ticket id は GPT-Live の委任の番号。結果を返すときに使う */
  request({ id = null, voice = false } = {}) {
    this.waiting.push({ id, voice, at:performance.now() });
    if (!this.running) void this.#run();
  }
  /** 終了や映像の停止で、残っている計測を捨てる */
  cancel() { this.epoch++; this.waiting = []; }

  async #run() {
    this.running = true;
    const epoch = this.epoch;
    try {
      while (this.waiting.length && epoch === this.epoch) {
        const gap = this.lastAt + MIN_GAP - performance.now();
        // 声で頼まれたときは、待たせない
        if (gap > 0 && !this.waiting.some(t => t.voice)) { await sleep(gap); continue; }
        await this.#measure(this.waiting.splice(0), epoch);
      }
    } finally {
      this.running = false;
      this.emit("state", { scanning:false });
      if (this.waiting.length) void this.#run();
    }
  }

  #answer(tickets, text, spoken) {
    const link = this.link();
    if (!link) return;
    const [first, ...rest] = tickets;
    if (spoken && this.speech()) link.say(text, first.id); else link.think(text, first.id);
    for (const t of rest) if (t.id) link.think("同じ計測に含めました。何も言わないでください。", t.id);
  }

  async #measure(tickets, epoch) {
    this.lastAt = performance.now();
    const shot = await this.grab();
    if (!shot) { this.#answer(tickets, "いまは映像が届いていないため、計測できませんでした。", tickets.some(t => t.voice)); return; }
    this.emit("state", { scanning:true, voice:tickets.some(t => t.voice) });
    const tracked = this.tracks.positions(), mode = this.mode?.() ?? "power", measure = MEASURES[mode], talk = mode === "tipsy" ? this.talk(shot.time) : null, heard = talk ? talk.lines.map(l => l.text).join(" / ").slice(-400) : this.heard(), since = t => Math.round(performance.now() - t), timing = { wait:Math.round(shot.time - tickets[0].at) };
    try {
      const report = await this.scan({ image:shot.image, known:this.board.known(shot.time), heard, shot, mode });
      if (epoch !== this.epoch) return;
      Object.assign(timing, { scan:since(shot.time), server:report.ms ?? null, tokens:report.tokens ?? null });
      const late = this.waiting.filter(t => t.at - shot.time < SAME_MOMENT);
      this.waiting = this.waiting.filter(t => !late.includes(t));
      tickets = [...tickets, ...late];
      const voice = tickets.some(t => t.voice);
      const { seen, context = {}, care, young } = measure.read(report, { estimatePerson:this.estimatePerson(), heard, ...talk });
      if (care) this.emit("care", {});
      const entries = this.board.apply(seen, { now:shot.time, tracked, fresh:voice, ...context });
      if (young && !entries.length) this.emit("young", {});
      for (const id of [...this.board.doubtful]) this.tracks.drop(id, true);
      // 体調を気づかう案内は、結果より先に、落ち着いて伝えてもらう
      const words = [care ? CARE_SAY : "", measure.announce(entries)].filter(Boolean).join(" ");
      if (words) this.#answer(tickets, words, true);
      else this.#answer(tickets, entries.length ? "計測済みの相手に変化はありませんでした。何も言わないでください。" : voice ? measure.nobody : "はっきり写っている相手はいませんでした。何も言わないでください。", voice && !entries.length);
      // 撮ってから判定が届くまでに相手は動いている。いまの位置まで追いつけた相手だけ、メーターを出す
      const placed = await Promise.all(entries.map(e => this.tracks.anchor(e.subject.id, e.subject.box, shot.time)));
      if (epoch !== this.epoch) return;
      entries.forEach((e, i) => { if (!placed[i]) this.board.leave(e.subject.id, performance.now()); });
      // 同時に出すメーターは 4 つまで。増えたら、いま測っていない相手の古いほうから外す
      const extra = this.board.visible.filter(s => !entries.some(e => e.subject === s)).sort((a, b) => a.lastAt - b.lastAt);
      for (const s of extra.slice(0, Math.max(0, this.board.visible.length - MAX_SUBJECTS))) this.tracks.drop(s.id, true);
      this.emit("result", { shot, entries:entries.map((e, i) => ({ ...e, placed:placed[i] })), voice, timing:{ ...timing, total:since(shot.time) } });
      this.link()?.think(this.board.summary());
    } catch (error) {
      if (epoch !== this.epoch) return;
      this.#answer(tickets, "計測に失敗しました。数値は言わないでください。", false);
      this.emit("trouble", { error });
    }
  }
}
