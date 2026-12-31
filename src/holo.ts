import Phaser from 'phaser';

/** The kraken's own texture, a grid of equal cells, and the pipeline that turns its art into a hologram. */
export const HOLO = 'holo';
/** The cannon and shots with the hologram from the shop, in equal cells of this size. */
export const HOLO_GEAR = 'holoGear';
export const GEAR_CELL = [260, 160] as const;
/** Empty border around the art in each cell, in px. The glow and the fringe are drawn there. */
export const HOLO_PAD = 20;
const RESTART = 100; // seconds; every cycle below fits into it a whole number of times

const FRAGMENT = `
#define SHADER_NAME HOLO_FS
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D uMainSampler;
uniform float uTime;
uniform vec2 uPixel;
uniform vec2 uCell;
uniform float uBands;
uniform float uSpread;
uniform float uLight;
varying vec2 outTexCoord;
varying float outTintEffect;
varying vec4 outTint;

vec3 spectrum(float p) {
  return 0.60 + 0.40 * cos(6.28318 * (p + vec3(0.0, 0.33, 0.67)));
}
float cover(vec2 px) {
  return texture2D(uMainSampler, outTexCoord + px * uPixel).a;
}

void main() {
  vec4 art = texture2D(uMainSampler, outTexCoord);
  float a = art.a;
  vec3 tint = outTint.bgr;
  vec3 base = art.rgb / max(a, 0.001);
  float light = min(dot(base, vec3(0.30, 0.59, 0.11)) * uLight, 1.0);

  // The spectrum runs along the body and drifts; light and dark parts are a little apart in it, as on a foil.
  vec2 at = fract(outTexCoord / uCell);
  float phase = (at.x * 0.85 + at.y * 0.45) * uBands + light * 0.35 - uTime * 0.12;
  vec3 colour = spectrum(phase);

  // Light that leaves the body. Drawn with no alpha of its own, which makes it additive.
  float around = 0.0;
  for (int i = 0; i < 16; i++) {
    float k = float(i);
    float turn = k * 2.39996; // golden angle: an even spread, with no direction that shows
    around += cover(vec2(cos(turn), sin(turn)) * (2.0 + k * 1.1) * uSpread);
  }
  around /= 16.0;

  // Outlines stay dark, so that the drawing still reads.
  vec3 body = mix(base, colour * (0.16 + 1.3 * light), 0.76);
  body += colour * 0.35 * clamp(1.0 - around, 0.0, 1.0);
  body *= 0.91 + 0.09 * sin(6.28318 * (gl_FragCoord.y / 5.0 + uTime));

  // Hits land on it all the time, so one only lights it up; other fish turn white.
  if (outTintEffect == 1.0) body = mix(body, vec3(1.0), 0.28);

  vec3 glow = colour * around * 0.75 * (1.0 - a);
  vec3 fringe = max(cover(vec2(3.5, 0.0)) - a, 0.0) * vec3(1.0, 0.12, 0.42) + max(cover(vec2(-3.5, 0.0)) - a, 0.0) * vec3(0.08, 0.62, 1.0);
  gl_FragColor = vec4(body * tint * a + glow + fringe * 0.8, a) * outTint.a;
}`;

export class HoloPipeline extends Phaser.Renderer.WebGL.Pipelines.SinglePipeline {
  protected readonly sheet: string = HOLO;
  protected readonly cell: string = 'kraken0';
  /** How often the spectrum repeats, how far the glow reaches, and how much lighter the art is taken. */
  protected readonly look: readonly [bands: number, spread: number, light: number] = [1, 1, 1];

  constructor(game: Phaser.Game) {
    super({ game, fragShader: FRAGMENT } as Phaser.Types.Renderer.WebGL.WebGLPipelineConfig);
  }

  onPreRender(): void {
    const source = this.game.textures.get(this.sheet).source[0];
    this.set1f('uTime', (this.game.loop.time / 1000) % RESTART);
    this.set2f('uPixel', 1 / source.width, 1 / source.height);
    const cell = this.game.textures.getFrame(this.sheet, this.cell);
    if (cell) this.set2f('uCell', cell.width / source.width, cell.height / source.height);
    this.set1f('uBands', this.look[0]);
    this.set1f('uSpread', this.look[1]);
    this.set1f('uLight', this.look[2]);
  }
}

/** The same hologram on things a quarter of the kraken's size: more colours to the pixel, and a glow that stays close. */
export class HoloGearPipeline extends HoloPipeline {
  protected override readonly sheet = HOLO_GEAR;
  protected override readonly cell = 'mount';
  protected override readonly look = [1.3, 0.55, 1.1] as const;
}
