import type { Music, Sfx } from "./edit-plan";
import { BEAT } from "./edit-plan";

/**
 * Every beat and sound effect in an edit is synthesized here, so there's no
 * music to license and nothing to download.
 */
export class EditSound {
  readonly out: GainNode;
  private noise: AudioBuffer;

  constructor(private ctx: AudioContext) {
    const squash = ctx.createDynamicsCompressor();
    this.out = ctx.createGain();
    this.out.gain.value = 0.8;
    squash.connect(this.out);
    this.bus = squash;
    this.noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  /** Everything audible goes through here, clips included. */
  readonly bus: AudioNode;

  private tone(type: OscillatorType, from: number, to: number, at: number, len: number, vol: number, attack = 0.005) {
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(from, at);
    if (to !== from) o.frequency.exponentialRampToValueAtTime(to, at + len);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(vol, at + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, at + len);
    o.connect(g).connect(this.bus);
    o.start(at);
    o.stop(at + len + 0.02);
  }

  private hiss(at: number, len: number, vol: number, filter: BiquadFilterType, from: number, to = from, q = 1) {
    const s = this.ctx.createBufferSource();
    const f = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    s.buffer = this.noise;
    s.loop = true;
    f.type = filter;
    f.Q.value = q;
    f.frequency.setValueAtTime(from, at);
    if (to !== from) f.frequency.exponentialRampToValueAtTime(to, at + len);
    g.gain.setValueAtTime(vol, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + len);
    s.connect(f).connect(g).connect(this.bus);
    s.start(at, Math.random() * 0.5);
    s.stop(at + len + 0.02);
  }

  /** Music for one shot. `beat` is the shot's position on the edit's beat grid, so runs of shots stay in time. */
  music(kind: Music, at: number, seconds: number, beat: number, vol: number) {
    if (kind === "none") return;
    const step = BEAT / 4;
    const steps = Math.round(seconds / step);
    for (let i = 0; i < steps; i++) {
      const n = beat * 4 + i;
      const t = at + i * step;
      const s = n % 16;
      const bar = Math.floor(n / 16) % 4;
      if (kind === "beat") {
        if ([0, 4, 8, 11, 14].includes(s)) this.tone("sine", 150, 42, t, 0.22, 0.9 * vol);
        if (s === 4 || s === 12) this.hiss(t, 0.14, 0.4 * vol, "bandpass", 1800);
        if (s % 4 === 2) this.hiss(t, 0.05, 0.22 * vol, "highpass", 8000);
        if ([0, 3, 6, 10, 13].includes(s)) {
          const root = [55, 55, 65.4, 49][bar];
          this.tone("sawtooth", root, root, t, 0.16, 0.22 * vol);
          this.tone("square", root * 4, root * 4, t, 0.09, 0.07 * vol);
          this.tone("square", root * 6, root * 6, t, 0.09, 0.05 * vol);
        }
      } else if (kind === "elevator") {
        const chord = [[261.6, 329.6, 392, 493.9], [220, 261.6, 329.6, 392], [293.7, 349.2, 440, 523.3], [196, 246.9, 293.7, 349.2]][bar];
        if (s === 0 || s === 6 || s === 10) for (const f of chord) this.tone("triangle", f, f, t, 0.3, 0.09 * vol, 0.02);
        if (s === 0 || s === 8) this.tone("sine", chord[0] / 2, chord[0] / 2, t, 0.35, 0.3 * vol, 0.01);
        if (s % 2 === 0) this.hiss(t, 0.03, 0.05 * vol, "highpass", 9000);
        if ([2, 4, 7, 12].includes(s)) this.tone("sine", chord[(s + bar) % 4] * 2, chord[(s + bar) % 4] * 2, t, 0.25, 0.12 * vol, 0.02);
      } else {
        if (s === 0 || s === 2) this.tone("sine", 70, 38, t, 0.25, 0.8 * vol);
        this.tone("sawtooth", 110, 110, t, step * 0.9, 0.05 * vol, 0.02);
        this.tone("sawtooth", 116.5, 116.5, t, step * 0.9, 0.05 * vol, 0.02);
        if (s === 8) this.tone("sine", 880, 880, t, 0.5, 0.05 * vol, 0.1);
      }
    }
  }

  sfx(kind: Sfx, t: number) {
    switch (kind) {
      case "airhorn":
        for (const [d, len] of [[0, 0.13], [0.17, 0.13], [0.34, 0.6]]) for (const f of [466, 470, 587]) this.tone("sawtooth", f, f * 0.98, t + d, len, 0.22, 0.01);
        break;
      case "boom":
        this.tone("sine", 110, 28, t, 1.3, 1);
        this.tone("triangle", 220, 40, t, 0.4, 0.5);
        this.hiss(t, 0.5, 0.4, "lowpass", 900, 80);
        break;
      case "scratch":
        this.hiss(t, 0.12, 0.9, "bandpass", 700, 4200, 5);
        this.hiss(t + 0.12, 0.2, 0.9, "bandpass", 4200, 400, 5);
        break;
      case "ding":
        for (const [f, v] of [[1568, 0.4], [3136, 0.15], [4700, 0.06]]) this.tone("sine", f, f, t, 1.1, v);
        break;
      case "crickets":
        for (let c = 0; c < 3; c++) for (let i = 0; i < 4; i++) this.tone("sine", 4300, 4300, t + c * 0.45 + i * 0.05, 0.035, 0.18);
        break;
      case "trombone":
        [311, 293.7, 277.2].forEach((f, i) => this.tone("sawtooth", f, f, t + i * 0.3, 0.27, 0.28, 0.03));
        this.tone("sawtooth", 261.6, 225, t + 0.9, 0.9, 0.3, 0.03);
        break;
      case "drumroll":
        for (let i = 0; i < 26; i++) this.hiss(t + i * 0.045, 0.06, 0.12 + i * 0.012, "bandpass", 1500);
        this.hiss(t + 1.2, 0.7, 0.5, "highpass", 5000);
        break;
      case "whoosh":
        this.hiss(t, 0.4, 0.6, "bandpass", 300, 3500, 2);
        break;
      case "buzzer":
        this.tone("square", 98, 98, t, 0.65, 0.3, 0.01);
        this.tone("sawtooth", 104, 104, t, 0.65, 0.3, 0.01);
        break;
    }
  }
}
