/**
 * Sound effects. Recorded/generated files in `client/public/sounds/` (listed in its `manifest.json`) are used
 * when present. Every kind without files falls back to a sound synthesised with the Web Audio API
 * (oscillators and filtered noise), so the game always has sound and nothing is needed to run it.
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
  SOUND_VOLUME_EMPTY,
  SOUND_VOLUME_RELOAD,
  SOUND_VOLUME_SHOT,
  SOUND_VOLUME_SPAWN,
  SOUND_VOLUME_TELEPORT,
} from './constants';

export type SoundKind = 'shot' | 'teleport' | 'death' | 'spawn' | 'empty' | 'reload';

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

/** Silenced-gun shots: the classic video-game "pew" (a fast falling sweep) wrapped in a soft airy "pfft". */
const pew = (c: BaseAudioContext, d: AudioNode, t: number, f0: number, f1: number, dur: number, type: OscillatorType, lp: number) => {
  tone(c, d, t, { type, f0: f0 * jit(), f1, dur, gain: 0.32, lowpass: lp, attack: 0.002 });
  tone(c, d, t, { f0: 150 * jit(), f1: 60, dur: 0.06, gain: 0.3 }); // soft thump of the muffled shot
};
const SHOTS: Synth[] = [
  (c, d, t) => {
    pew(c, d, t, 2100, 380, 0.13, 'square', 3200);
    noise(c, d, t, { type: 'bandpass', f0: 2600, f1: 1000, q: 0.9, dur: 0.07, gain: 0.22 });
  },
  (c, d, t) => {
    pew(c, d, t, 1700, 300, 0.16, 'sawtooth', 2600);
    noise(c, d, t, { type: 'lowpass', f0: 1800, f1: 500, dur: 0.08, gain: 0.25 });
  },
  (c, d, t) => {
    pew(c, d, t, 2500, 520, 0.1, 'triangle', 4000);
    noise(c, d, t, { type: 'bandpass', f0: 3200, f1: 1600, q: 1.1, dur: 0.05, gain: 0.22 });
  },
  (c, d, t) => {
    pew(c, d, t, 1500, 260, 0.18, 'square', 2200);
    noise(c, d, t, { type: 'bandpass', f0: 1500, f1: 600, q: 0.7, dur: 0.1, gain: 0.22 });
    noise(c, d, t + 0.03, { type: 'lowpass', f0: 600, dur: 0.12, gain: 0.07 }); // the silencer's tail
  },
  (c, d, t) => {
    pew(c, d, t, 2300, 450, 0.12, 'sawtooth', 3000);
    tone(c, d, t + 0.015, { f0: 3400 * jit(), f1: 1400, dur: 0.05, gain: 0.07 }); // a little sparkle
    noise(c, d, t, { type: 'bandpass', f0: 2300, f1: 900, q: 1, dur: 0.07, gain: 0.2 });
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

/** A wet splat: squelchy filtered noise bursts plus rising bubbles and a soft low "blub", not a drum. */
const splat = (c: BaseAudioContext, d: AudioNode, t: number, size: number) => {
  noise(c, d, t, { type: 'bandpass', f0: 700 * size, f1: 250, q: 1.6, dur: 0.22, gain: 0.7, attack: 0.004 });
  noise(c, d, t, { type: 'lowpass', f0: 900, f1: 180, dur: 0.16, gain: 0.35 });
  for (let i = 0; i < 5; i++) {
    const at = t + 0.02 + i * 0.035 + Math.random() * 0.02;
    noise(c, d, at, { type: 'bandpass', f0: (500 + Math.random() * 1500) * size, q: 5, dur: 0.045, gain: 0.35 }); // squelch
    tone(c, d, at, { f0: (220 + Math.random() * 200) * size, f1: (500 + Math.random() * 400) * size, dur: 0.04, gain: 0.16 }); // bubble
  }
  tone(c, d, t, { type: 'triangle', f0: 180 * size, f1: 70, dur: 0.12, gain: 0.25 }); // soft low squish
};

/** A pained groan: a buzzy voice-like tone with formant filtering, wobbling and sagging in pitch. */
const groan = (c: BaseAudioContext, d: AudioNode, t: number, f0: number, peak: number, f1: number, dur: number, formant: number) => {
  tone(c, d, t, { type: 'sawtooth', f0, f1: peak, dur: dur * 0.3, gain: 0.2, vibRate: 7, vibDepth: 25, lowpass: formant });
  tone(c, d, t + dur * 0.3, { type: 'sawtooth', f0: peak, f1, dur: dur * 0.7, gain: 0.2, vibRate: 9, vibDepth: 40, lowpass: formant * 0.8 });
  noise(c, d, t, { type: 'bandpass', f0: formant * 0.7, q: 2, dur: dur * 0.8, gain: 0.05 }); // breathy rasp
};

/** Deaths: a wet splat plus a painful, medium-high groan. */
const DEATHS: Synth[] = [
  (c, d, t) => {
    splat(c, d, t, 1);
    groan(c, d, t + 0.04, 420 * jit(), 700, 300, 0.5, 1400);
  },
  (c, d, t) => {
    splat(c, d, t, 1.2);
    groan(c, d, t + 0.05, 500 * jit(), 880, 380, 0.42, 1700);
  },
  (c, d, t) => {
    splat(c, d, t, 0.85);
    groan(c, d, t + 0.04, 380 * jit(), 620, 240, 0.6, 1200);
  },
  (c, d, t) => {
    splat(c, d, t, 1.1);
    groan(c, d, t + 0.03, 560 * jit(), 950, 420, 0.38, 1900);
    groan(c, d, t + 0.34, 450, 560, 260, 0.3, 1300); // a second weaker moan
  },
  (c, d, t) => {
    splat(c, d, t, 0.95);
    groan(c, d, t + 0.05, 460 * jit(), 780, 330, 0.55, 1500);
  },
];

/** Dry click of a trigger pulled on an empty clip. */
const EMPTY: Synth[] = [
  (c, d, t) => {
    noise(c, d, t, { type: 'highpass', f0: 3500, dur: 0.012, gain: 0.45, attack: 0.001 });
    tone(c, d, t, { type: 'square', f0: 1700, f1: 900, dur: 0.02, gain: 0.12, lowpass: 3000 });
    tone(c, d, t, { f0: 260, f1: 120, dur: 0.03, gain: 0.2 });
  },
];

/** A magazine slapped into the gun: dull "clack" and then a metallic "click" of the latch. */
const RELOADS: Synth[] = [
  (c, d, t) => {
    tone(c, d, t, { f0: 300, f1: 110, dur: 0.06, gain: 0.5 });
    noise(c, d, t, { type: 'bandpass', f0: 1800, q: 1, dur: 0.03, gain: 0.35 });
    noise(c, d, t + 0.09, { type: 'highpass', f0: 4000, dur: 0.012, gain: 0.4, attack: 0.001 });
    tone(c, d, t + 0.09, { type: 'square', f0: 2600, f1: 1800, dur: 0.02, gain: 0.1, lowpass: 4000 });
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

const BANK: Record<SoundKind, Synth[]> = { shot: SHOTS, teleport: TELEPORTS, death: DEATHS, spawn: SPAWNS, empty: EMPTY, reload: RELOADS };
/** Approximate length in ms (to count active voices). */
const LENGTH_MS: Record<SoundKind, number> = { shot: 220, teleport: 400, death: 800, spawn: 250, empty: 80, reload: 200 };
const CATEGORY_GAIN: Record<SoundKind, number> = {
  shot: SOUND_VOLUME_SHOT,
  teleport: SOUND_VOLUME_TELEPORT,
  death: SOUND_VOLUME_DEATH,
  spawn: SOUND_VOLUME_SPAWN,
  empty: SOUND_VOLUME_EMPTY,
  reload: SOUND_VOLUME_RELOAD,
};
/** Minimum gap between two voices of a kind (ms), and the cap of simultaneous voices. */
const MIN_GAP_MS = 25;
const MAX_VOICES = 24;
const STORAGE_KEY = 'pifpaws.sound';
const SOUND_DIR = `${import.meta.env.BASE_URL}sounds/`;
const KINDS: SoundKind[] = ['shot', 'teleport', 'death', 'spawn', 'empty', 'reload'];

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
  private idx: Record<SoundKind, number> = { shot: 0, teleport: 0, death: 0, spawn: 0, empty: 0, reload: 0 };
  private lastAt: Record<SoundKind, number> = { shot: 0, teleport: 0, death: 0, spawn: 0, empty: 0, reload: 0 };
  private active = 0;
  /** decoded files per kind (empty: use the synthesised sounds) */
  private files: Record<SoundKind, AudioBuffer[]> = { shot: [], teleport: [], death: [], spawn: [], empty: [], reload: [] };
  private loading = false;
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
      void this.loadFiles();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  /** Fetch `sounds/manifest.json` ({ "shot": ["shot-1.ogg", ...], ... }) and decode the files. Anything missing keeps the synth. */
  private async loadFiles(): Promise<void> {
    const ctx = this.ctx;
    if (!ctx || this.loading) return;
    this.loading = true;
    try {
      const res = await fetch(`${SOUND_DIR}manifest.json`);
      if (!res.ok) return;
      const manifest = (await res.json()) as Partial<Record<SoundKind, unknown>>;
      await Promise.all(
        KINDS.map(async (kind) => {
          const names = manifest[kind];
          if (!Array.isArray(names)) return;
          const decoded = await Promise.all(
            names.filter((n): n is string => typeof n === 'string' && !n.includes('..')).map(async (n) => {
              try {
                const r = await fetch(SOUND_DIR + n);
                if (!r.ok) return null;
                return await ctx.decodeAudioData(await r.arrayBuffer());
              } catch {
                return null; // not an audio file / unsupported: skip it
              }
            }),
          );
          this.files[kind] = decoded.filter((b): b is AudioBuffer => b !== null);
        }),
      );
    } catch {
      /* no manifest: synthesised sounds only */
    }
  }

  /** How many recorded files are loaded for a kind (0: the synthesised sounds are used). */
  fileCount(kind: SoundKind): number {
    return this.files[kind].length;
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
    const recorded = this.files[kind];
    const variants = BANK[kind];
    const n = recorded.length || variants.length;
    const pick = this.idx[kind] % n;
    this.idx[kind]++; // rotate through the variations
    const t = ctx.currentTime + 0.005;
    const voice = ctx.createGain();
    voice.gain.value = CATEGORY_GAIN[kind] * (o.own ? 1 : SOUND_OTHERS_GAIN);
    const pan = ctx.createStereoPanner();
    pan.pan.setValueAtTime(panOf(o.x), t);
    if (o.toX !== undefined) pan.pan.linearRampToValueAtTime(panOf(o.toX), t + 0.2);
    voice.connect(pan);
    pan.connect(this.master);
    let ms = LENGTH_MS[kind];
    if (recorded.length) {
      const buf = recorded[pick]!;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = jit(); // slight pitch variation, like the synthesised ones
      src.connect(voice);
      src.start(t);
      ms = buf.duration * 1000 + 50;
    } else {
      variants[pick]!(ctx, voice, t);
    }
    this.active++;
    setTimeout(() => this.active--, ms);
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
