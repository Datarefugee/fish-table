/** The background music: a slow 48 second loop, written for this game and played by the browser itself. */
export const LOOP = 48; // seconds
const RATE = 24_000;

/** One chord every 8 seconds, as MIDI notes, bass first. All in D major, like the capture sounds. */
const CHORDS = [[38, 57, 62, 66, 76], [35, 54, 59, 62, 69], [43, 55, 59, 66, 74], [42, 57, 62, 66, 69], [40, 55, 59, 62, 71], [45, 57, 62, 64, 71]];
const CHORD = LOOP / CHORDS.length;
/** Seconds into the loop, MIDI note. */
const BELLS = [[3, 81], [5.5, 78], [10.5, 74], [13, 81], [18.5, 83], [20, 78], [25, 76], [27.5, 81], [30.5, 74], [35, 78], [37.5, 71], [42, 76], [44.5, 74]];

export const hertz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** Seeded, so that the music is the same every time. */
function noise(ctx: BaseAudioContext, seconds: number, shape: (t: number) => number, seed: number): AudioBuffer {
  const buffer = ctx.createBuffer(1, Math.round(seconds * ctx.sampleRate), ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let a = seed;
  for (let i = 0; i < data.length; i++) {
    a = (Math.imul(a, 1664525) + 1013904223) | 0;
    data[i] = (a / 2 ** 31) * shape(i / ctx.sampleRate);
  }
  return buffer;
}

/** Renders the loop. The game plays the result as public/music.wav (at 0.33 of this level): after a change here, render that again. It has no gap or click where it starts over. */
export async function renderMusic(): Promise<AudioBuffer> {
  // Two rounds, of which the second is kept: it opens with the first one's fading notes and echo.
  const ctx = new OfflineAudioContext(1, 2 * LOOP * RATE, RATE);
  const out = ctx.createGain();
  out.connect(ctx.destination);
  const echo = ctx.createConvolver();
  echo.buffer = noise(ctx, 4, (t) => Math.exp(-1.6 * t), 7);
  echo.connect(out);

  const note = (at: number, midi: number, type: OscillatorType, level: number, attack: number, hold: number, fade: number, cents = 0) => {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = hertz(midi);
    osc.detune.value = cents;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(level, at + attack);
    gain.gain.setValueAtTime(level, at + attack + hold);
    gain.gain.linearRampToValueAtTime(0, at + attack + hold + fade);
    osc.connect(gain);
    osc.start(at);
    osc.stop(at + attack + hold + fade);
    return gain;
  };

  const soft = ctx.createBiquadFilter();
  soft.type = 'lowpass';
  soft.frequency.value = 900;
  soft.connect(out);
  soft.connect(echo);
  for (const round of [0, LOOP]) {
    CHORDS.forEach(([bass, ...rest], i) => {
      const at = round + i * CHORD;
      note(at, bass, 'sine', 0.16, 3, 3, 5).connect(soft);
      for (const midi of rest) for (const cents of [-5, 5]) note(at, midi, 'triangle', 0.035, 3.5, 2.5, 5.5, cents).connect(soft);
    });
    for (const [t, midi] of BELLS) {
      const bell = note(round + t, midi, 'sine', 0.035, 0.02, 0, 2.4);
      bell.connect(out);
      bell.connect(echo);
    }
  }

  // Water: hiss that swells and falls three times a round.
  const water = ctx.createBufferSource();
  water.buffer = noise(ctx, LOOP / 4, () => 1, 3);
  water.loop = true;
  const deep = ctx.createBiquadFilter();
  deep.type = 'lowpass';
  deep.frequency.value = 420;
  const swell = ctx.createGain();
  swell.gain.value = 0.05;
  const slow = ctx.createOscillator();
  slow.frequency.value = 3 / LOOP;
  const depth = ctx.createGain();
  depth.gain.value = 0.03;
  slow.connect(depth).connect(swell.gain);
  water.connect(deep).connect(swell).connect(out);
  water.start();
  slow.start();

  const both = await ctx.startRendering();
  const loop = ctx.createBuffer(1, LOOP * RATE, RATE);
  loop.copyToChannel(both.getChannelData(0).subarray(LOOP * RATE), 0);
  return loop;
}
