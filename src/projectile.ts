import Phaser from 'phaser';
import { SHOT_FRAMES } from './art';
import { TIERS } from './config';
import { ShotState } from './core';
import { ATLAS } from './textures';

const FRAME_TIME = 80; // ms
const calm = matchMedia('(prefers-reduced-motion: reduce)');

/** Draws one shot slot of the world. */
export class Projectile extends Phaser.GameObjects.Sprite {
  /** Pictures to go through while it flies. */
  private frames = 1;
  private launched = 0;

  constructor(scene: Phaser.Scene, readonly slot: ShotState) {
    super(scene, 0, 0, ATLAS, 'shot0_0');
    this.setDepth(30).setActive(false).setVisible(false);
  }

  /** Call when the slot is launched. The look follows from the tier. Another seat's shot is drawn in its colour, smaller and fainter. */
  appear(colour: number | null = null, scale = 1): void {
    this.frames = SHOT_FRAMES[this.slot.step];
    this.launch(`shot${this.slot.step}_0`, colour, scale, colour === null ? 1 : 0.75);
  }

  /** The player's own shot with a trail from the shop, which replaces the look of the tier. */
  appearIn(colour: number): void {
    this.frames = 1;
    this.launch(`plainShot${this.slot.step}`, colour, 1, 1);
  }

  private launch(frame: string, colour: number | null, scale: number, alpha: number): void {
    const { radius } = TIERS[this.slot.step];
    this.launched = this.scene.time.now;
    this.setFrame(frame).setScale(scale).setAlpha(alpha);
    if (colour === null) this.clearTint();
    else this.setTint(colour);
    // Origin on the glowing head, which is where the slot's position is.
    this.setOrigin((this.frame.width - radius - 4) / this.frame.width, 0.5);
    this.sync();
  }

  sync(): void {
    const s = this.slot;
    this.setActive(s.active).setVisible(s.active);
    if (!s.active) return;
    if (this.frames > 1 && !calm.matches) {
      const frame = Math.floor((this.scene.time.now - this.launched) / FRAME_TIME) % this.frames;
      this.setFrame(`shot${s.step}_${frame}`, false, false);
    }
    this.setPosition(s.x, s.y);
    this.rotation = Math.atan2(s.vy, s.vx);
  }
}
