import Phaser from 'phaser';
import { TIERS } from './config';
import { ShotState } from './core';
import { ATLAS } from './textures';

/** Draws one shot slot of the world. */
export class Projectile extends Phaser.GameObjects.Sprite {
  constructor(scene: Phaser.Scene, readonly slot: ShotState) {
    super(scene, 0, 0, ATLAS, 'shot0');
    this.setDepth(30).setActive(false).setVisible(false);
  }

  /** Call when the slot is launched. A colour marks another seat's shot. */
  appear(colour: number | null = null, scale = 1): void {
    const { radius, shot: [w] } = TIERS[this.slot.step];
    this.setFrame(`shot${this.slot.step}`).setScale(scale).setAlpha(colour === null ? 1 : 0.75);
    if (colour === null) this.clearTint();
    else this.setTint(colour);
    // Origin on the glowing head, which is where the slot's position is.
    this.setOrigin((w - radius - 4) / w, 0.5);
    this.sync();
  }

  sync(): void {
    const s = this.slot;
    this.setActive(s.active).setVisible(s.active);
    if (!s.active) return;
    this.setPosition(s.x, s.y);
    this.rotation = Math.atan2(s.vy, s.vx);
  }
}
