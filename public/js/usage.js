// 利用時間の記録。30 秒ごとに送り、終わったときの値は届くまで端末に控えておく。
const EVERY = 30_000, KEEP = "tsuyosa-final";

const read = () => { try { const list = JSON.parse(localStorage.getItem(KEEP) ?? "[]"); return Array.isArray(list) ? list.slice(-20) : []; } catch { return []; } };
const write = list => { try { if (list.length) localStorage.setItem(KEEP, JSON.stringify(list)); else localStorage.removeItem(KEEP); } catch { /* 保存できない環境では、その場の送信だけに頼る */ } };

export class UsageLog {
  /** @param {{post:(body:object, keepalive?:boolean)=>Promise<any>, onLimits?:(l:object)=>void, onEnded?:(reason:string)=>void}} hooks */
  constructor({ post, onLimits = () => {}, onEnded = () => {} }) { Object.assign(this, { post, onLimits, onEnded }); this.rid = null; this.failures = 0; }

  begin(rid) { this.rid = rid; this.startedAt = Date.now(); this.reported = null; this.failures = 0; clearInterval(this.timer); this.timer = setInterval(() => this.tick(), EVERY); }
  /** GPT-Live から届く累計。届くまでは、つながっている時間で見積もる */
  update(seconds) { if (Number.isFinite(seconds) && seconds >= 0) this.reported = { seconds, at:Date.now() }; }
  get seconds() {
    if (!this.rid) return 0;
    const since = this.reported ? (Date.now() - this.reported.at) / 1000 : (Date.now() - this.startedAt) / 1000;
    return Math.floor(this.reported ? this.reported.seconds + (since > 25 ? since : 0) : since);
  }
  async tick() {
    const rid = this.rid;
    if (!rid) return;
    try {
      const r = await this.post({ rid, seconds:this.seconds });
      if (this.rid !== rid) return;
      this.failures = 0;
      this.onLimits(r.limits);
      if (r.ended) this.onEnded(r.reason ?? "closed");
    } catch (e) {
      // 記録できない状態が続いたら、上限を超えて使い続けないよう止める
      if (this.rid === rid && (++this.failures >= 4 || e?.login)) this.onEnded("usage_unrecorded");
    }
  }
  /** @returns {{rid:string, seconds:number}|null} つなぎ直しに使う、切れた会話の控え */
  end({ seconds, confirmed = false, reason }) {
    if (!this.rid) return null;
    const last = { rid:this.rid, seconds:Math.floor(seconds ?? this.seconds), confirmed, ended:true, reason, at:Date.now() };
    clearInterval(this.timer);
    this.rid = null;
    write([...read(), last]);
    void this.flush();
    return { rid:last.rid, seconds:last.seconds };
  }
  async flush() {
    for (const { at, ...item } of read()) {
      const done = await this.post(item, true).then(r => { this.onLimits(r.limits); return true; }, e => [400, 404].includes(e?.status));
      if (done || Date.now() - at > 3 * 86_400_000) write(read().filter(i => i.rid !== item.rid));
    }
  }
}
