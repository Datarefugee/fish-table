import Phaser from 'phaser';
import { TIERS } from './config';
import { ShotState } from './core';
import { ATLAS } from './textures';

/** Draws one shot slot of the world and carries its arcade body. */
export class Projectile extends Phaser.Physics.Arcade.Sprite {
  slot!: ShotState;

  constructor(scene: Phaser.Scene, x: number, y: number) {
    super(scene, x, y, ATLAS, 'shot0');
    this.setDepth(30);
  }

  bind(slot: ShotState): void {
    this.slot = slot;
  }

  /** Call when the slot is launched. */
  appear(): void {
    const { step, x, y } = this.slot;
    const { radius, shot: [w, h] } = TIERS[step];
    const headX = w - radius - 4;
    this.setFrame(`shot${step}`);
    // Origin on the glowing head, so rotation, position and body all agree.
    this.setOrigin(headX / w, 0.5);
    this.enableBody(true, x, y, true, true);
    this.setCircle(radius, headX - radius, h / 2 - radius);
    this.sync();
  }

  sync(): void {
    const s = this.slot;
    if (!s.active) {
      if (this.active) this.disableBody(true, true);
      return;
    }
    this.setPosition(s.x, s.y);
    this.rotation = Math.atan2(s.vy, s.vx);
  }
}
