import Phaser from 'phaser';
import { CANNON_X, CANNON_Y, HEIGHT, TIERS } from './config';
import { ATLAS } from './textures';

const RECOIL = 16;

/** The cannon sprite. Aim itself lives in Gunner. */
export class Cannon {
  angle = -Math.PI / 2;
  private recoil = 0;
  private readonly barrel: Phaser.GameObjects.Image;

  constructor(scene: Phaser.Scene) {
    this.barrel = scene.add.image(CANNON_X, CANNON_Y, ATLAS, 'barrel0').setDepth(40);
    scene.add.image(CANNON_X, HEIGHT + 2, ATLAS, 'mount').setOrigin(0.5, 1).setDepth(41);
    this.setTier(0);
  }

  setTier(tier: number): void {
    const { barrel: [w], pivot } = TIERS[tier];
    this.barrel.setFrame(`barrel${tier}`).setOrigin(pivot / w, 0.5);
  }

  /** Snaps to the shot's angle and kicks back. */
  kick(angle: number): void {
    this.angle = angle;
    this.recoil = RECOIL;
  }

  /** Eases toward `target`. */
  update(dt: number, target: number): void {
    this.angle += (target - this.angle) * (1 - Math.exp(-18 * dt));
    this.recoil *= Math.exp(-14 * dt);
    this.barrel.rotation = this.angle;
    this.barrel.setPosition(CANNON_X - Math.cos(this.angle) * this.recoil, CANNON_Y - Math.sin(this.angle) * this.recoil);
  }
}
