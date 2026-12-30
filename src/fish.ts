import Phaser from 'phaser';
import { SPECIES, SWIM_FRAMES } from './config';
import { FishState } from './core';
import { ATLAS } from './textures';

const FLASH_TIME = 0.08;

/** Draws one fish slot of the world. */
export class Fish extends Phaser.GameObjects.Sprite {
  private serial = 0;
  private swim = 0;
  private flash = 0;

  constructor(scene: Phaser.Scene, readonly slot: FishState) {
    super(scene, 0, 0, ATLAS, 'minnow0');
    this.setActive(false).setVisible(false);
  }

  /** Matches the sprite to its slot. Call every frame after the world has moved. */
  sync(dt: number): void {
    const s = this.slot;
    this.setActive(s.active).setVisible(s.active);
    if (!s.active) return;
    if (s.serial !== this.serial) this.appear();

    this.setPosition(s.x, s.y);
    this.rotation = s.angle;
    this.swim = (this.swim + s.species.swimRate * dt) % 1;
    this.setFrame(`${s.species.id}${Math.floor(this.swim * SWIM_FRAMES)}`, false, false);
    if (this.flash > 0) {
      this.flash -= dt;
      if (this.flash <= 0) this.clearTint();
    }
  }

  private appear(): void {
    const { species, serial, dir } = this.slot;
    this.serial = serial;
    this.flash = 0;
    this.swim = Math.random();
    this.setFrame(`${species.id}0`);
    this.clearTint();
    // Art faces right: mirror vertically when heading left so it never swims upside down.
    this.setFlipY(dir < 0);
    // Smaller species draw on top so big ones don't hide them.
    this.setDepth(20 - SPECIES.indexOf(species));
  }

  flashHit(): void {
    this.flash = FLASH_TIME;
    this.setTintFill(0xffffff);
  }
}
