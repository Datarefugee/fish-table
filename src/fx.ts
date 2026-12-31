import Phaser from 'phaser';
import { Tier, tierOf } from './celebrate';
import { HEIGHT, WIDTH } from './config';
import { FishState } from './core';
import { Fish } from './fish';
import { ATLAS } from './textures';

/** Pooled one-shot sprite that scales and fades over its life. */
class Pop extends Phaser.GameObjects.Image {
  private age = 0;
  private life = 1;
  private from = 1;
  private to = 1;
  private wait = 0;

  constructor(scene: Phaser.Scene) {
    super(scene, 0, 0, ATLAS, 'glow');
    this.setDepth(50).setActive(false).setVisible(false);
  }

  play(frame: string, x: number, y: number, from: number, to: number, life: number, tint: number, texture = ATLAS): this {
    this.wait = 0;
    this.age = 0;
    this.life = life;
    this.from = from;
    this.to = to;
    return this.setTexture(texture, frame).setPosition(x, y).setRotation(0).setFlipY(false).setScale(from).setAlpha(1)
      .setTint(tint).setActive(true).setVisible(true);
  }

  /** Starts this many seconds late. */
  after(seconds: number): void {
    this.wait = seconds;
    this.setVisible(false);
  }

  step(dt: number): void {
    if (this.wait > 0) {
      this.wait -= dt;
      if (this.wait > 0) return;
      this.setVisible(true);
    }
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

interface Show {
  sparks: number;
  bubbles: number;
  /** Size of the glow and rings, and speed of the sparks. */
  burst: number;
  /** Coins thrown up from the fish, by multiplier, and raining from the top. */
  coins(multiplier: number): number;
  rain: number;
  /** Seconds after which the coins, and the rain, come again. */
  again?: number[];
  /** How long the flash takes to fade, in seconds. */
  flash?: number;
  /** ms and strength, as a part of the screen's width. */
  shake?: [ms: number, strength: number];
}

/** Most catches are small, and stay quiet so that the big ones stand out. */
const SHOWS: Record<Tier, Show> = {
  small: { sparks: 6, bubbles: 3, burst: 0.7, coins: () => 0, rain: 0 },
  medium: { sparks: 18, bubbles: 7, burst: 1.1, coins: (m) => (m >= 20 ? 3 : 2), rain: 0, shake: [130, 0.0025] },
  large: { sparks: 40, bubbles: 14, burst: 1.9, coins: () => 18, rain: 0, shake: [320, 0.009] },
  dragon: { sparks: 45, bubbles: 16, burst: 2.8, coins: () => 14, rain: 30, flash: 0.6, shake: [450, 0.011] },
  // More than the dragon by lasting longer, not by more at once: waves of coins and of rings in every colour.
  kraken: { sparks: 70, bubbles: 24, burst: 3.6, coins: () => 30, rain: 30, again: [0.8, 1.7, 2.6], flash: 1.1, shake: [900, 0.015] },
};
/** The most of each kind alive at once, however much is caught: 190 in all. */
const MOST = { sparks: 90, bubbles: 40, coins: 60 };
const FLASH_ALPHA = 0.8;
const SPECTRUM = [0x8ff5ff, 0xa6b8ff, 0xe0a8ff, 0xffa8cf, 0xffe08a, 0xa8ffb4];

export class Effects {
  private readonly texts: FloatingText[] = [];
  private nextText = 0;
  private readonly pops: Pop[] = [];
  private nextPop = 0;
  /** The kraken's rings and glows. Apart, as shots on auto-fire would take theirs back before they are due. */
  private readonly krakenPops: Pop[] = [];
  private readonly sparks: Phaser.GameObjects.Particles.ParticleEmitter;
  private readonly bubbles: Phaser.GameObjects.Particles.ParticleEmitter;
  private readonly coins: Phaser.GameObjects.Particles.ParticleEmitter;
  private readonly rain: Phaser.GameObjects.Particles.ParticleEmitter;
  private readonly flash: Phaser.GameObjects.Rectangle;
  private fade = 1; // seconds the flash takes
  /** Coins still to come from a kraken. */
  private readonly waves: { wait: number; x: number; y: number; coins: number; rain: number }[] = [];
  private shaking = 0; // strength of the last shake
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)');
  private burstSpeed = 200;
  private burstTint = 0xffffff;

  constructor(private readonly scene: Phaser.Scene) {
    for (let i = 0; i < 40; i++) this.pops.push(scene.add.existing(new Pop(scene)));
    for (let i = 0; i < 2 * SPECTRUM.length; i++) this.krakenPops.push(scene.add.existing(new Pop(scene)));
    for (let i = 0; i < 12; i++) this.texts.push(scene.add.existing(new FloatingText(scene)));

    this.sparks = scene.add.particles(0, 0, ATLAS, {
      frame: 'spark',
      emitting: false,
      lifespan: { min: 300, max: 650 },
      speed: { onEmit: () => this.burstSpeed * Phaser.Math.FloatBetween(0.35, 1) },
      scale: { start: 1, end: 0 },
      tint: { onEmit: () => this.burstTint },
      maxAliveParticles: MOST.sparks,
    }).setDepth(51);

    this.bubbles = scene.add.particles(0, 0, ATLAS, {
      frame: 'bubble',
      emitting: false,
      lifespan: { min: 700, max: 1300 },
      speed: { min: 30, max: 150 },
      gravityY: -220,
      scale: { min: 0.3, max: 0.9 },
      alpha: { start: 0.9, end: 0 },
      maxAliveParticles: MOST.bubbles,
    }).setDepth(51);

    const coin = { frame: 'coin', emitting: false, rotate: { min: -180, max: 180 }, scaleX: { start: 0.75, end: 0.35 }, scaleY: 0.7, alpha: { start: 1, end: 0, ease: 'Expo.easeIn' } };
    this.coins = scene.add.particles(0, 0, ATLAS, {
      ...coin,
      lifespan: { min: 800, max: 1300 },
      angle: { min: -130, max: -50 },
      speed: { min: 260, max: 620 },
      gravityY: 1100,
      maxAliveParticles: MOST.coins - SHOWS.dragon.rain,
    }).setDepth(52);
    // Starts at various heights above the screen, so that it falls as a shower and not as a row.
    this.rain = scene.add.particles(0, 0, ATLAS, {
      ...coin,
      x: { min: 20, max: WIDTH - 20 },
      y: { min: -700, max: -30 },
      lifespan: { min: 1900, max: 2400 },
      speedY: { min: 420, max: 560 },
      gravityY: 260,
      maxAliveParticles: SHOWS.dragon.rain,
    }).setDepth(52);
    // Larger than the screen, so that its edge stays hidden while the camera shakes.
    this.flash = scene.add.rectangle(WIDTH / 2, HEIGHT / 2, WIDTH + 60, HEIGHT + 60, 0xfff0c0).setDepth(70).setAlpha(0).setVisible(false);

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

  /** `colour` is the winning seat's. `mine` is false for other seats, whose wins never shake, flash, throw coins or float over the fish. */
  capture(fish: Fish, win: number, colour: string, mine: boolean): void {
    const { size: [w], color, multiplier } = fish.slot.species;
    const tier = tierOf(multiplier);
    const show = SHOWS[mine || tier === 'small' ? tier : 'medium'];
    const k = show.burst;
    // White silhouette of the fish swelling out, then rings, sparks and bubbles.
    this.pop(fish.frame.name, fish.x, fish.y, 1, 1.35, 0.25, 0xffffff, fish.texture.key)
      .setTintFill(0xffffff).setRotation(fish.rotation).setFlipY(fish.flipY);
    this.pop('glow', fish.x, fish.y, 0.5 * k, 2.2 * k, 0.35, color);
    this.pop('ring', fish.x, fish.y, 0.2 * k, 1.7 * k, 0.45, color);
    if (tier !== 'small') this.pop('ring', fish.x, fish.y, 0.1 * k, 1.1 * k, 0.6, 0xffffff);
    this.burst(fish.x, fish.y, show.sparks, 50 + 300 * k, color);
    this.bubbles.explode(show.bubbles, fish.x, fish.y);
    if (!mine) return;
    this.texts[this.nextText].play(fish.x, fish.y, `+${win}`, Phaser.Math.Clamp(0.7 + 0.35 * w / 160, 0.8, 1.7), colour);
    this.nextText = (this.nextText + 1) % this.texts.length;
    // Explode treats 0 as "the usual number".
    if (show.coins(multiplier)) this.coins.explode(show.coins(multiplier), fish.x, fish.y);
    if (show.rain) this.rain.explode(show.rain);
    for (const wait of show.again ?? []) this.waves.push({ wait, x: fish.x, y: fish.y, coins: show.coins(multiplier), rain: show.rain });
    if (show.shake) this.shake(...show.shake);
    if (tier === 'kraken') {
      SPECTRUM.forEach((tint, i) => {
        this.krakenPops[2 * i].play('ring', fish.x, fish.y, 0.3, 6.5 + i * 0.4, 1.1, tint).after(i * 0.28);
        this.krakenPops[2 * i + 1].play('glow', fish.x, fish.y, 1, 5, 0.9, tint).after(i * 0.28);
      });
    }
    if (!show.flash) return;
    this.fade = show.flash;
    this.flash.setAlpha(this.calm.matches ? FLASH_ALPHA / 4 : FLASH_ALPHA).setVisible(true);
  }

  /** A small shake never cuts a bigger one short. None for players who asked their device for less motion. */
  private shake(ms: number, strength: number): void {
    const camera = this.scene.cameras.main;
    if (this.calm.matches || (camera.shakeEffect.isRunning && strength < this.shaking)) return;
    this.shaking = strength;
    camera.shake(ms, strength, true);
  }

  private burst(x: number, y: number, count: number, speed: number, tint: number): void {
    this.burstSpeed = speed;
    this.burstTint = tint;
    this.sparks.explode(count, x, y);
  }

  update(dt: number): void {
    for (const pool of [this.pops, this.krakenPops]) for (const p of pool) if (p.active) p.step(dt);
    for (const t of this.texts) if (t.active) t.step(dt);
    for (const w of this.waves) if ((w.wait -= dt) <= 0) {
      this.coins.explode(w.coins, w.x, w.y);
      this.rain.explode(w.rain);
    }
    for (let i = this.waves.length; i--;) if (this.waves[i].wait <= 0) this.waves.splice(i, 1);
    if (this.flash.visible) {
      this.flash.setAlpha(Math.max(0, this.flash.alpha - (FLASH_ALPHA / this.fade) * dt)).setVisible(this.flash.alpha > 0);
    }
  }
}
