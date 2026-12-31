import Phaser from 'phaser';
import { HEIGHT, WIDTH } from './config';
import { GRADIENT_OVERSCAN, WATERS } from './textures';

/** Seconds for the water to go through all its colours and back to the first. */
const COLOUR_CYCLE = 60;
const calm = matchMedia('(prefers-reduced-motion: reduce)');

/** Drifting depth gradient that slowly changes colour, two parallax haze layers, light shafts and caustics. */
export class Background {
  private time = 0;
  /** Apart from `time`, as it stands still for players who asked for less motion. */
  private colourTime = 0;
  private from = -1;
  private readonly gradient: Phaser.GameObjects.Image;
  /** The next colour, fading in over the last. */
  private readonly next: Phaser.GameObjects.Image;
  private readonly hazeFar: Phaser.GameObjects.TileSprite;
  private readonly hazeNear: Phaser.GameObjects.TileSprite;
  private readonly causticsA: Phaser.GameObjects.TileSprite;
  private readonly causticsB: Phaser.GameObjects.TileSprite;
  private readonly rays: Phaser.GameObjects.Image[];

  constructor(scene: Phaser.Scene) {
    const layer = (key: string, scale: number) =>
      scene.add.tileSprite(0, 0, WIDTH, HEIGHT, key).setOrigin(0).setTileScale(scale);

    this.gradient = scene.add.image(0, 0, WATERS[0].key).setOrigin(0);
    this.next = scene.add.image(0, 0, WATERS[1].key).setOrigin(0);
    this.hazeFar = layer('haze', 1.7).setAlpha(0.24);
    this.hazeNear = layer('haze', 1).setAlpha(0.28);
    this.rays = [90, 300, 560].map((x, i) =>
      scene.add.image(x, -60, 'ray').setOrigin(0.5, 0).setScale(1 + i * 0.25, 1).setBlendMode(Phaser.BlendModes.ADD));
    this.causticsA = layer('caustics', 1.9).setBlendMode(Phaser.BlendModes.ADD);
    this.causticsB = layer('caustics', 1.35).setBlendMode(Phaser.BlendModes.ADD);
  }

  update(dt: number): void {
    this.time += dt;
    const t = this.time;
    this.next.y = this.gradient.y = -GRADIENT_OVERSCAN * (0.5 + 0.5 * Math.sin(t * 0.09));
    if (!calm.matches) this.colourTime = (this.colourTime + dt) % COLOUR_CYCLE;
    this.colour();
    this.hazeFar.tilePositionX += 3 * dt;
    this.hazeFar.tilePositionY += 2 * dt;
    this.hazeNear.tilePositionX += 10 * dt;
    this.hazeNear.tilePositionY += 5 * dt;

    this.causticsA.tilePositionX += 7 * dt;
    this.causticsA.tilePositionY += 4 * dt;
    this.causticsB.tilePositionX -= 9 * dt;
    this.causticsB.tilePositionY += 6 * dt;
    // Brightest near the surface, almost gone at the seabed.
    const a = 0.09 + 0.025 * Math.sin(t * 0.7);
    const b = 0.08 + 0.02 * Math.sin(t * 0.9 + 2);
    this.causticsA.setAlpha(a, a, a * 0.2, a * 0.2);
    this.causticsB.setAlpha(b, b, b * 0.2, b * 0.2);

    for (let i = 0; i < this.rays.length; i++) {
      this.rays[i].rotation = 0.2 + 0.06 * Math.sin(t * 0.17 + i * 2.1);
      this.rays[i].alpha = 0.08 + 0.05 * Math.sin(t * 0.31 + i * 1.7);
    }
  }

  /** Eases in and out of each colour, so that nothing ever jumps. */
  private colour(): void {
    const at = (this.colourTime / COLOUR_CYCLE) * WATERS.length;
    const from = Math.floor(at), u = at - from;
    const [a, b] = [WATERS[from], WATERS[(from + 1) % WATERS.length]];
    if (from !== this.from) {
      this.from = from;
      this.gradient.setTexture(a.key);
      this.next.setTexture(b.key);
    }
    const part = u * u * (3 - 2 * u);
    this.next.setAlpha(part);
    const mix = (shift: number) => {
      const x = (a.haze >> shift) & 255, y = (b.haze >> shift) & 255;
      return Math.round(x + (y - x) * part) << shift;
    };
    const haze = mix(16) | mix(8) | mix(0);
    this.hazeFar.setTint(haze);
    this.hazeNear.setTint(haze);
  }
}
