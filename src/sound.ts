import { Tier, tierOf } from './celebrate';
import { hertz } from './music';

/** Which sounds the player wants. Kept in the browser between visits. */
const SAVED = 'fish-cannon.sound';
export type Channel = 'effects' | 'music';
const EFFECTS_LEVEL = 0.5;
/** The loop from music.ts, rendered. Its level is in the file, as iPhones ignore the volume a page asks for. */
const MUSIC_FILE = 'music.wav';
/** What a browser takes as leave to make sound. On a touch screen that is letting go, not touching down. */
const TAPS = ['touchend', 'click', 'mousedown', 'keydown'];
const FADE = 0.15; // seconds, for switching a channel
const RETURN_TIME = 250; // ms, twice
const MIX_RATE = 44_100;
/** Seconds each sound lasts at most. */
const LENGTH: Record<Tier, number> = { small: 0.6, medium: 0.8, large: 1.7, dragon: 2.8, kraken: 5 };
const ARRIVAL_LENGTH = 3.6;
/** Sounds playing at once. In a rush the shortest gives way, and of those the oldest, so that no small catch cuts a fanfare off. */
const MOST_SOUNDS = 8;

/** A catch within this many ms of the last one builds the streak. */
export const STREAK_TIME = 2000;
/** One step up this scale per catch in a streak, then it stays on the last. MIDI notes, D major pentatonic. */
export const STREAK_NOTES = [74, 76, 78, 81, 83, 86, 88, 90, 93, 95, 98];

type Voice = (type: OscillatorType, start: number, level: number, length: number, from: number, to?: number, attack?: number) => void;

/** Plays notes into `out`: a quick attack, then fading, with the pitch sliding if `to` is given. */
const voices = (ctx: BaseAudioContext, out: AudioNode): Voice => (type, start, level, length, from, to = from, attack = 0.004) => {
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(from, start);
  if (to !== from) osc.frequency.exponentialRampToValueAtTime(to, start + length * 0.6);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, start);
  gain.gain.linearRampToValueAtTime(level, start + attack);
  gain.gain.exponentialRampToValueAtTime(0.0005, start + length);
  osc.connect(gain).connect(out);
  osc.start(start);
  osc.stop(start + length);
};

/** One coin landing: a note and the ring of metal, partials that are not in tune with it. */
function clink(voice: Voice, at: number, note: number, level = 1): void {
  voice('sine', at, 0.3 * level, 0.42, note);
  voice('sine', at, 0.13 * level, 0.2, note * 2.76);
  voice('triangle', at, 0.05 * level, 0.09, note * 5.4);
}

/** Coins pouring out, quieter towards the end. In a fixed order, high and low mixed. */
function shower(voice: Voice, at: number, coins: number, seconds: number): void {
  for (let i = 0; i < coins; i++) {
    const midi = STREAK_NOTES[3 + (i * 5) % (STREAK_NOTES.length - 3)];
    clink(voice, at + (i / coins) * seconds, hertz(midi), 0.45 * (1 - 0.6 * (i / coins)));
  }
}

/** Three rising glints, each a chord of thin, slightly detuned notes. Marks everything about the kraken. */
function shimmer(voice: Voice, at: number, level: number): void {
  [74, 81, 86, 90, 93, 98].forEach((midi, i) => {
    for (const detune of [0.996, 1.004]) voice('sine', at + i * 0.09, level, 1.6, hertz(midi) * detune, undefined, 0.05);
  });
}

/** Something big rises from below: a swelling low growl, then a glimmer. */
export function playArrival(ctx: BaseAudioContext, out: AudioNode, at: number): void {
  const voice = voices(ctx, out);
  for (const detune of [0.99, 1.01]) {
    voice('sawtooth', at, 0.09, 2.6, 36.7 * detune, 73.4 * detune, 1.1);
    voice('sawtooth', at + 0.15, 0.08, 2.5, 55 * detune, 110 * detune, 1.1);
  }
  voice('sine', at, 0.38, 2.8, 41, 73.4, 1.2);
  shimmer(voice, at + 1.2, 0.05);
}

/** The sound of a catch, by the size of the prize. `step` is how far the streak has come. */
export function playCapture(ctx: BaseAudioContext, out: AudioNode, at: number, step: number, multiplier: number): void {
  const voice = voices(ctx, out);
  const note = hertz(STREAK_NOTES[Math.min(step, STREAK_NOTES.length - 1)]);
  const tier = tierOf(multiplier);

  // Brass-like, from two slightly detuned saws.
  const brass = (start: number, midi: number, length: number, level: number) => {
    for (const detune of [0.997, 1.003]) voice('sawtooth', start, level, length, hertz(midi) * detune, undefined, 0.025);
  };
  if (tier === 'kraken') {
    // The longest: a boom, a climbing call, three chords (G, A, D) and coins all the way.
    voice('sine', at, 0.9, 1.4, 120, 30);
    [62, 66, 69, 74].forEach((midi, i) => brass(at + i * 0.12, midi, 0.22, 0.18));
    for (const midi of [43, 62, 67, 71]) brass(at + 0.55, midi, 0.7, 0.13);
    for (const midi of [45, 64, 69, 73]) brass(at + 1.15, midi, 0.7, 0.13);
    for (const midi of [38, 62, 66, 69, 74, 78]) brass(at + 1.75, midi, 2.4, 0.12);
    voice('sine', at + 1.75, 0.6, 1.2, 73.4, 36.7);
    shimmer(voice, at + 2, 0.06);
    shower(voice, at + 0.7, 34, 3.2);
    return;
  }
  if (tier === 'dragon') {
    // Fanfare: three short notes and a held D major chord.
    voice('sine', at, 0.8, 0.9, 110, 37);
    [62, 66, 69].forEach((midi, i) => brass(at + i * 0.13, midi, 0.24, 0.2));
    for (const midi of [50, 62, 66, 69, 74]) brass(at + 0.42, midi, 1.7, 0.13);
    shower(voice, at + 0.5, 20, 1.7);
    return;
  }
  if (tier === 'large') {
    // A deep boom, a rush upwards, then the streak's note on top of pouring coins.
    voice('sine', at, 0.9, 0.7, 150, 42);
    voice('triangle', at, 0.25, 0.4, 147, 880);
    clink(voice, at + 0.2, note);
    shower(voice, at + 0.28, 10, 0.9);
    return;
  }
  // A water-drop pop, deeper for bigger fish, then a coin or up to three.
  const size = Math.log2(multiplier / 3); // 0 for a minnow, 2.7 for a turtle
  const low = 260 / 2 ** (size / 4);
  voice('sine', at, tier === 'small' ? 0.5 : 0.7, 0.11 + size * 0.03, low, low * 3.2);
  const coins = tier === 'small' ? 1 : multiplier >= 20 ? 3 : 2;
  for (let i = 0; i < coins; i++) clink(voice, at + 0.06 + i * 0.075, note);
}

type Paint = (ctx: BaseAudioContext, out: AudioNode, at: number) => void;

/** Up to 80 notes make one sound. A busy phone cannot keep up with that while it plays, and buzzes; so it is mixed beforehand. */
function mix(paint: Paint, seconds: number): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(1, Math.ceil(seconds * MIX_RATE), MIX_RATE);
  paint(ctx, ctx.destination, 0);
  return ctx.startRendering();
}

function load(): Record<Channel, boolean> {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED) ?? '{}');
    return { effects: saved.effects !== false, music: saved.music !== false };
  } catch {
    return { effects: true, music: true };
  }
}

/**
 * All the game's sound. Silent until the first finished tap, as phones allow none before that.
 * The music plays from a file, outside the audio graph: iPhones buzzed when they had to mix it in while drawing the game.
 */
export class Sound {
  private readonly on = load();
  private ctx?: AudioContext;
  private effects!: GainNode;
  private music?: HTMLAudioElement;
  private streak = 0;
  private lastCapture = -Infinity;
  /** Effects already mixed, by name. */
  private readonly mixed = new Map<string, Promise<AudioBuffer>>();
  private readonly sounding: AudioBufferSourceNode[] = [];
  /** Silent since the page came back. The next tap starts over. */
  private stuck = false;

  constructor() {
    for (const event of TAPS) {
      addEventListener(event, () => {
        // A tap may start a new context, which a page coming back may not.
        if (!this.ctx || this.stuck) this.open();
        else this.follow();
      }, { capture: true, passive: true });
    }
    document.addEventListener('visibilitychange', () => {
      this.follow();
      if (!document.hidden) void this.checkReturn();
    });
    // Back from the browser's page cache, which does not always report a change of visibility.
    addEventListener('pageshow', (e) => {
      if (!e.persisted) return;
      this.follow();
      void this.checkReturn();
    });
  }

  isOn(channel: Channel): boolean {
    return this.on[channel];
  }

  toggle(channel: Channel): void {
    this.on[channel] = !this.on[channel];
    try {
      localStorage.setItem(SAVED, JSON.stringify(this.on));
    } catch {
      // Storage blocked: the choice lasts until the page closes.
    }
    const { ctx } = this;
    if (!ctx) return;
    this.effects.gain.setTargetAtTime(this.on.effects ? EFFECTS_LEVEL : 0, ctx.currentTime, FADE / 3);
    this.follow();
  }

  /** A fresh context. Replaces one that the phone has left for dead. */
  private open(): void {
    if (typeof AudioContext === 'undefined') return;
    this.stuck = false;
    void this.ctx?.close().catch(() => {});
    const ctx = this.ctx = new AudioContext({ latencyHint: 'playback' }); // a longer buffer, for phones that are busy drawing
    const limiter = ctx.createDynamicsCompressor();
    limiter.connect(ctx.destination);
    this.sounding.length = 0;
    this.effects = ctx.createGain();
    this.effects.gain.value = this.on.effects ? EFFECTS_LEVEL : 0;
    this.effects.connect(limiter);
    // A pause can take effect after the player is already back, and a phone call pauses without asking.
    ctx.addEventListener('statechange', () => {
      if (ctx === this.ctx) this.follow();
    });
    this.follow();
  }

  /** Plays while the page is in view, and pauses while it is not. */
  private follow(): void {
    const { ctx } = this;
    if (!ctx || ctx.state === 'closed') return;
    if (document.hidden) {
      if (ctx.state === 'running') void ctx.suspend().catch(() => {});
    } else if (ctx.state !== 'running') void ctx.resume().catch(() => {});
    this.followMusic();
  }

  /** Not loaded at all for players who keep it off. If the browser refuses, the next tap asks again. */
  private followMusic(): void {
    if (!this.on.music || document.hidden) {
      this.music?.pause();
      return;
    }
    if (!this.music) {
      this.music = new Audio(MUSIC_FILE);
      this.music.loop = true;
    }
    if (this.music.paused) void this.music.play().catch(() => {});
  }

  /** Some phones come back silent, even with a context that says it is running. Its clock tells. */
  private async checkReturn(): Promise<void> {
    const { ctx } = this;
    if (!ctx) return;
    await new Promise((r) => setTimeout(r, RETURN_TIME));
    const from = ctx.currentTime;
    await new Promise((r) => setTimeout(r, RETURN_TIME));
    if (ctx === this.ctx && !document.hidden) this.stuck = ctx.state !== 'running' || ctx.currentTime === from;
  }

  /** The player's own catch. */
  capture(multiplier: number): void {
    const now = performance.now();
    this.streak = now - this.lastCapture <= STREAK_TIME ? this.streak + 1 : 0;
    this.lastCapture = now;
    const step = Math.min(this.streak, STREAK_NOTES.length - 1);
    void this.effect(`${multiplier}:${step}`, LENGTH[tierOf(multiplier)], (ctx, out, at) => playCapture(ctx, out, at, step, multiplier));
  }

  /** The kraken has come into view. */
  arrival(): void {
    void this.effect('arrival', ARRIVAL_LENGTH, playArrival);
  }

  private async effect(name: string, seconds: number, paint: Paint): Promise<void> {
    const { ctx } = this;
    if (ctx?.state !== 'running' || !this.on.effects) return;
    let ready = this.mixed.get(name);
    if (!ready) this.mixed.set(name, ready = mix(paint, seconds));
    try {
      const buffer = await ready;
      if (ctx !== this.ctx || ctx.state !== 'running') return;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(this.effects);
      source.addEventListener('ended', () => {
        const i = this.sounding.indexOf(source);
        if (i >= 0) this.sounding.splice(i, 1);
      });
      if (this.sounding.length >= MOST_SOUNDS) {
        const shortest = this.sounding.reduce((a, b) => (b.buffer!.duration < a.buffer!.duration ? b : a));
        this.sounding.splice(this.sounding.indexOf(shortest), 1);
        shortest.stop();
      }
      this.sounding.push(source);
      source.start();
    } catch (err) {
      this.mixed.delete(name);
      console.warn('No sound:', err);
    }
  }
}
