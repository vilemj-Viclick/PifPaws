/**
 * Sound effects, synthesised with the Web Audio API. There are no audio files: every sound is
 * generated from oscillators and filtered noise, so nothing is copyrighted and nothing is downloaded.
 *
 * Each category has several variations which are cycled through (not picked at random), so two
 * consecutive shots, deaths, ... never sound identical.
 */
import {
  ARENA_W,
  SOUND_DEFAULT_MUTED,
  SOUND_DEFAULT_VOLUME,
  SOUND_OTHERS_GAIN,
  SOUND_VOLUME_DEATH,
  SOUND_VOLUME_SHOT,
  SOUND_VOLUME_SPAWN,
  SOUND_VOLUME_TELEPORT,
} from './constants';

export type SoundKind = 'shot' | 'teleport' | 'death' | 'spawn';

// ---------- building blocks ----------

const noiseBuffers = new WeakMap<BaseAudioContext, AudioBuffer>();
function noiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  let b = noiseBuffers.get(ctx);
  if (!b) {
    b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    noiseBuffers.set(ctx, b);
  }
  return b;
}

function envelope(g: GainNode, t: number, attack: number, dur: number, peak: number): void {
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(attack + 0.005, dur));
}

interface ToneOpts {
  type?: OscillatorType;
  f0: number;
  f1: number;
  dur: number;
  gain: number;
  attack?: number;
  vibRate?: number;
  vibDepth?: number;
  lowpass?: number;
}

function tone(ctx: BaseAudioContext, dest: AudioNode, t: number, o: ToneOpts): void {
  const osc = ctx.createOscillator();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(o.f0, t);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1), t + o.dur);
  if (o.vibRate) {
    const lfo = ctx.createOscillator();
    const depth = ctx.createGain();
    lfo.frequency.value = o.vibRate;
    depth.gain.value = o.vibDepth ?? 20;
    lfo.connect(depth);
    depth.connect(osc.frequency);
    lfo.start(t);
    lfo.stop(t + o.dur + 0.05);
  }
  const g = ctx.createGain();
  envelope(g, t, o.attack ?? 0.004, o.dur, o.gain);
  if (o.lowpass) {
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = o.lowpass;
    osc.connect(lp);
    lp.connect(g);
  } else {
    osc.connect(g);
  }
  g.connect(dest);
  osc.start(t);
  osc.stop(t + o.dur + 0.05);
}

interface NoiseOpts {
  type: BiquadFilterType;
  f0: number;
  f1?: number;
  q?: number;
  dur: number;
  gain: number;
  attack?: number;
}

function noise(ctx: BaseAudioContext, dest: AudioNode, t: number, o: NoiseOpts): void {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(ctx);
  const f = ctx.createBiquadFilter();
  f.type = o.type;
  f.Q.value = o.q ?? 0.7;
  f.frequency.setValueAtTime(o.f0, t);
  if (o.f1) f.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1), t + o.dur);
  const g = ctx.createGain();
  envelope(g, t, o.attack ?? 0.002, o.dur, o.gain);
  src.connect(f);
  f.connect(g);
  g.connect(dest);
  src.start(t, Math.random() * 0.5);
  src.stop(t + o.dur + 0.05);
}

/** +-6 % pitch jitter so even the same variation is never exactly repeated. */
const jit = () => 1 + (Math.random() - 0.5) * 0.12;

// ---------- the sounds ----------

type Synth = (ctx: BaseAudioContext, dest: AudioNode, t: number) => void;

/** Silenced-gun shots: a soft airy "pfft" with a low thump, sometimes a little video-game "pew". */
const SHOTS: Synth[] = [
  (c, d, t) => {
    noise(c, d, t, { type: 'bandpass', f0: 2200 * jit(), f1: 900, q: 0.9, dur: 0.09, gain: 0.5 });
    tone(c, d, t, { f0: 200 * jit(), f1: 70, dur: 0.07, gain: 0.45 });
    noise(c, d, t, { type: 'highpass', f0: 5000, dur: 0.012, gain: 0.12 });
  },
  (c, d, t) => {
    noise(c, d, t, { type: 'lowpass', f0: 1500 * jit(), f1: 400, dur: 0.1, gain: 0.55 });
    tone(c, d, t, { type: 'triangle', f0: 160 * jit(), f1: 55, dur: 0.09, gain: 0.5 });
    tone(c, d, t, { f0: 1100, f1: 400, dur: 0.08, gain: 0.1 });
  },
  (c, d, t) => {
    noise(c, d, t, { type: 'bandpass', f0: 3200 * jit(), f1: 1800, q: 1.2, dur: 0.06, gain: 0.45 });
    tone(c, d, t, { f0: 260 * jit(), f1: 90, dur: 0.05, gain: 0.35 });
    noise(c, d, t, { type: 'highpass', f0: 6000, dur: 0.01, gain: 0.15 });
  },
  (c, d, t) => {
    noise(c, d, t, { type: 'bandpass', f0: 1400 * jit(), f1: 600, q: 0.7, dur: 0.12, gain: 0.5 });
    tone(c, d, t, { f0: 140 * jit(), f1: 50, dur: 0.11, gain: 0.5 });
    tone(c, d, t, { type: 'triangle', f0: 900, f1: 250, dur: 0.1, gain: 0.1 });
  },
  (c, d, t) => {
    noise(c, d, t, { type: 'bandpass', f0: 2800 * jit(), f1: 1200, q: 1, dur: 0.08, gain: 0.42 });
    tone(c, d, t, { f0: 220 * jit(), f1: 80, dur: 0.07, gain: 0.4 });
    tone(c, d, t, { f0: 1800, f1: 600, dur: 0.06, gain: 0.12 });
    noise(c, d, t + 0.02, { type: 'lowpass', f0: 600, dur: 0.15, gain: 0.08 }); // the silencer's tail
  },
];

/** Teleport: a quick sweep and a little blip when it arrives. */
const TELEPORTS: Synth[] = [
  (c, d, t) => {
    tone(c, d, t, { f0: 250 * jit(), f1: 1500, dur: 0.17, gain: 0.3, vibRate: 30, vibDepth: 60 });
    noise(c, d, t, { type: 'bandpass', f0: 2000, f1: 5000, q: 3, dur: 0.17, gain: 0.12 });
    tone(c, d, t + 0.19, { f0: 1100, f1: 700, dur: 0.07, gain: 0.25 });
  },
  (c, d, t) => {
    tone(c, d, t, { type: 'triangle', f0: 1400 * jit(), f1: 300, dur: 0.12, gain: 0.28 });
    tone(c, d, t + 0.1, { f0: 300, f1: 1800, dur: 0.1, gain: 0.25 });
    tone(c, d, t + 0.2, { f0: 1500, f1: 900, dur: 0.06, gain: 0.22 });
  },
  (c, d, t) => {
    tone(c, d, t, { type: 'square', f0: 600 * jit(), f1: 2400, dur: 0.14, gain: 0.1, vibRate: 40, vibDepth: 100, lowpass: 2500 });
    noise(c, d, t, { type: 'highpass', f0: 3000, f1: 6000, dur: 0.14, gain: 0.1 });
    tone(c, d, t + 0.18, { f0: 1000, f1: 600, dur: 0.07, gain: 0.25 });
  },
];

const splat = (c: BaseAudioContext, d: AudioNode, t: number, lp0: number, lp1: number, dur: number, thump: number) => {
  noise(c, d, t, { type: 'lowpass', f0: lp0, f1: lp1, dur, gain: 0.8, q: 0.9 });
  tone(c, d, t, { f0: thump, f1: 40, dur: 0.18, gain: 0.6 });
  noise(c, d, t + 0.05, { type: 'bandpass', f0: 2500, q: 2, dur: 0.03, gain: 0.25 }); // wet drips
  noise(c, d, t + 0.09, { type: 'bandpass', f0: 1800, q: 2, dur: 0.025, gain: 0.2 });
};

/** Deaths: a wet splat plus a high pitched dying squeal. */
const DEATHS: Synth[] = [
  (c, d, t) => {
    splat(c, d, t, 1400, 200, 0.2, 150);
    tone(c, d, t + 0.02, { type: 'sawtooth', f0: 2300 * jit(), f1: 600, dur: 0.38, gain: 0.16, vibRate: 16, vibDepth: 120, lowpass: 3500 });
  },
  (c, d, t) => {
    splat(c, d, t, 1100, 160, 0.24, 130);
    tone(c, d, t + 0.02, { f0: 2800 * jit(), f1: 900, dur: 0.3, gain: 0.22, vibRate: 22, vibDepth: 150 });
  },
  (c, d, t) => {
    splat(c, d, t, 1800, 260, 0.17, 170);
    tone(c, d, t + 0.02, { type: 'triangle', f0: 1700 * jit(), f1: 400, dur: 0.45, gain: 0.22, vibRate: 12, vibDepth: 80 });
  },
  (c, d, t) => {
    splat(c, d, t, 1200, 180, 0.22, 140);
    tone(c, d, t + 0.02, { f0: 1500 * jit(), f1: 2600, dur: 0.1, gain: 0.2 }); // "eeee-
    tone(c, d, t + 0.12, { f0: 2600, f1: 500, dur: 0.3, gain: 0.2, vibRate: 18, vibDepth: 100 }); //      -ow"
  },
  (c, d, t) => {
    splat(c, d, t, 1600, 220, 0.19, 160);
    tone(c, d, t + 0.02, { type: 'square', f0: 2000 * jit(), f1: 700, dur: 0.3, gain: 0.09, vibRate: 20, vibDepth: 100, lowpass: 3000 });
  },
];

/** Respawn / appearing: "woop", "pop", "bloop", a little twinkle. */
const SPAWNS: Synth[] = [
  (c, d, t) => {
    tone(c, d, t, { f0: 180 * jit(), f1: 900, dur: 0.13, gain: 0.35 });
    tone(c, d, t + 0.13, { f0: 900, f1: 650, dur: 0.07, gain: 0.28 });
  },
  (c, d, t) => {
    tone(c, d, t, { f0: 900 * jit(), f1: 150, dur: 0.07, gain: 0.45 });
    noise(c, d, t, { type: 'highpass', f0: 3000, dur: 0.012, gain: 0.2 });
  },
  (c, d, t) => {
    tone(c, d, t, { f0: 350 * jit(), f1: 600, dur: 0.06, gain: 0.3 });
    tone(c, d, t + 0.06, { f0: 600, f1: 1000, dur: 0.08, gain: 0.3 });
  },
  (c, d, t) => {
    [700, 990, 1400].forEach((f, i) => tone(c, d, t + i * 0.04, { type: 'triangle', f0: f * jit(), f1: f, dur: 0.05, gain: 0.22 }));
  },
];

const BANK: Record<SoundKind, Synth[]> = { shot: SHOTS, teleport: TELEPORTS, death: DEATHS, spawn: SPAWNS };
/** Approximate length in ms (to count active voices). */
const LENGTH_MS: Record<SoundKind, number> = { shot: 220, teleport: 400, death: 600, spawn: 250 };
const CATEGORY_GAIN: Record<SoundKind, number> = {
  shot: SOUND_VOLUME_SHOT,
  teleport: SOUND_VOLUME_TELEPORT,
  death: SOUND_VOLUME_DEATH,
  spawn: SOUND_VOLUME_SPAWN,
};
/** Minimum gap between two voices of a kind (ms), and the cap of simultaneous voices. */
const MIN_GAP_MS = 25;
const MAX_VOICES = 24;
const STORAGE_KEY = 'pifpaws.sound';

export interface PlayOpts {
  /** arena x of the sound, for stereo panning */
  x: number;
  /** x it ends at (teleports glide from `x` to `toX`) */
  toX?: number;
  /** it is the player's own animal (louder than the others) */
  own?: boolean;
}

const panOf = (x: number) => Math.max(-1, Math.min(1, (x - ARENA_W / 2) / (ARENA_W / 2))) * 0.7;

export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private idx: Record<SoundKind, number> = { shot: 0, teleport: 0, death: 0, spawn: 0 };
  private lastAt: Record<SoundKind, number> = { shot: 0, teleport: 0, death: 0, spawn: 0 };
  private active = 0;
  private listeners = new Set<() => void>();
  volume = SOUND_DEFAULT_VOLUME;
  muted = SOUND_DEFAULT_MUTED;

  constructor() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as { volume?: number; muted?: boolean } | null;
      if (saved) {
        if (typeof saved.volume === 'number') this.volume = Math.max(0, Math.min(1, saved.volume));
        if (typeof saved.muted === 'boolean') this.muted = saved.muted;
      }
    } catch {
      /* no storage: keep the defaults */
    }
  }

  /** Browsers only allow audio after a user gesture: call this from the first click/key press. */
  unlock(): void {
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      const comp = this.ctx.createDynamicsCompressor(); // keeps a busy fight from clipping
      this.master = this.ctx.createGain();
      this.master.connect(comp);
      comp.connect(this.ctx.destination);
      this.applyVolume();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    this.changed();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    this.changed();
  }

  private changed(): void {
    this.applyVolume();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ volume: this.volume, muted: this.muted }));
    } catch {
      /* ignore */
    }
    this.listeners.forEach((fn) => fn());
  }

  private applyVolume(): void {
    if (this.master) this.master.gain.value = this.muted ? 0 : this.volume * this.volume; // squared: closer to perceived loudness
  }

  play(kind: SoundKind, o: PlayOpts): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || this.muted || this.volume === 0 || ctx.state !== 'running') return;
    const now = performance.now();
    if (now - this.lastAt[kind] < MIN_GAP_MS || this.active >= MAX_VOICES) return;
    this.lastAt[kind] = now;
    const variants = BANK[kind];
    const synth = variants[this.idx[kind] % variants.length]!;
    this.idx[kind]++; // rotate through the variations
    const t = ctx.currentTime + 0.005;
    const voice = ctx.createGain();
    voice.gain.value = CATEGORY_GAIN[kind] * (o.own ? 1 : SOUND_OTHERS_GAIN);
    const pan = ctx.createStereoPanner();
    pan.pan.setValueAtTime(panOf(o.x), t);
    if (o.toX !== undefined) pan.pan.linearRampToValueAtTime(panOf(o.toX), t + 0.2);
    voice.connect(pan);
    pan.connect(this.master);
    synth(ctx, voice, t);
    this.active++;
    setTimeout(() => this.active--, LENGTH_MS[kind]);
  }

  /**
   * Render one variation into a buffer without playing it (for tests and for a sound preview).
   * Returns the mono samples at 44.1 kHz.
   */
  static async render(kind: SoundKind, variant: number, seconds = 1): Promise<Float32Array> {
    const ctx = new OfflineAudioContext(1, Math.ceil(44100 * seconds), 44100);
    const variants = BANK[kind];
    variants[variant % variants.length]!(ctx, ctx.destination, 0);
    return (await ctx.startRendering()).getChannelData(0);
  }

  static variantCount(kind: SoundKind): number {
    return BANK[kind].length;
  }
}

export const sfx = new Sfx();
