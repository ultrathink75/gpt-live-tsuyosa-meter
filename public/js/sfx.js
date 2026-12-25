// 効果音。機械式の計数器と検定印をまねて、その場で合成する。音声ファイルは使わない。
export class Sounds {
  constructor() { this.on = true; this.volume = 0.5; }
  /** ボタンを押した流れの中で呼ぶ。iPhone では、そうしないと音が出ない */
  unlock(context) {
    this.context ??= context ?? new AudioContext();
    if (!this.out) {
      this.out = this.context.createGain(); this.out.gain.value = this.volume; this.out.connect(this.context.destination);
      const n = this.context.sampleRate * 0.2, noise = this.noise = this.context.createBuffer(1, n, this.context.sampleRate), d = noise.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    }
    void this.context.resume?.().catch(() => {});
  }
  get ready() { return this.on && this.out && this.context.state === "running"; }
  #click(at, pitch, gain, length = 0.018) {
    const c = this.context, s = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    s.buffer = this.noise; f.type = "bandpass"; f.frequency.value = pitch; f.Q.value = 5;
    g.gain.setValueAtTime(gain, at); g.gain.exponentialRampToValueAtTime(0.0001, at + length);
    s.connect(f).connect(g).connect(this.out); s.start(at, Math.random() * 0.1, length + 0.02);
  }
  #tone(at, frequency, gain, length, type = "sine", to = frequency) {
    const c = this.context, o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(frequency, at); if (to !== frequency) o.frequency.exponentialRampToValueAtTime(to, at + length);
    g.gain.setValueAtTime(0.0001, at); g.gain.linearRampToValueAtTime(gain, at + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, at + length);
    o.connect(g).connect(this.out); o.start(at); o.stop(at + length + 0.02);
  }
  /** 数字が回り、止まるまで。強いほど回転が長く、低い響きが加わる */
  roll(tier, seconds = 1.15) {
    if (!this.ready) return;
    const t = this.context.currentTime + 0.1, strong = tier === "extreme" ? 1 : tier === "strong" ? 0.6 : tier === "active" ? 0.3 : 0;
    for (let i = 0, x = 0; x < 1; i++) { this.#click(t + x * seconds, 1900 + 1500 * x + (i % 2) * 260, 0.42 + 0.2 * x); x += 0.022 + 0.055 * x ** 3; }
    if (strong) this.#tone(t, 58, 0.34 * strong, seconds + 0.25, "sawtooth", 58 + 120 * strong);
    const end = t + seconds;
    for (const [ratio, gain, length] of [[1, 0.34, 0.95], [2.76, 0.16, 0.5], [5.4, 0.08, 0.28]]) this.#tone(end, (tier === "extreme" ? 392 : 784) * ratio, gain, length * (1 + strong));
    this.#click(end, 900, 0.9, 0.04);
  }
  /** 検定印を押す音 */
  seal() { if (!this.ready) return; const t = this.context.currentTime + 0.01; this.#tone(t, 150, 0.5, 0.11, "sine", 60); this.#click(t, 700, 0.7, 0.05); }
  /** 計測が始まった合図 */
  scan() { if (!this.ready) return; const t = this.context.currentTime + 0.01; this.#tone(t, 523, 0.1, 0.09, "triangle"); this.#tone(t + 0.075, 698, 0.1, 0.12, "triangle"); }
  shutter() { if (!this.ready) return; const t = this.context.currentTime + 0.01; this.#click(t, 3200, 0.7, 0.02); this.#click(t + 0.07, 2100, 0.7, 0.03); }
  power(on) { if (!this.ready) return; const t = this.context.currentTime + 0.02; this.#tone(t, on ? 220 : 440, 0.16, 0.5, "triangle", on ? 660 : 165); }
}
