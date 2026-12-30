import Phaser from 'phaser';
import { SPECIES, SWIM_FRAMES } from './config';
import { FishState } from './core';
import { HOLO } from './holo';
import { ATLAS } from './textures';

const FLASH_TIME = 0.08;
const HEALTHY = Phaser.Display.Color.ValueToColor(0xffffff);
const WORN = Phaser.Display.Color.ValueToColor(0xb0505c);
const GOLD = Phaser.Display.Color.ValueToColor(0xffc933);
const PULSE_RATE = 2.2; // per second

const mix = (a: Phaser.Display.Color, b: Phaser.Display.Color, t: number) => {
  const c = Phaser.Display.Color.Interpolate.ColorWithColor(a, b, 100, Math.round(t * 100));
  return Phaser.Display.Color.GetColor(c.r, c.g, c.b);
};

/**
 * Draws one fish slot of the world. Fish redden as they lose HP. At zero they
 * pulse gold over a glow: from then on every hit is a capture roll.
 */
export class Fish extends Phaser.GameObjects.Sprite {
  private serial = 0;
  private swim = 0;
  private flash = 0;
  private pulse = 0;
  private readonly glow: Phaser.GameObjects.Image;
  private holo = false;
  private hue = 0;

  constructor(scene: Phaser.Scene, readonly slot: FishState) {
    super(scene, 0, 0, ATLAS, 'minnow0');
    this.setActive(false).setVisible(false);
    this.glow = scene.add.image(0, 0, ATLAS, 'glow').setTint(0xffc933).setVisible(false);
  }

  /** Matches the sprite to its slot, with the wear the player's seat has done. Call every frame after the world has moved. */
  sync(dt: number, seatId: number): void {
    const s = this.slot;
    this.setActive(s.active).setVisible(s.active);
    const hp = s.hpFor(seatId);
    const final = s.active && hp === 0;
    this.glow.setVisible(final || (s.active && s.species.id === 'kraken'));
    if (!s.active) return;
    if (s.serial !== this.serial) this.appear();

    this.setPosition(s.x, s.y);
    this.rotation = s.angle;
    this.swim = (this.swim + s.species.swimRate * dt) % 1;
    this.setFrame(`${s.species.id}${Math.floor(this.swim * SWIM_FRAMES)}`, false, false);
    this.pulse = (this.pulse + dt * PULSE_RATE) % 1;
    const beat = 0.5 - 0.5 * Math.cos(this.pulse * Math.PI * 2);
    if (final) {
      const [w, h] = s.species.size;
      this.glow.setPosition(s.x, s.y).setRotation(s.angle).setAlpha(0.45 + 0.5 * beat)
        .setDisplaySize(w * (1.5 + 0.2 * beat), h * (1.9 + 0.3 * beat)).setTint(0xffc933);
    } else if (this.holo) {
      const [w, h] = s.species.size;
      this.hue = (this.hue + 0.12 * dt) % 1;
      this.glow.setPosition(s.x, s.y).setRotation(s.angle).setAlpha(0.3 + 0.1 * beat).setDisplaySize(w * 1.35, h * 1.6)
        .setTint(Phaser.Display.Color.HSVToRGB(this.hue, 0.55, 1).color);
    }
    this.flash -= dt;
    if (this.flash > 0) this.setTintFill(0xffffff);
    else this.setTint(final ? mix(HEALTHY, GOLD, 0.35 + 0.65 * beat) : mix(HEALTHY, WORN, 1 - hp / s.species.hp));
  }

  private appear(): void {
    const { species, serial, dir } = this.slot;
    this.serial = serial;
    this.flash = 0;
    this.swim = Math.random();
    this.holo = species.id === 'kraken';
    this.setTexture(this.holo ? HOLO : ATLAS, `${species.id}0`);
    // Without WebGL the kraken is drawn plain, over its coloured glow.
    if (this.holo) this.setPipeline('Holo');
    else this.resetPipeline();
    this.glow.setBlendMode(this.holo ? Phaser.BlendModes.ADD : Phaser.BlendModes.NORMAL);
    // Art faces right: mirror vertically when heading left so it never swims upside down.
    this.setFlipY(dir < 0);
    // Smaller species draw on top so big ones don't hide them.
    this.setDepth(20 - SPECIES.indexOf(species));
    this.glow.setDepth(this.depth - 0.5);
  }

  flashHit(): void {
    this.flash = FLASH_TIME;
  }
}
