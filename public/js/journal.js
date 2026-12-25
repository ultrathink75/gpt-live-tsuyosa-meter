// 動作の記録。実機で起きたことを、あとから時間の流れで確かめるためのもの。設定の「動作の記録をコピー」で取り出す。
// 画像、発言、相手の特徴、アカウントや会話の ID は入れない。
const KEEP = 400;

export class Journal {
  constructor(now = () => performance.now()) { this.now = now; this.start = now(); this.began = new Date().toISOString(); this.list = []; }
  /** @param {string} event @param {object} data 数値と短い分類だけを渡す */
  add(event, data = {}) { this.list.push({ s:+((this.now() - this.start) / 1000).toFixed(2), event, ...data }); if (this.list.length > KEEP) this.list.shift(); }
  /** 1 行に 1 件。貼り付けて読みやすい形にする */
  text(about = {}) { return [JSON.stringify({ began:this.began, browser:navigator.userAgent, ...about }), ...this.list.map(e => JSON.stringify(e))].join("\n"); }
}
