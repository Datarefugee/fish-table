import { hertz, renderMusic } from './music';

/** Which sounds the player wants. Kept in the browser between visits. */
const SAVED = 'fish-cannon.sound';
export type Channel = 'effects' | 'music';
const LEVEL: Record<Channel, number> = { effects: 0.5, music: 0.22 };
const FADE = 0.15; // seconds, for switching a channel
const MUSIC_FADE = 4;

/** A catch within this many ms of the last one builds the streak. */
export const STREAK_TIME = 2000;
/** One step up this scale per catch in a streak, then it stays on the last. MIDI notes, D major pentatonic. */
export const STREAK_NOTES = [74, 76, 78, 81, 83, 86, 88, 90, 93, 95, 98];

/** A water-drop pop, deeper for bigger fish, then coins: one clink, or up to four for the big prizes. */
export function playCapture(ctx: BaseAudioContext, out: AudioNode, at: number, step: number, multiplier: number): void {
  const voice = (type: OscillatorType, start: number, level: number, length: number, from: number, to = from) => {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(from, start);
    if (to !== from) osc.frequency.exponentialRampToValueAtTime(to, start + length * 0.6);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(level, start + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0005, start + length);
    osc.connect(gain).connect(out);
    osc.start(start);
    osc.stop(start + length);
  };
  const size = Math.log2(multiplier / 3); // 0 for a minnow, 4.6 for a dragon
  const low = 260 / 2 ** (size / 4);
  voice('sine', at, 0.7, 0.11 + size * 0.03, low, low * 3.2);

  const note = hertz(STREAK_NOTES[Math.min(step, STREAK_NOTES.length - 1)]);
  const clinks = 1 + Math.min(3, Math.floor(size * 0.75));
  for (let i = 0; i < clinks; i++) {
    const start = at + 0.06 + i * 0.075;
    voice('sine', start, 0.3, 0.42, note);
    // The ring of metal: partials that are not in tune with the note.
    voice('sine', start, 0.13, 0.2, note * 2.76);
    voice('triangle', start, 0.05, 0.09, note * 5.4);
  }
}

function load(): Record<Channel, boolean> {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED) ?? '{}');
    return { effects: saved.effects !== false, music: saved.music !== false };
  } catch {
    return { effects: true, music: true };
  }
}

/** All the game's sound. Silent until `wake`, as phones allow none before the player has touched the screen. */
export class Sound {
  private readonly on = load();
  private ctx?: AudioContext;
  private readonly gains = {} as Record<Channel, GainNode>;
  private streak = 0;
  private lastCapture = -Infinity;
  private musicStarted = false;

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
    this.gains[channel].gain.setTargetAtTime(this.level(channel), ctx.currentTime, FADE / 3);
    void this.startMusic();
  }

  /** Call on every shot; the first one starts everything. */
  wake(): void {
    if (this.ctx || typeof AudioContext === 'undefined') return;
    const ctx = this.ctx = new AudioContext();
    const limiter = ctx.createDynamicsCompressor();
    limiter.connect(ctx.destination);
    for (const channel of ['effects', 'music'] as const) {
      const gain = this.gains[channel] = ctx.createGain();
      gain.gain.value = this.level(channel);
      gain.connect(limiter);
    }
    // On a touch screen the press does not count yet, only letting go does. So keep asking.
    const events = ['pointerup', 'touchend', 'click', 'keydown'] as const;
    const resume = () => {
      if (!document.hidden && ctx.state !== 'running') void ctx.resume().catch(() => {});
    };
    for (const event of events) addEventListener(event, resume, { capture: true, passive: true });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) void ctx.suspend().catch(() => {});
      else resume();
    });
    resume();
    void this.startMusic();
  }

  /** The player's own catch. */
  capture(multiplier: number): void {
    const now = performance.now();
    this.streak = now - this.lastCapture <= STREAK_TIME ? this.streak + 1 : 0;
    this.lastCapture = now;
    const { ctx } = this;
    if (ctx?.state === 'running' && this.on.effects) playCapture(ctx, this.gains.effects, ctx.currentTime, this.streak, multiplier);
  }

  private level(channel: Channel): number {
    return this.on[channel] ? LEVEL[channel] : 0;
  }

  /** Not rendered at all for players who keep it off. */
  private async startMusic(): Promise<void> {
    if (this.musicStarted || !this.on.music) return;
    this.musicStarted = true;
    const ctx = this.ctx!;
    try {
      const source = ctx.createBufferSource();
      source.buffer = await renderMusic();
      source.loop = true;
      const fade = ctx.createGain();
      fade.gain.setValueAtTime(0, ctx.currentTime);
      fade.gain.linearRampToValueAtTime(1, ctx.currentTime + MUSIC_FADE);
      source.connect(fade).connect(this.gains.music);
      source.start();
    } catch (err) {
      console.warn('No music:', err);
    }
  }
}
