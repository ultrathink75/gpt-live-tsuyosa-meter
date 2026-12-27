// 端末に残す設定。読めない値や知らない値は、既定に戻す。
const KEY = "tsuyosa-settings";
export const DEFAULTS = Object.freeze({
  mode:"power",           // 測るもの（power: 戦闘力 / tipsy: 酔っ払い度）
  lang:"ja",              // メーターの表示（ja / en）
  speech:true,            // 結果を声で伝える
  voice:"shida",
  eagerness:"medium",
  sound:true,             // 効果音
  captions:true,          // 字幕
  micMode:"open",         // open: いつも聞く / hold: 押して話す / off: 聞かない
  micId:"",
  estimatePerson:true,    // 人の年代・性別・体格の推定
  voiceOwner:"auto",      // 酔っ払い度で、話の内容をだれの分とみなすか（auto: 話している人、分からなければいちばん大きく写っている人 / subject: いちばん大きく写っている人 / off: 使わない）
  autoCapture:true,       // 計測した瞬間に撮影する
  nudge:false,            // 見落とし対策
  tracking:"auto",        // auto / standard
  timer:0,                // 終了タイマー（分）
  keepAwake:true,
  autoReconnect:true,
  source:"environment",   // environment / user / screen / device:<ID>
});
const CHOICES = { mode:["power", "tipsy"], voiceOwner:["auto", "subject", "off"], lang:["ja", "en"], eagerness:["low", "medium", "high"], micMode:["open", "hold", "off"], tracking:["auto", "standard"], timer:[0, 5, 10, 15, 30, 60] };
export const VOICE_NAMES = {
  shida:"男性・日本語", harema:"女性・日本語", marin:"既定の声",
  gleam:"女性・北米英語", meridian:"男性・北米英語", halo:"女性・英国英語", vesper:"男性・英国英語",
};

// 保存を禁じた設定のブラウザでは、触れただけで例外になる
const browserStorage = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };

export class Settings {
  constructor(storage = browserStorage()) {
    this.storage = storage;
    this.values = { ...DEFAULTS };
    try { for (const [k, v] of Object.entries(JSON.parse(storage?.getItem(KEY) ?? "{}"))) this.#put(k, v); } catch { /* 既定で始める */ }
    this.watchers = [];
  }
  #put(key, value) {
    if (!Object.hasOwn(DEFAULTS, key) || typeof value !== typeof DEFAULTS[key] || (CHOICES[key] && !CHOICES[key].includes(value)) || (typeof value === "string" && value.length > 200)) return false;
    this.values[key] = value;
    return true;
  }
  get(key) { return this.values[key]; }
  set(key, value) {
    if (this.values[key] === value || !this.#put(key, value)) return;
    try { this.storage?.setItem(KEY, JSON.stringify(this.values)); } catch { /* 保存できなくても、今回は使える */ }
    for (const w of this.watchers) w(key, value);
  }
  watch(fn) { this.watchers.push(fn); }
}
