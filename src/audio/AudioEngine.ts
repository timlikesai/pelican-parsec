/**
 * Pelican Parsec — procedural audio engine.
 *
 * A fully synthesized dreamy synthwave / cosmic soundtrack plus a full SFX
 * suite, built exclusively on the browser Web Audio API. No assets, no
 * network, no dependencies.
 *
 * Music architecture:
 *   layers (pad / arp / bass / drums / shimmer) -> duck -> musicOut
 *     -> master -> gentle compressor -> destination
 *   A lookahead scheduler (25 ms interval, ~120 ms ahead of ctx.currentTime)
 *   drives a 16th-note grid at 100 BPM. Six sector flavours swap chord
 *   progressions and timbres; `setIntensity` cross-fades the layers so 0 is
 *   title-screen ambience and 1 is full gameplay energy.
 *
 * The module is node-safe: nothing touches `window` at import time.
 */

export type SfxName =
  | 'jump'
  | 'flap'
  | 'land'
  | 'fire'
  | 'pickup'
  | 'stardust'
  | 'shield'
  | 'hit'
  | 'destroy'
  | 'sector'
  | 'gameover'
  | 'ui'
  | 'start'
  | 'boost'
  | 'overshield';

export interface AudioEngineOptions {
  /** 0..1-ish linear scale for the music bus (default 0.7). */
  musicVolume?: number;
  /** 0..1-ish linear scale for the SFX bus (default 0.9). */
  sfxVolume?: number;
  /** Start silenced (default false). */
  muted?: boolean;
}

/** Per-play tweaks for a one-shot sound effect. */
export interface SfxPlayOptions {
  /** Semitone offset applied to every pitched component (e.g. +2 = up a whole tone). */
  pitch?: number;
  /** Linear volume multiplier (default 1). Clamped to 0..4. */
  volume?: number;
}

// ---------------------------------------------------------------------------
// Music theory data
// ---------------------------------------------------------------------------

const BPM = 100;
const BEAT = 60 / BPM; // 0.6 s
const STEP = BEAT / 4; // 16th note = 0.15 s
const BAR_STEPS = 16;

interface SectorMusic {
  /** Root note of the pad voicing (MIDI). */
  root: number;
  /** One chord per bar; intervals are semitones above `root`. */
  prog: number[][];
  padWave: OscillatorType;
  /** Base cutoff (Hz) for the pad lowpass; an LFO breathes around it. */
  padCutoff: number;
  arpWave: OscillatorType;
  /** Extra octaves added on top of the chord for the arpeggio. */
  arpOct: number;
  /** Sub-bass MIDI offset below the pad root (usually -24). */
  subOct: number;
}

/** midi -> Hz */
function mtof(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12);
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Smooth 0..1 ramp of x between edges e0..e1. */
function smooth(x: number, e0: number, e1: number): number {
  const t = clamp((x - e0) / (e1 - e0 || 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
}

const SECTOR_MUSIC: readonly SectorMusic[] = [
  {
    // Nebula Gardens — dreamy A-minor, soft saws, sparkling triangles.
    root: 57,
    prog: [
      [0, 3, 7, 10, 14], // Am9
      [8, 12, 15, 19, 22], // Fmaj9
      [3, 7, 10, 14], // Cmaj7
      [10, 14, 17, 19], // G6
      [0, 3, 7, 10, 14],
      [7, 10, 14, 17], // Em7
      [8, 12, 15, 19, 22],
      [10, 14, 17, 19],
    ],
    padWave: 'sawtooth',
    padCutoff: 850,
    arpWave: 'triangle',
    arpOct: 12,
    subOct: -24,
  },
  {
    // Crystal Reach — bright C major / lydian shimmer.
    root: 60,
    prog: [
      [0, 4, 7, 11, 14], // Cmaj9
      [9, 12, 16, 19], // Am7
      [5, 9, 12, 16, 19], // Fmaj9
      [7, 11, 14, 16], // G6
      [0, 4, 7, 11, 14],
      [2, 5, 9, 12], // Em7? -> E G B D from C: E=4... kept as voiced Em7 below
      [5, 9, 12, 16, 19],
      [7, 11, 14, 19], // Gmaj
    ],
    padWave: 'triangle',
    padCutoff: 1200,
    arpWave: 'sine',
    arpOct: 12,
    subOct: -24,
  },
  {
    // Solar Forge — warm F-major with a gospel-tinged loop.
    root: 53,
    prog: [
      [0, 4, 7, 11, 14], // Fmaj9
      [2, 5, 9, 12, 16], // Gm9
      [4, 7, 11, 14], // Am7
      [7, 11, 14, 18], // Cmaj7
      [0, 4, 7, 11, 14],
      [2, 5, 9, 12, 16],
      [4, 7, 11, 14],
      [7, 11, 14, 18],
    ],
    padWave: 'sawtooth',
    padCutoff: 1000,
    arpWave: 'square',
    arpOct: 12,
    subOct: -24,
  },
  {
    // Aurora Veil — airy D-dorian, floating maj7 colour.
    root: 50,
    prog: [
      [0, 3, 7, 10, 14], // Dm9
      [7, 11, 14, 16], // Gmaj7
      [2, 5, 9, 12], // Em7
      [10, 14, 16, 21], // Cmaj7
      [0, 3, 7, 10, 14],
      [7, 11, 14, 16],
      [2, 5, 9, 12],
      [9, 13, 16, 19], // A7-ish (A C# E G)
    ],
    padWave: 'triangle',
    padCutoff: 950,
    arpWave: 'triangle',
    arpOct: 12,
    subOct: -24,
  },
  {
    // Violet Tides — lush E-minor maj7 waves.
    root: 52,
    prog: [
      [0, 3, 7, 10, 14], // Em9
      [8, 12, 15, 19], // Cmaj7
      [3, 7, 10, 14], // Gmaj7
      [10, 14, 17, 19], // D6
      [0, 3, 7, 10, 14],
      [8, 12, 15, 19],
      [5, 8, 12, 15], // Am7
      [10, 14, 17, 19],
    ],
    padWave: 'sawtooth',
    padCutoff: 780,
    arpWave: 'sine',
    arpOct: 12,
    subOct: -24,
  },
  {
    // Event Horizon — dark D-phrygian, sparse and ominous.
    root: 50,
    prog: [
      [0, 3, 7, 10, 14], // Dm9
      [1, 5, 8, 12], // Ebmaj7
      [0, 3, 7, 10, 14],
      [8, 12, 15, 19], // Bbmaj7
      [0, 3, 7, 10, 14],
      [1, 5, 8, 12],
      [6, 10, 13, 17], // Abmaj7
      [8, 12, 15, 19],
    ],
    padWave: 'sawtooth',
    padCutoff: 620,
    arpWave: 'square',
    arpOct: 12,
    subOct: -24,
  },
];

// ---------------------------------------------------------------------------
// Engine
// ---------------------------------------------------------------------------

type AudioContextCtor = new () => AudioContext;

interface VoiceRef {
  /** ctx time when the voice is guaranteed finished (for the safety cap). */
  endsAt: number;
}

const MAX_MUSIC_VOICES = 96;
const SCHEDULE_AHEAD = 0.12; // seconds scheduled in advance
const TIMER_MS = 25; // scheduler wake-up interval

export class AudioEngine {
  /** False when the Web Audio API is unavailable (e.g. old or headless envs). */
  readonly supported: boolean;

  private opts: AudioEngineOptions;
  private ctx: AudioContext | null = null;
  private disposed = false;

  // Master chain
  private master: GainNode | null = null;
  private comp: DynamicsCompressorNode | null = null;
  private musicOut: GainNode | null = null; // musicVolume scale
  private duck: GainNode | null = null; // pause ducking
  private sfxBus: GainNode | null = null; // sfxVolume scale
  private noiseBuf: AudioBuffer | null = null;

  // Persistent music layer buses
  private padBus: GainNode | null = null;
  private padFilter: BiquadFilterNode | null = null;
  private arpBus: GainNode | null = null;
  private arpDelay: DelayNode | null = null;
  private bassBus: GainNode | null = null;
  private drumBus: GainNode | null = null;
  private shimmerBus: GainNode | null = null;

  // Scheduler state
  private timer: ReturnType<typeof setInterval> | null = null;
  private musicWanted = false;
  private musicPlaying = false;
  private paused = false;
  private mutedFlag = false;
  private step = 0;
  private nextStepTime = 0;
  private intensity = 0.5;
  private sectorIdx = 0;
  private pendingSector = -1;
  private sector: SectorMusic = SECTOR_MUSIC[0];
  private arpCounter = 0;
  private voices: VoiceRef[] = [];

  constructor(options: AudioEngineOptions = {}) {
    this.opts = options;
    this.mutedFlag = options.muted === true;
    this.supported = AudioEngine.detectSupported();
  }

  private static detectSupported(): boolean {
    if (typeof window === 'undefined') return false;
    const w = window as unknown as {
      AudioContext?: AudioContextCtor;
      webkitAudioContext?: AudioContextCtor;
    };
    return typeof w.AudioContext === 'function' || typeof w.webkitAudioContext === 'function';
  }

  private static getCtor(): AudioContextCtor | null {
    if (typeof window === 'undefined') return null;
    const w = window as unknown as {
      AudioContext?: AudioContextCtor;
      webkitAudioContext?: AudioContextCtor;
    };
    if (typeof w.AudioContext === 'function') return w.AudioContext;
    if (typeof w.webkitAudioContext === 'function') return w.webkitAudioContext;
    return null;
  }

  // -- lifecycle -------------------------------------------------------------

  /**
   * Lazily create + resume the AudioContext. Safe to call repeatedly, before
   * any user gesture, after dispose, or in unsupported environments.
   * Resolves true when the context is actually running.
   */
  async unlock(): Promise<boolean> {
    if (this.disposed || !this.supported) return false;
    try {
      if (!this.ctx) {
        const Ctor = AudioEngine.getCtor();
        if (!Ctor) return false;
        this.ctx = new Ctor();
        this.buildGraph();
      }
      if (this.ctx.state !== 'running') {
        await this.ctx.resume();
      }
    } catch {
      return false;
    }
    if (this.disposed || !this.ctx) return false;
    if (this.ctx.state === 'running' && this.musicWanted && !this.musicPlaying) {
      this.beginMusic();
    }
    return this.ctx.state === 'running';
  }

  /** Tear everything down. Idempotent; every method is a no-op afterwards. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.musicWanted = false;
    this.stopTimer();
    const ctx = this.ctx;
    this.ctx = null;
    this.master = this.comp = null;
    this.musicOut = this.duck = this.sfxBus = null;
    this.padBus = this.padFilter = null;
    this.arpBus = this.arpDelay = null;
    this.bassBus = this.drumBus = this.shimmerBus = null;
    this.noiseBuf = null;
    this.voices = [];
    if (ctx && ctx.state !== 'closed') {
      try {
        void ctx.close();
      } catch {
        /* already closing */
      }
    }
  }

  setMuted(muted: boolean): void {
    if (this.disposed) return;
    this.mutedFlag = muted;
    if (this.master && this.ctx) {
      const t = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(t);
      this.master.gain.setTargetAtTime(muted ? 0 : 1, t, 0.03);
    }
  }

  isMuted(): boolean {
    return this.mutedFlag;
  }

  private applyVolumes(): void {
    if (!this.ctx) return;
    const mv = clamp(this.opts.musicVolume ?? 0.7, 0, 2);
    const sv = clamp(this.opts.sfxVolume ?? 0.9, 0, 2);
    if (this.musicOut) this.musicOut.gain.value = mv;
    if (this.sfxBus) this.sfxBus.gain.value = sv;
  }

  // -- graph -----------------------------------------------------------------

  private buildGraph(): void {
    const ctx = this.ctx;
    if (!ctx) return;

    this.master = ctx.createGain();
    this.master.gain.value = this.mutedFlag ? 0 : 1;

    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -18;
    this.comp.knee.value = 24;
    this.comp.ratio.value = 3;
    this.comp.attack.value = 0.004;
    this.comp.release.value = 0.25;

    this.master.connect(this.comp);
    this.comp.connect(ctx.destination);

    this.musicOut = ctx.createGain();
    this.musicOut.gain.value = clamp(this.opts.musicVolume ?? 0.7, 0, 2);
    this.duck = ctx.createGain();
    this.duck.gain.value = 1;
    // Layers and the shared delay feed `duck`; duck feeds the music-volume
    // stage, which finally joins the master bus. (SFX bypass musicOut.)
    this.duck.connect(this.musicOut);
    this.musicOut.connect(this.master);

    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = clamp(this.opts.sfxVolume ?? 0.9, 0, 2);
    this.sfxBus.connect(this.master);

    // Shared white-noise buffer (2 s) reused by every noise-based voice.
    const len = Math.floor(ctx.sampleRate * 2);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;

    // --- music layers ---
    this.padFilter = ctx.createBiquadFilter();
    this.padFilter.type = 'lowpass';
    this.padFilter.frequency.value = this.sector.padCutoff;
    this.padFilter.Q.value = 0.7;
    this.padFilter.connect(this.duck);

    this.padBus = ctx.createGain();
    this.padBus.gain.value = 0.9;
    this.padBus.connect(this.padFilter);

    this.arpBus = ctx.createGain();
    this.arpBus.gain.value = 0;
    this.arpBus.connect(this.duck);

    // Tempo-synced dotted-8th ping delay for the arpeggio (and a few SFX).
    this.arpDelay = ctx.createDelay(2);
    this.arpDelay.delayTime.value = STEP * 3;
    const fb = ctx.createGain();
    fb.gain.value = 0.32;
    const damp = ctx.createBiquadFilter();
    damp.type = 'lowpass';
    damp.frequency.value = 3600;
    this.arpDelay.connect(damp);
    damp.connect(fb);
    fb.connect(this.arpDelay);
    const wet = ctx.createGain();
    wet.gain.value = 0.35;
    damp.connect(wet);
    wet.connect(this.duck);
    this.arpDelaySend = ctx.createGain();
    this.arpDelaySend.gain.value = 1;
    this.arpDelaySend.connect(this.arpDelay);

    this.bassBus = ctx.createGain();
    this.bassBus.gain.value = 0;
    this.bassBus.connect(this.duck);

    this.drumBus = ctx.createGain();
    this.drumBus.gain.value = 0;
    this.drumBus.connect(this.duck);

    this.shimmerBus = ctx.createGain();
    this.shimmerBus.gain.value = 0;
    this.shimmerBus.connect(this.duck);

    // Slow breathing LFO on the pad filter.
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.06;
    const lfoAmt = ctx.createGain();
    lfoAmt.gain.value = 260;
    lfo.connect(lfoAmt);
    lfoAmt.connect(this.padFilter.frequency);
    lfo.start();
  }

  private arpDelaySend: GainNode | null = null;

  /** True when it is safe (and audible) to schedule sound. */
  private live(): boolean {
    return !this.disposed && this.ctx !== null && this.ctx.state !== 'closed';
  }

  /** Track a music voice so the polyphony cap can be respected. */
  private trackVoice(node: AudioScheduledSourceNode, endsAt: number): void {
    this.voices.push({ endsAt });
    node.onended = () => {
      // Nothing to clean: `voices` is pruned by time in the scheduler.
    };
  }

  private pruneVoices(now: number): void {
    if (this.voices.length === 0) return;
    this.voices = this.voices.filter((v) => v.endsAt > now);
  }

  // -- music control ---------------------------------------------------------

  /** Begin (or request) the soundtrack. Safe before unlock(): auto-starts later. */
  startMusic(): void {
    if (this.disposed) return;
    this.musicWanted = true;
    if (!this.live() || !this.ctx) return;
    if (this.ctx.state !== 'running') return; // unlock() will start it
    if (this.musicPlaying && this.timer !== null) return;
    this.beginMusic();
  }

  private beginMusic(): void {
    const ctx = this.ctx;
    if (!ctx || this.disposed) return;
    this.musicPlaying = true;
    this.paused = false;
    this.step = 0;
    this.arpCounter = 0;
    this.nextStepTime = ctx.currentTime + 0.08;
    if (this.duck) {
      this.duck.gain.cancelScheduledValues(ctx.currentTime);
      this.duck.gain.setTargetAtTime(1, ctx.currentTime, 0.15);
    }
    this.applyIntensity();
    this.stopTimer();
    this.timer = setInterval(this.tick, TIMER_MS);
    this.tick();
  }

  /** Stop the scheduler and fade the music out. startMusic() works afterwards. */
  stopMusic(): void {
    if (this.disposed) return;
    this.musicWanted = false;
    this.musicPlaying = false;
    this.paused = false;
    this.stopTimer();
    const ctx = this.ctx;
    if (ctx && this.duck) {
      const t = ctx.currentTime;
      this.duck.gain.cancelScheduledValues(t);
      this.duck.gain.setTargetAtTime(0, t, 0.18);
    }
  }

  private stopTimer(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /** 0 = dreamy title ambience, 1 = full gameplay energy. */
  setIntensity(value: number): void {
    if (this.disposed) return;
    this.intensity = clamp(Number.isFinite(value) ? value : 0, 0, 1);
    this.applyIntensity();
  }

  private applyIntensity(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const i = this.intensity;
    const set = (g: GainNode | null, target: number): void => {
      if (!g) return;
      g.gain.cancelScheduledValues(ctx.currentTime);
      g.gain.setTargetAtTime(target, ctx.currentTime, 0.25);
    };
    set(this.padBus, lerp(0.75, 1.0, i));
    // Floor keeps a sparse arpeggio audible at intensity 0 (title ambience).
    set(this.arpBus, 0.1 + smooth(i, 0.05, 0.5) * 0.4);
    set(this.bassBus, smooth(i, 0.3, 0.7) * 0.85);
    set(this.drumBus, smooth(i, 0.55, 0.95) * 0.8);
    set(this.shimmerBus, smooth(i, 0.7, 1.0) * 0.5);
  }

  /** Change musical colour: swaps progression/timbre at the next bar line. */
  setSector(index: number): void {
    if (this.disposed) return;
    const safe = Number.isFinite(index) ? Math.max(0, Math.floor(index)) : 0;
    this.pendingSector = safe % SECTOR_MUSIC.length;
    if (!this.musicPlaying) {
      this.sectorIdx = this.pendingSector;
      this.sector = SECTOR_MUSIC[this.sectorIdx];
      this.applySectorTimbre();
    }
  }

  private applySectorTimbre(): void {
    const ctx = this.ctx;
    if (!ctx || !this.padFilter) return;
    this.padFilter.frequency.cancelScheduledValues(ctx.currentTime);
    this.padFilter.frequency.setTargetAtTime(this.sector.padCutoff, ctx.currentTime, 0.4);
  }

  /** Duck + pause the scheduler (menu overlay). Position is preserved. */
  setPaused(paused: boolean): void {
    if (this.disposed) return;
    if (paused === this.paused) return;
    this.paused = paused;
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    if (this.duck) {
      this.duck.gain.cancelScheduledValues(t);
      this.duck.gain.setTargetAtTime(paused ? 0.12 : 1, t, 0.12);
    }
    if (paused) {
      this.stopTimer();
    } else if (this.musicPlaying && this.musicWanted) {
      // Resume: fast-forward past the silent gap without scheduling notes.
      this.nextStepTime = t + 0.08;
      this.stopTimer();
      this.timer = setInterval(this.tick, TIMER_MS);
      this.tick();
    }
  }

  // -- scheduler ---------------------------------------------------------------

  private tick = (): void => {
    const ctx = this.ctx;
    if (!ctx || this.disposed || ctx.state !== 'running') return;
    this.pruneVoices(ctx.currentTime);
    const horizon = ctx.currentTime + SCHEDULE_AHEAD;
    // If we fell behind (tab throttling), skip silently instead of dumping.
    if (this.nextStepTime < ctx.currentTime - 0.25) {
      const missed = Math.floor((ctx.currentTime - this.nextStepTime) / STEP);
      this.step += missed;
      this.nextStepTime += missed * STEP;
    }
    while (this.nextStepTime < horizon) {
      this.scheduleStep(this.step, this.nextStepTime);
      this.step++;
      this.nextStepTime += STEP;
    }
  };

  private scheduleStep(step: number, t: number): void {
    const s = this.sector;
    const inBar = step % BAR_STEPS;
    const bar = Math.floor(step / BAR_STEPS);

    // Apply a pending sector change on the bar line.
    if (inBar === 0 && this.pendingSector >= 0 && this.pendingSector !== this.sectorIdx) {
      this.sectorIdx = this.pendingSector;
      this.sector = SECTOR_MUSIC[this.sectorIdx];
      this.applySectorTimbre();
    }
    const chord = s.prog[bar % s.prog.length];
    const i = this.intensity;

    // Pad: new voicing at the top of each bar, long overlapping envelope.
    if (inBar === 0) this.schedulePad(chord, t, BEAT * 4 + STEP);

    // Bass: sub on beats 1 & 3, plucked octave on syncopated 16ths.
    if (i > 0.25 && this.bassBus && this.voices.length < MAX_MUSIC_VOICES) {
      if (inBar === 0 || inBar === 8) {
        this.scheduleSub(s.root + s.subOct, t, BEAT * 1.6);
      }
      if (inBar === 6 || inBar === 10 || inBar === 14) {
        this.schedulePluck(s.root, chord[(bar + inBar) % chord.length], t);
      }
    }

    // Sparse on the downbeats at low intensity; every 16th at full energy.
    const arpOn = inBar % 8 === 0 || (i >= 0.2 && inBar % 4 === 0) || i >= 0.45;
    if (arpOn && this.arpBus && this.voices.length < MAX_MUSIC_VOICES) {
      const tones = chord.map((iv) => s.root + iv + s.arpOct);
      const seq = [...tones, tones[0] + 12];
      const n = seq.length;
      const pp = this.arpCounter % (2 * n - 2); // ping-pong up then down
      const idx = pp < n ? pp : 2 * n - 2 - pp;
      this.scheduleArp(seq[idx], t);
      this.arpCounter++;
    }

    // Drums.
    if (i >= 0.5 && this.drumBus) {
      if (inBar === 0 || inBar === 8) this.scheduleKick(t);
      if (inBar === 4 || inBar === 12) this.scheduleSnare(t);
      const hatEvery = i >= 0.8 ? 1 : 2; // 16ths when hot, 8ths otherwise
      if (inBar % hatEvery === 0) this.scheduleHat(t, i >= 0.8 && inBar % 4 === 2);
    }

    // Shimmer ping every two bars at high intensity.
    if (i >= 0.7 && this.shimmerBus && inBar === 0 && bar % 2 === 0) {
      this.scheduleShimmer(s.root + 36 + chord[2 % chord.length], t);
    }
  }

  // -- low-level helpers ------------------------------------------------------

  private mkOsc(type: OscillatorType, freq: number, t: number, stopAt: number, detuneCents = 0): OscillatorNode {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    if (detuneCents !== 0) o.detune.value = detuneCents;
    o.start(t);
    o.stop(stopAt);
    return o;
  }

  private mkNoise(t: number, dur: number): AudioBufferSourceNode {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    const offset = Math.random() * 1.5;
    src.start(t, offset, dur + 0.05);
    src.stop(t + dur + 0.05);
    return src;
  }

  /** Click-free attack/decay envelope on a fresh gain node. */
  private mkEnv(t: number, peak: number, attack: number, decay: number): GainNode {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    const p = g.gain;
    p.setValueAtTime(0.0001, t);
    p.linearRampToValueAtTime(peak, t + attack);
    p.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    return g;
  }

  // -- music voices -----------------------------------------------------------

  private schedulePad(chord: number[], t: number, dur: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.padBus) return;
    const s = this.sector;
    const end = t + dur + 0.6;
    for (const iv of chord) {
      const f = mtof(s.root + iv);
      const g = this.mkEnv(t, 0.055, 0.5, dur); // slow swell, long release
      g.connect(this.padBus);
      const o1 = this.mkOsc(s.padWave, f, t, end, -7);
      const o2 = this.mkOsc(s.padWave, f, t, end, 7);
      o1.connect(g);
      o2.connect(g);
      this.trackVoice(o1, end);
      this.trackVoice(o2, end);
    }
  }

  private scheduleSub(midi: number, t: number, dur: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.bassBus) return;
    const f = mtof(midi);
    const g = this.mkEnv(t, 0.5, 0.02, dur);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 320;
    g.connect(lp);
    lp.connect(this.bassBus);
    const o = this.mkOsc('sine', f, t, t + dur + 0.2);
    o.connect(g);
    this.trackVoice(o, t + dur + 0.2);
  }

  private schedulePluck(rootMidi: number, iv: number, t: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.bassBus) return;
    const f = mtof(rootMidi + iv);
    const g = this.mkEnv(t, 0.16, 0.004, 0.16);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2400, t);
    lp.frequency.exponentialRampToValueAtTime(300, t + 0.18);
    g.connect(lp);
    lp.connect(this.bassBus);
    const o = this.mkOsc('square', f, t, t + 0.25);
    o.connect(g);
    this.trackVoice(o, t + 0.25);
  }

  private scheduleArp(midi: number, t: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.arpBus) return;
    const f = mtof(midi);
    const dur = 0.14;
    const g = this.mkEnv(t, 0.22, 0.003, dur);
    g.connect(this.arpBus);
    if (this.arpDelaySend) {
      const send = ctx.createGain();
      send.gain.value = 0.5;
      g.connect(send);
      send.connect(this.arpDelaySend);
    }
    const o = this.mkOsc(this.sector.arpWave, f, t, t + dur + 0.1);
    o.connect(g);
    this.trackVoice(o, t + dur + 0.1);
  }

  private scheduleKick(t: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.drumBus) return;
    const g = this.mkEnv(t, 0.85, 0.002, 0.22);
    g.connect(this.drumBus);
    const o = this.mkOsc('sine', 150, t, t + 0.3);
    o.frequency.exponentialRampToValueAtTime(44, t + 0.11);
    o.connect(g);
    this.trackVoice(o, t + 0.3);
  }

  private scheduleSnare(t: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.drumBus) return;
    const g = this.mkEnv(t, 0.32, 0.002, 0.16);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1900;
    bp.Q.value = 0.8;
    g.connect(bp);
    bp.connect(this.drumBus);
    const n = this.mkNoise(t, 0.18);
    n.connect(g);
    this.trackVoice(n, t + 0.2);
    const body = this.mkEnv(t, 0.18, 0.002, 0.09);
    body.connect(this.drumBus);
    const o = this.mkOsc('triangle', 240, t, t + 0.12);
    o.frequency.exponentialRampToValueAtTime(160, t + 0.08);
    o.connect(body);
    this.trackVoice(o, t + 0.12);
  }

  private scheduleHat(t: number, accent: boolean): void {
    const ctx = this.ctx;
    if (!ctx || !this.drumBus) return;
    const g = this.mkEnv(t, accent ? 0.16 : 0.1, 0.001, accent ? 0.06 : 0.035);
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 7500;
    g.connect(hp);
    hp.connect(this.drumBus);
    const n = this.mkNoise(t, 0.06);
    n.connect(g);
    this.trackVoice(n, t + 0.08);
  }

  private scheduleShimmer(midi: number, t: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.shimmerBus) return;
    const f = mtof(midi);
    const g = this.mkEnv(t, 0.12, 0.4, 2.2);
    g.connect(this.shimmerBus);
    const o = this.mkOsc('sine', f, t, t + 2.8);
    o.connect(g);
    const o2 = this.mkOsc('sine', f * 1.5, t, t + 2.8, 5);
    const g2 = this.mkEnv(t, 0.05, 0.5, 2.0);
    g2.connect(this.shimmerBus);
    o2.connect(g2);
    this.trackVoice(o, t + 2.8);
    this.trackVoice(o2, t + 2.8);
  }

  // -- SFX --------------------------------------------------------------------

  /**
   * Fire a one-shot sound effect. Never throws; a no-op before unlock,
   * while muted, after dispose, or when unsupported.
   */
  play(name: SfxName, opts?: SfxPlayOptions): void {
    if (this.disposed || this.mutedFlag || !this.live() || !this.sfxBus) return;
    try {
      const pitch = opts && Number.isFinite(opts.pitch ?? NaN) ? (opts as SfxPlayOptions).pitch as number : 0;
      const mul = Math.pow(2, clamp(pitch, -24, 24) / 12);
      const vol = clamp(opts?.volume ?? 1, 0, 4);
      const t = this.ctx!.currentTime + 0.005;
      switch (name) {
        case 'jump': this.sfxJump(t, mul, vol); break;
        case 'flap': this.sfxFlap(t, mul, vol); break;
        case 'land': this.sfxLand(t, mul, vol); break;
        case 'fire': this.sfxFire(t, mul, vol); break;
        case 'pickup': this.sfxPickup(t, mul, vol); break;
        case 'stardust': this.sfxStardust(t, mul, vol); break;
        case 'shield': this.sfxShield(t, mul, vol); break;
        case 'hit': this.sfxHit(t, mul, vol); break;
        case 'destroy': this.sfxDestroy(t, mul, vol); break;
        case 'sector': this.sfxSector(t, mul, vol); break;
        case 'gameover': this.sfxGameover(t, mul, vol); break;
        case 'ui': this.sfxUi(t, mul, vol); break;
        case 'start': this.sfxStart(t, mul, vol); break;
        case 'boost': this.sfxBoost(t, mul, vol); break;
        case 'overshield': this.sfxOvershield(t, mul, vol); break;
      }
    } catch {
      /* audio must never break the game */
    }
  }

  /** Route a voice (partially) into the cosmic delay for extra space. */
  private toSpace(node: GainNode, amount: number): void {
    if (!this.arpDelaySend) return;
    const ctx = this.ctx!;
    const send = ctx.createGain();
    send.gain.value = amount;
    node.connect(send);
    send.connect(this.arpDelaySend);
  }

  private sfxJump(t: number, mul: number, vol: number): void {
    const g = this.mkEnv(t, 0.4 * vol, 0.006, 0.18);
    g.connect(this.sfxBus!);
    const o = this.mkOsc('triangle', 320 * mul, t, t + 0.25);
    o.frequency.exponentialRampToValueAtTime(760 * mul, t + 0.14);
    o.connect(g);
    const sub = this.mkEnv(t, 0.2 * vol, 0.006, 0.14);
    sub.connect(this.sfxBus!);
    const o2 = this.mkOsc('sine', 160 * mul, t, t + 0.2);
    o2.frequency.exponentialRampToValueAtTime(380 * mul, t + 0.14);
    o2.connect(sub);
  }

  private sfxFlap(t: number, mul: number, vol: number): void {
    const g = this.mkEnv(t, 0.22 * vol, 0.05, 0.24);
    const bp = this.ctx!.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.1;
    bp.frequency.setValueAtTime(420 * mul, t);
    bp.frequency.exponentialRampToValueAtTime(1500 * mul, t + 0.12);
    bp.frequency.exponentialRampToValueAtTime(380 * mul, t + 0.28);
    g.connect(bp);
    bp.connect(this.sfxBus!);
    const n = this.mkNoise(t, 0.3);
    n.connect(g);
  }

  private sfxLand(t: number, mul: number, vol: number): void {
    const g = this.mkEnv(t, 0.55 * vol, 0.003, 0.16);
    g.connect(this.sfxBus!);
    const o = this.mkOsc('sine', 130 * mul, t, t + 0.22);
    o.frequency.exponentialRampToValueAtTime(46 * mul, t + 0.11);
    o.connect(g);
    const ng = this.mkEnv(t, 0.16 * vol, 0.002, 0.07);
    const lp = this.ctx!.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 340;
    ng.connect(lp);
    lp.connect(this.sfxBus!);
    const n = this.mkNoise(t, 0.09);
    n.connect(ng);
  }

  private sfxFire(t: number, mul: number, vol: number): void {
    // Laser-caw: fast falling chirp with a growly square layer.
    const g = this.mkEnv(t, 0.3 * vol, 0.003, 0.18);
    const bp = this.ctx!.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 2;
    bp.frequency.setValueAtTime(1800 * mul, t);
    bp.frequency.exponentialRampToValueAtTime(500 * mul, t + 0.18);
    g.connect(bp);
    bp.connect(this.sfxBus!);
    const o = this.mkOsc('sawtooth', 980 * mul, t, t + 0.24);
    o.frequency.exponentialRampToValueAtTime(240 * mul, t + 0.17);
    o.connect(g);
    const g2 = this.mkEnv(t, 0.12 * vol, 0.003, 0.12);
    g2.connect(this.sfxBus!);
    const o2 = this.mkOsc('square', 1400 * mul, t, t + 0.16);
    o2.frequency.exponentialRampToValueAtTime(420 * mul, t + 0.15);
    o2.connect(g2);
  }

  private sfxPickup(t: number, mul: number, vol: number): void {
    // Bright two-note sparkle; `pitch` shifts it with the combo.
    const note = (f: number, at: number, peak: number, dec: number): void => {
      const g = this.mkEnv(at, peak * vol, 0.004, dec);
      g.connect(this.sfxBus!);
      const o = this.mkOsc('triangle', f, at, at + dec + 0.08);
      o.connect(g);
      const shimmer = this.mkEnv(at, peak * 0.4 * vol, 0.004, dec * 1.6);
      shimmer.connect(this.sfxBus!);
      const o2 = this.mkOsc('sine', f * 2, at, at + dec * 1.6 + 0.08);
      o2.connect(shimmer);
    };
    note(880 * mul, t, 0.3, 0.11);
    note(1318.5 * mul, t + 0.07, 0.3, 0.14);
  }

  private sfxStardust(t: number, mul: number, vol: number): void {
    const g = this.mkEnv(t, 0.2 * vol, 0.003, 0.22);
    g.connect(this.sfxBus!);
    this.toSpace(g, 0.6);
    const o = this.mkOsc('sine', 1568 * mul, t, t + 0.3);
    o.connect(g);
    const g2 = this.mkEnv(t, 0.08 * vol, 0.003, 0.3);
    g2.connect(this.sfxBus!);
    const o2 = this.mkOsc('sine', 1568 * mul * 1.006, t, t + 0.36);
    o2.connect(g2);
  }

  private sfxShield(t: number, mul: number, vol: number): void {
    // Warm rising chord with an opening filter.
    const lp = this.ctx!.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.value = 1.4;
    lp.frequency.setValueAtTime(320, t);
    lp.frequency.exponentialRampToValueAtTime(2600, t + 0.55);
    lp.connect(this.sfxBus!);
    const g = this.mkEnv(t, 0.3 * vol, 0.12, 0.5);
    g.connect(lp);
    for (const iv of [0, 7, 12, 16]) {
      const f = 220 * mul * Math.pow(2, iv / 12);
      const o = this.mkOsc('triangle', f * 0.985, t, t + 0.8);
      o.frequency.exponentialRampToValueAtTime(f, t + 0.5);
      o.connect(g);
    }
  }

  private sfxHit(t: number, mul: number, vol: number): void {
    const ng = this.mkEnv(t, 0.45 * vol, 0.002, 0.14);
    const bp = this.ctx!.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 850;
    bp.Q.value = 0.7;
    ng.connect(bp);
    bp.connect(this.sfxBus!);
    const n = this.mkNoise(t, 0.16);
    n.connect(ng);
    const g = this.mkEnv(t, 0.35 * vol, 0.003, 0.24);
    g.connect(this.sfxBus!);
    const o = this.mkOsc('sawtooth', 240 * mul, t, t + 0.3);
    o.frequency.exponentialRampToValueAtTime(62 * mul, t + 0.22);
    o.connect(g);
  }

  private sfxDestroy(t: number, mul: number, vol: number): void {
    // Crunchy pop: filtered noise burst + collapsing square.
    const ng = this.mkEnv(t, 0.4 * vol, 0.002, 0.22);
    const lp = this.ctx!.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(3200, t);
    lp.frequency.exponentialRampToValueAtTime(220, t + 0.24);
    ng.connect(lp);
    lp.connect(this.sfxBus!);
    const n = this.mkNoise(t, 0.26);
    n.connect(ng);
    const g = this.mkEnv(t, 0.3 * vol, 0.002, 0.18);
    g.connect(this.sfxBus!);
    const o = this.mkOsc('square', 170 * mul, t, t + 0.24);
    o.frequency.exponentialRampToValueAtTime(42 * mul, t + 0.18);
    o.connect(g);
    const pop = this.mkEnv(t, 0.25 * vol, 0.001, 0.05);
    pop.connect(this.sfxBus!);
    const o2 = this.mkOsc('sine', 320 * mul, t, t + 0.08);
    o2.frequency.exponentialRampToValueAtTime(90 * mul, t + 0.05);
    o2.connect(pop);
  }

  private sfxSector(t: number, mul: number, vol: number): void {
    // ~1 s rising shimmer swell into the cosmic delay.
    const ng = this.mkEnv(t, 0.24 * vol, 0.55, 0.45);
    const bp = this.ctx!.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.8;
    bp.frequency.setValueAtTime(380 * mul, t);
    bp.frequency.exponentialRampToValueAtTime(4200 * mul, t + 0.8);
    ng.connect(bp);
    bp.connect(this.sfxBus!);
    this.toSpace(ng, 0.7);
    const n = this.mkNoise(t, 1.05);
    n.connect(ng);
    const g = this.mkEnv(t, 0.2 * vol, 0.5, 0.5);
    const lp = this.ctx!.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(600, t);
    lp.frequency.exponentialRampToValueAtTime(5200, t + 0.85);
    g.connect(lp);
    lp.connect(this.sfxBus!);
    this.toSpace(g, 0.5);
    for (const iv of [0, 7, 12]) {
      const f = 220 * mul * Math.pow(2, iv / 12);
      const o = this.mkOsc('sine', f, t, t + 1.1);
      o.frequency.exponentialRampToValueAtTime(f * 2, t + 0.95);
      o.connect(g);
    }
  }

  private sfxGameover(t: number, mul: number, vol: number): void {
    // Descending cosmic sigh with a long filtered tail.
    const lp = this.ctx!.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2200, t);
    lp.frequency.exponentialRampToValueAtTime(240, t + 1.1);
    lp.connect(this.sfxBus!);
    this.toSpace(lp, 0.8);
    const g = this.mkEnv(t, 0.3 * vol, 0.08, 1.25);
    g.connect(lp);
    for (const det of [-6, 6]) {
      const o = this.mkOsc('triangle', 440 * mul, t, t + 1.45, det);
      o.frequency.exponentialRampToValueAtTime(104 * mul, t + 1.15);
      o.connect(g);
    }
    const o3 = this.mkOsc('sine', 220 * mul, t, t + 1.45);
    o3.frequency.exponentialRampToValueAtTime(52 * mul, t + 1.15);
    const g3 = this.mkEnv(t, 0.22 * vol, 0.1, 1.3);
    g3.connect(lp);
    o3.connect(g3);
  }

  private sfxUi(t: number, mul: number, vol: number): void {
    const g = this.mkEnv(t, 0.14 * vol, 0.002, 0.045);
    g.connect(this.sfxBus!);
    const o = this.mkOsc('sine', 1250 * mul, t, t + 0.07);
    o.connect(g);
    const ng = this.mkEnv(t, 0.06 * vol, 0.001, 0.02);
    const hp = this.ctx!.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 4200;
    ng.connect(hp);
    hp.connect(this.sfxBus!);
    const n = this.mkNoise(t, 0.03);
    n.connect(ng);
  }

  private sfxStart(t: number, mul: number, vol: number): void {
    // Confident launch chord with a rising whoosh underneath.
    const lp = this.ctx!.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(900, t);
    lp.frequency.exponentialRampToValueAtTime(4200, t + 0.3);
    lp.connect(this.sfxBus!);
    const g = this.mkEnv(t, 0.3 * vol, 0.01, 0.55);
    g.connect(lp);
    for (const iv of [0, 4, 7, 12]) {
      const f = 220 * mul * Math.pow(2, iv / 12);
      const o = this.mkOsc('sawtooth', f, t, t + 0.7, iv % 2 === 0 ? -5 : 5);
      o.connect(g);
      const o2 = this.mkOsc('triangle', f * 2, t, t + 0.5);
      const g2 = this.mkEnv(t, 0.08 * vol, 0.01, 0.4);
      g2.connect(lp);
      o2.connect(g2);
    }
    const ng = this.mkEnv(t, 0.12 * vol, 0.05, 0.3);
    const bp = this.ctx!.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1;
    bp.frequency.setValueAtTime(300, t);
    bp.frequency.exponentialRampToValueAtTime(2600, t + 0.32);
    ng.connect(bp);
    bp.connect(this.sfxBus!);
    const n = this.mkNoise(t, 0.36);
    n.connect(ng);
  }

  private sfxBoost(t: number, mul: number, vol: number): void {
    // Short ignition whoosh: noise sweep + rising saw.
    const ng = this.mkEnv(t, 0.3 * vol, 0.04, 0.34);
    const lp = this.ctx!.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(240, t);
    lp.frequency.exponentialRampToValueAtTime(3400, t + 0.32);
    ng.connect(lp);
    lp.connect(this.sfxBus!);
    const n = this.mkNoise(t, 0.4);
    n.connect(ng);
    const g = this.mkEnv(t, 0.18 * vol, 0.02, 0.3);
    g.connect(this.sfxBus!);
    const o = this.mkOsc('sawtooth', 92 * mul, t, t + 0.38);
    o.frequency.exponentialRampToValueAtTime(260 * mul, t + 0.3);
    o.connect(g);
  }

  private sfxOvershield(t: number, mul: number, vol: number): void {
    // Extra bell chime on top of the shield, drenched in the delay.
    const bell = (f: number, at: number, peak: number): void => {
      const g = this.mkEnv(at, peak * vol, 0.004, 0.6);
      g.connect(this.sfxBus!);
      this.toSpace(g, 0.8);
      const o = this.mkOsc('sine', f, at, at + 0.75);
      o.connect(g);
      const g2 = this.mkEnv(at, peak * 0.35 * vol, 0.004, 0.35);
      g2.connect(this.sfxBus!);
      const o2 = this.mkOsc('sine', f * 2.76, at, at + 0.45); // inharmonic sparkle
      o2.connect(g2);
    };
    bell(1046.5 * mul, t, 0.22);
    bell(1568 * mul, t + 0.09, 0.18);
  }
}
