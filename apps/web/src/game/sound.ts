/**
 * Original synthesized sound effects and a light procedural music loop (WebAudio).
 * Nothing is loaded from files, so there is nothing to preload and nothing copied.
 */
export type Sfx = 'flap' | 'score' | 'coin' | 'gem' | 'hit' | 'fall' | 'click' | 'unlock' | 'levelup' | 'pause' | 'phase' | 'claim' | 'error';

const SCALES: Record<string, number[]> = {
  meadow: [0, 2, 4, 7, 9],
  canyon: [0, 3, 5, 7, 10],
  neon: [0, 3, 5, 6, 7, 10],
  frost: [0, 2, 4, 7, 11],
  reef: [0, 2, 5, 7, 9],
  volcano: [0, 1, 5, 7, 8],
  cosmos: [0, 2, 6, 7, 11],
};

class SoundEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sfxGain!: GainNode;
  private musicGain!: GainNode;
  private noise!: AudioBuffer;
  private sfxVolume = 0.8;
  private musicVolume = 0.5;
  private musicTimer: number | null = null;
  private musicStep = 0;
  private nextNoteTime = 0;
  private musicTheme = 'meadow';
  private musicWanted = false;
  private tempo = 104;

  /** Must be called from a user gesture (browser autoplay rules). */
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(this.ctx.destination);
      this.sfxGain = this.ctx.createGain();
      this.sfxGain.connect(this.master);
      this.musicGain = this.ctx.createGain();
      this.musicGain.connect(this.master);
      this.applyVolumes();
      const len = this.ctx.sampleRate * 0.5;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    if (this.musicWanted) this.startMusicLoop();
  }

  setVolumes(sfx: number, music: number) {
    this.sfxVolume = Math.max(0, Math.min(1, sfx));
    this.musicVolume = Math.max(0, Math.min(1, music));
    this.applyVolumes();
    if (this.musicVolume === 0) this.stopMusicLoop();
    else if (this.musicWanted) this.startMusicLoop();
  }

  private applyVolumes() {
    if (!this.ctx) return;
    this.sfxGain.gain.setTargetAtTime(this.sfxVolume * 0.7, this.ctx.currentTime, 0.02);
    this.musicGain.gain.setTargetAtTime(this.musicVolume * 0.22, this.ctx.currentTime, 0.1);
  }

  private tone(freq: number, dur: number, type: OscillatorType, vol: number, when = 0, slideTo?: number, dest?: AudioNode) {
    if (!Number.isFinite(freq) || !Number.isFinite(when) || (slideTo !== undefined && !Number.isFinite(slideTo))) return;
    const c = this.ctx!;
    const t = c.currentTime + when;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest ?? this.sfxGain);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private noiseBurst(dur: number, vol: number, f1: number, f2: number, when = 0) {
    const c = this.ctx!;
    const t = c.currentTime + when;
    const src = c.createBufferSource();
    src.buffer = this.noise;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.2;
    bp.frequency.setValueAtTime(f1, t);
    bp.frequency.exponentialRampToValueAtTime(f2, t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(bp).connect(g).connect(this.sfxGain);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  play(s: Sfx) {
    if (!this.ctx || this.sfxVolume <= 0 || this.ctx.state !== 'running') return;
    switch (s) {
      case 'flap':
        this.noiseBurst(0.13, 0.5, 1400, 420);
        this.tone(520, 0.08, 'sine', 0.12, 0, 760);
        break;
      case 'score':
        this.tone(880, 0.09, 'triangle', 0.32);
        this.tone(1320, 0.14, 'triangle', 0.28, 0.07);
        break;
      case 'coin':
        this.tone(1046, 0.07, 'square', 0.12);
        this.tone(1568, 0.12, 'square', 0.1, 0.05);
        break;
      case 'gem':
        [1318, 1661, 1976, 2637].forEach((f, i) => this.tone(f, 0.12, 'triangle', 0.2, i * 0.04));
        break;
      case 'hit':
        this.tone(150, 0.25, 'sine', 0.7, 0, 45);
        this.noiseBurst(0.18, 0.6, 900, 120);
        break;
      case 'fall':
        this.tone(620, 0.45, 'triangle', 0.18, 0.12, 140);
        break;
      case 'click':
        this.tone(660, 0.05, 'triangle', 0.15);
        break;
      case 'pause':
        this.tone(520, 0.08, 'sine', 0.2);
        this.tone(390, 0.1, 'sine', 0.18, 0.06);
        break;
      case 'phase':
        this.tone(330, 0.3, 'sawtooth', 0.08, 0, 660);
        this.noiseBurst(0.4, 0.2, 300, 2400);
        break;
      case 'claim':
      case 'unlock':
        [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.18, 'triangle', 0.24, i * 0.07));
        break;
      case 'levelup':
        [392, 523, 659, 784, 1046, 1318].forEach((f, i) => this.tone(f, 0.22, 'square', 0.1, i * 0.08));
        this.tone(1568, 0.6, 'triangle', 0.2, 0.5);
        break;
      case 'error':
        this.tone(220, 0.15, 'square', 0.12);
        this.tone(180, 0.2, 'square', 0.12, 0.12);
        break;
    }
  }

  // ---------------------------------------------------------------- music
  setMusic(on: boolean, theme = this.musicTheme) {
    this.musicWanted = on;
    if (theme !== this.musicTheme) {
      this.musicTheme = theme;
      this.tempo = theme === 'neon' ? 118 : theme === 'cosmos' ? 92 : theme === 'volcano' ? 112 : 104;
    }
    if (on) this.startMusicLoop();
    else this.stopMusicLoop();
  }

  private startMusicLoop() {
    if (!this.ctx || this.musicTimer !== null || this.musicVolume <= 0) return;
    this.nextNoteTime = this.ctx.currentTime + 0.1;
    this.musicTimer = window.setInterval(() => this.schedule(), 90);
  }

  private stopMusicLoop() {
    if (this.musicTimer !== null) window.clearInterval(this.musicTimer);
    this.musicTimer = null;
  }

  private schedule() {
    const c = this.ctx;
    if (!c || c.state !== 'running') return;
    const stepDur = 60 / this.tempo / 2;
    const scale = SCALES[this.musicTheme] ?? SCALES.meadow!;
    const root = this.musicTheme === 'cosmos' ? 196 : this.musicTheme === 'neon' ? 220 : 261.6;
    while (this.nextNoteTime < c.currentTime + 0.3) {
      const step = this.musicStep % 64;
      const bar = Math.floor(step / 16);
      const prog = [0, 3, 4, 2][bar]!;
      const when = this.nextNoteTime - c.currentTime;
      // bass on beats
      if (step % 4 === 0) {
        const deg = scale[prog % scale.length]!;
        this.tone((root / 2) * Math.pow(2, deg / 12), stepDur * 1.8, 'triangle', 0.5, when, undefined, this.musicGain);
      }
      // gentle lead: deterministic melody from step hash
      const h = (step * 2654435761) >>> 0;
      if (step % 2 === 0 && (h >>> 7) % 3 !== 0) {
        const idx = (prog + ((h >>> 3) % 5)) % scale.length;
        const oct = (h >>> 11) % 4 === 0 ? 2 : 1;
        this.tone(root * oct * Math.pow(2, scale[idx]! / 12), stepDur * 1.6, 'sine', 0.28, when, undefined, this.musicGain);
      }
      // soft hat
      if (step % 2 === 1) {
        const t = this.nextNoteTime;
        const src = c.createBufferSource();
        src.buffer = this.noise;
        const hp = c.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 7000;
        const g = c.createGain();
        g.gain.setValueAtTime(0.06, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
        src.connect(hp).connect(g).connect(this.musicGain);
        src.start(t);
        src.stop(t + 0.05);
      }
      this.nextNoteTime += stepDur;
      this.musicStep++;
    }
  }

  suspend() {
    if (this.ctx?.state === 'running') void this.ctx.suspend();
  }
  resume() {
    if (this.ctx?.state === 'suspended') void this.ctx.resume();
  }
}

export const sound = new SoundEngine();

export function vibrate(pattern: number | number[], enabled: boolean) {
  if (enabled && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate(pattern);
    } catch {
      /* unsupported */
    }
  }
}
