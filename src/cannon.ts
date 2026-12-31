import Phaser from 'phaser';
import { CANNON_X, CANNON_Y, HEIGHT, TIERS, WIDTH } from './config';
import { HOLO_GEAR, HOLO_PAD } from './holo';
import { css, Mount, Seat } from './seats/seat';
import { BOT_CANNON_SCALE } from './seats/bots';
import { ATLAS } from './textures';

const RECOIL = 16;

/** The cannon sprite. Aim itself lives in Gunner. */
export class Cannon {
  angle = -Math.PI / 2;
  private recoil = 0;
  private readonly barrel: Phaser.GameObjects.Image;
  private readonly mount: Phaser.GameObjects.Image;
  private tier = 0;
  private holo = false;

  constructor(scene: Phaser.Scene) {
    this.barrel = scene.add.image(CANNON_X, CANNON_Y, ATLAS, 'barrel0').setDepth(40);
    this.mount = scene.add.image(CANNON_X, HEIGHT + 2, ATLAS, 'mount').setOrigin(0.5, 1).setDepth(41);
    this.setTier(0);
  }

  setTier(tier: number): void {
    const { barrel: [w], pivot } = TIERS[tier];
    this.tier = tier;
    const pad = this.holo ? HOLO_PAD : 0;
    this.barrel.setFrame(`barrel${tier}`).setOrigin((pivot + pad) / (w + 2 * pad), 0.5);
  }

  /** Tints the whole cannon; null for its own colours. Or gives it the kraken's hologram. */
  setSkin(colour: number | null, holo: boolean): void {
    this.holo = holo;
    const texture = holo ? HOLO_GEAR : ATLAS;
    this.barrel.setTexture(texture, `barrel${this.tier}`);
    this.mount.setTexture(texture, 'mount');
    this.mount.setOrigin(0.5, holo ? 1 - HOLO_PAD / this.mount.height : 1);
    this.setTier(this.tier);
    for (const part of [this.barrel, this.mount]) {
      part.setTint(holo ? 0xffffff : colour ?? 0xffffff);
      if (holo) part.setPipeline('HoloGear');
      else part.resetPipeline();
    }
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

/** A bot's cannon on a side wall, with its name beside it. */
export class SideCannon {
  private recoil = 0;
  private angle: number;
  private readonly barrel: Phaser.GameObjects.Image;
  private readonly base: Phaser.GameObjects.Arc;
  private readonly label: Phaser.GameObjects.Text;

  constructor(scene: Phaser.Scene, private readonly mount: Mount) {
    this.angle = mount.facing;
    const left = mount.facing === 0;
    this.barrel = scene.add.image(mount.x, mount.y, ATLAS, 'barrel0').setDepth(28).setScale(BOT_CANNON_SCALE);
    this.base = scene.add.circle(mount.x, mount.y, 26, 0x11243a).setDepth(29);
    this.label = scene.add.text(left ? 8 : WIDTH - 8, mount.y + 46, '', {
      fontFamily: 'system-ui, sans-serif', fontStyle: 'bold', fontSize: '17px', stroke: '#03142b', strokeThickness: 5,
    }).setOrigin(left ? 0 : 1, 0.5).setDepth(56);
  }

  /** Shows whose cannon it is, or hides it at an empty seat. */
  seat(seat: Seat | undefined): void {
    for (const part of [this.barrel, this.base, this.label]) part.setVisible(seat !== undefined);
    if (!seat) return;
    const { name, colour } = seat;
    this.base.setStrokeStyle(4, colour);
    this.label.setText(name).setColor(css(colour));
  }

  kick(angle: number, tier: number): void {
    const { barrel: [w], pivot } = TIERS[tier];
    this.barrel.setFrame(`barrel${tier}`).setOrigin(pivot / w, 0.5);
    this.angle = angle;
    this.recoil = RECOIL * BOT_CANNON_SCALE;
  }

  update(dt: number): void {
    this.recoil *= Math.exp(-14 * dt);
    this.barrel.rotation = this.angle;
    this.barrel.setPosition(this.mount.x - Math.cos(this.angle) * this.recoil, this.mount.y - Math.sin(this.angle) * this.recoil);
  }
}
