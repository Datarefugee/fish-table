import Phaser from 'phaser';
import { HEIGHT, Species, WIDTH } from './config';
import { FishState } from './core';
import { Fish } from './fish';
import { ATLAS } from './textures';

/** Pooled one-shot sprite that scales and fades over its life. */
class Pop extends Phaser.GameObjects.Image {
  private age = 0;
  private life = 1;
  private from = 1;
  private to = 1;

  constructor(scene: Phaser.Scene) {
    super(scene, 0, 0, ATLAS, 'glow');
    this.setDepth(50).setActive(false).setVisible(false);
  }

  play(frame: string, x: number, y: number, from: number, to: number, life: number, tint: number): this {
    this.age = 0;
    this.life = life;
    this.from = from;
    this.to = to;
    return this.setFrame(frame).setPosition(x, y).setRotation(0).setFlipY(false).setScale(from).setAlpha(1)
      .setTint(tint).setActive(true).setVisible(true);
  }

  step(dt: number): void {
    this.age += dt;
    const k = this.age / this.life;
    if (k >= 1) {
      this.setActive(false).setVisible(false);
      return;
    }
    this.setScale(this.from + (this.to - this.from) * (1 - (1 - k) * (1 - k)));
    this.setAlpha(1 - k);
  }
}

const TEXT_TIME = 1.1;
const TEXT_RISE = 90; // px over its life

/** Pooled "+N" that floats up from a capture. */
class FloatingText extends Phaser.GameObjects.Text {
  private age = 0;
  private startY = 0;

  constructor(scene: Phaser.Scene) {
    super(scene, 0, 0, '', {
      fontFamily: 'system-ui, sans-serif', fontStyle: 'bold', fontSize: '48px',
      color: '#ffe27a', stroke: '#3a1c00', strokeThickness: 8,
    });
    this.setOrigin(0.5).setDepth(55).setActive(false).setVisible(false);
  }

  play(x: number, y: number, text: string, scale: number, colour: string): void {
    this.age = 0;
    this.setText(text).setColor(colour).setScale(scale).setAlpha(1).setActive(true).setVisible(true);
    // Fish can be captured while partly off-screen; keep the whole text readable.
    const half = this.displayWidth / 2 + 8;
    this.startY = Phaser.Math.Clamp(y, 130 + TEXT_RISE, HEIGHT);
    this.setPosition(Phaser.Math.Clamp(x, half, WIDTH - half), this.startY);
  }

  step(dt: number): void {
    this.age += dt;
    const k = this.age / TEXT_TIME;
    if (k >= 1) {
      this.setActive(false).setVisible(false);
      return;
    }
    this.y = this.startY - TEXT_RISE * (1 - (1 - k) * (1 - k));
    this.setAlpha(Math.min(1, (1 - k) * 2.5));
  }
}

/** "3 hits" above the fish nearest the crosshair, or "CATCH ROLL" once it is worn out. */
export class HitsLeft extends Phaser.GameObjects.Text {
  constructor(scene: Phaser.Scene) {
    super(scene, 0, 0, '', {
      fontFamily: 'system-ui, sans-serif', fontStyle: 'bold', fontSize: '26px', stroke: '#03142b', strokeThickness: 7,
    });
    this.setOrigin(0.5).setDepth(37);
  }

  show(fish: FishState | null, seatId: number): void {
    this.setVisible(fish !== null);
    if (!fish) return;
    const { species: { size: [w, h] }, angle } = fish;
    const hp = fish.hpFor(seatId);
    this.setText(hp ? `${hp} ${hp === 1 ? 'hit' : 'hits'}` : 'CATCH ROLL').setColor(hp ? '#ffffff' : '#ffd45e');
    const above = Math.hypot(w * Math.sin(angle), h * Math.cos(angle)) / 2 + 20;
    const half = this.width / 2 + 6;
    this.setPosition(Phaser.Math.Clamp(fish.x, half, WIDTH - half), fish.y - above < 110 ? fish.y + above : fish.y - above);
  }
}

export class Effects {
  private readonly texts: FloatingText[] = [];
  private nextText = 0;
  private readonly pops: Pop[] = [];
  private nextPop = 0;
  private readonly sparks: Phaser.GameObjects.Particles.ParticleEmitter;
  private readonly bubbles: Phaser.GameObjects.Particles.ParticleEmitter;
  private burstSpeed = 200;
  private burstTint = 0xffffff;

  constructor(private readonly scene: Phaser.Scene) {
    for (let i = 0; i < 40; i++) this.pops.push(scene.add.existing(new Pop(scene)));
    for (let i = 0; i < 12; i++) this.texts.push(scene.add.existing(new FloatingText(scene)));

    this.sparks = scene.add.particles(0, 0, ATLAS, {
      frame: 'spark',
      emitting: false,
      lifespan: { min: 300, max: 650 },
      speed: { onEmit: () => this.burstSpeed * Phaser.Math.FloatBetween(0.35, 1) },
      scale: { start: 1, end: 0 },
      tint: { onEmit: () => this.burstTint },
      maxAliveParticles: 160,
    }).setDepth(51);

    this.bubbles = scene.add.particles(0, 0, ATLAS, {
      frame: 'bubble',
      emitting: false,
      lifespan: { min: 700, max: 1300 },
      speed: { min: 30, max: 150 },
      gravityY: -220,
      scale: { min: 0.3, max: 0.9 },
      alpha: { start: 0.9, end: 0 },
      maxAliveParticles: 80,
    }).setDepth(51);

    // Ambient bubbles rising from the seabed.
    scene.add.particles(0, 0, ATLAS, {
      frame: 'bubble',
      x: { min: 0, max: WIDTH },
      y: HEIGHT + 20,
      frequency: 900,
      lifespan: 16000,
      speedY: { min: -110, max: -80 },
      speedX: { min: -8, max: 8 },
      scale: { min: 0.2, max: 0.6 },
      alpha: 0.35,
      advance: 12000,
    }).setDepth(5);
  }

  private pop(...args: Parameters<Pop['play']>): Pop {
    const p = this.pops[this.nextPop];
    this.nextPop = (this.nextPop + 1) % this.pops.length;
    return p.play(...args);
  }

  muzzle(x: number, y: number, tier: number): void {
    this.pop('glow', x, y, 0.35 + tier * 0.06, 0.8 + tier * 0.12, 0.14, 0xfff2c4);
  }

  hit(x: number, y: number): void {
    this.pop('ring', x, y, 0.1, 0.45, 0.2, 0xffffff);
    this.burst(x, y, 5, 180, 0xffffff);
  }

  /** `colour` is the winning seat's. `mine` is false for other seats, whose wins are shown smaller. */
  capture(fish: Fish, win: number, colour: string, mine: boolean): void {
    const { size: [w], color } = fish.slot.species;
    const k = w / 160;
    // White silhouette of the fish swelling out, then rings, sparks and bubbles.
    this.pop(fish.frame.name, fish.x, fish.y, 1, 1.35, 0.25, 0xffffff)
      .setTintFill(0xffffff).setRotation(fish.rotation).setFlipY(fish.flipY);
    this.pop('glow', fish.x, fish.y, 0.5 * k, 2.2 * k, 0.35, color);
    this.pop('ring', fish.x, fish.y, 0.2 * k, 1.7 * k, 0.45, color);
    this.pop('ring', fish.x, fish.y, 0.1 * k, 1.1 * k, 0.6, 0xffffff);
    this.burst(fish.x, fish.y, Math.round(8 + 14 * k), 200 + 160 * k, color);
    this.bubbles.explode(Math.round(4 + 7 * k), fish.x, fish.y);
    this.texts[this.nextText].play(fish.x, fish.y, `+${win}`, Phaser.Math.Clamp(0.7 + 0.35 * k, 0.8, 1.7) * (mine ? 1 : 0.6), colour);
    this.nextText = (this.nextText + 1) % this.texts.length;
    if (mine && isBoss(fish.slot.species)) this.scene.cameras.main.shake(350, 0.008);
  }

  private burst(x: number, y: number, count: number, speed: number, tint: number): void {
    this.burstSpeed = speed;
    this.burstTint = tint;
    this.sparks.explode(count, x, y);
  }

  update(dt: number): void {
    for (const p of this.pops) if (p.active) p.step(dt);
    for (const t of this.texts) if (t.active) t.step(dt);
  }
}

const isBoss = (s: Species) => s.id === 'dragon';
