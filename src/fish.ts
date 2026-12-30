import Phaser from 'phaser';
import { SPECIES, SWIM_FRAMES } from './config';
import { FishState } from './core';
import { ATLAS } from './textures';

const FLASH_TIME = 0.08;

/** Draws one fish slot of the world and carries its arcade body. */
export class Fish extends Phaser.Physics.Arcade.Sprite {
  slot!: FishState;
  private serial = 0;
  private swim = 0;
  private flash = 0;

  constructor(scene: Phaser.Scene, x: number, y: number) {
    super(scene, x, y, ATLAS, 'minnow0');
  }

  bind(state: FishState): void {
    this.slot = state;
  }

  /** Matches the sprite to its slot. Call every frame after the world has moved. */
  sync(dt: number): void {
    const s = this.slot;
    if (!s.active) {
      if (this.active) this.disableBody(true, true);
      return;
    }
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
    const { species, serial, dir, x, y } = this.slot;
    const [w, h] = species.size;
    this.serial = serial;
    this.flash = 0;
    this.swim = Math.random();
    this.setFrame(`${species.id}0`);
    this.clearTint();
    // Art faces right: mirror vertically when heading left so it never swims upside down.
    this.setFlipY(dir < 0);
    // Smaller species draw on top so big ones don't hide them.
    this.setDepth(20 - SPECIES.indexOf(species));
    this.enableBody(true, x, y, true, true);
    // Generous circle for arcade's broad phase; ShotState.contact() does the exact test.
    const r = w / 2 + 40;
    this.setCircle(r, w / 2 - r, h / 2 - r);
  }

  flashHit(): void {
    this.flash = FLASH_TIME;
    this.setTintFill(0xffffff);
  }
}
