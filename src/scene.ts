import Phaser from 'phaser';
import { Background } from './background';
import { Cannon } from './cannon';
import { FISH_POOL, MIN_SHOT_INTERVAL, PROJECTILE_POOL } from './config';
import { aimAngle, FishState, Gunner, ShotState, World } from './core';
import { Fish } from './fish';
import { Effects } from './fx';
import { Hud } from './hud';
import { Projectile } from './projectile';
import { ATLAS, buildAtlas, buildBackgroundTextures } from './textures';
import { Wallet } from './wallet';

export class BootScene extends Phaser.Scene {
  constructor() {
    super('boot');
  }

  create(): void {
    buildBackgroundTextures(this.textures);
    void buildAtlas(this.textures).then(() => this.scene.start('game'));
  }
}

export class GameScene extends Phaser.Scene {
  world!: World;
  gunner!: Gunner;
  wallet!: Wallet;
  cannon!: Cannon;
  fish!: Fish[];
  projectiles!: Projectile[];
  private hud!: Hud;
  private background!: Background;
  private effects!: Effects;
  private crosshair!: Phaser.GameObjects.Image;
  private lastShotAt = -Infinity;
  /** Bet paid for the shot in each slot. */
  private readonly bets = new Map<ShotState, number>();
  /** Pointers whose current press began on the HUD; they never aim. */
  private readonly hudPointers = new Set<number>();
  /** Pointers holding the trigger, on the water or on the fire button. */
  private readonly triggers = new Set<Phaser.Input.Pointer>();
  /** Where an idle mouse points. Turns the barrel but does not move the crosshair. */
  private hoverAngle: number | null = null;

  constructor() {
    super('game');
  }

  create(): void {
    this.world = new World({ hit: (shot, fish, captured) => this.onHit(shot, fish, captured) });
    this.gunner = new Gunner(this.world);
    this.wallet = new Wallet();

    this.background = new Background(this);
    const fish = this.createPool(Fish, FISH_POOL);
    const projectiles = this.createPool(Projectile, PROJECTILE_POOL);
    this.fish = fish.getChildren() as Fish[];
    this.projectiles = projectiles.getChildren() as Projectile[];
    this.fish.forEach((f, i) => f.bind(this.world.fish[i]));
    this.projectiles.forEach((p, i) => p.bind(this.world.shots[i]));

    this.effects = new Effects(this);
    this.cannon = new Cannon(this);
    this.crosshair = this.add.image(0, 0, ATLAS, 'crosshair').setDepth(36);
    this.hud = new Hud(this, this.wallet, this.gunner, {
      trigger: (pointer) => this.pullTrigger(pointer),
      betChanged: () => {
        this.gunner.step = this.wallet.step;
        this.cannon.setTier(this.wallet.step);
      },
    });

    // Arcade finds nearby pairs; the world keeps the first exact contact of each shot.
    this.physics.add.overlap(projectiles, fish, undefined, (a, b) => {
      const shot = (a as Projectile).slot;
      const target = (b as Fish).slot;
      if (shot.active && target.active) shot.contact(target);
      return false;
    });

    this.createInput();
  }

  private createInput(): void {
    type Over = Phaser.GameObjects.GameObject[];
    this.input.on('pointermove', (p: Phaser.Input.Pointer, over: Over) => {
      if (p.isDown ? this.hudPointers.has(p.id) : over.length > 0) this.hoverAngle = null;
      else if (p.isDown || this.gunner.auto) this.aim(p);
      else this.hoverAngle = aimAngle(p.worldX, p.worldY);
    });
    this.input.on('pointerdown', (p: Phaser.Input.Pointer, over: Over) => {
      if (over.length > 0) {
        this.hudPointers.add(p.id);
        return;
      }
      this.hudPointers.delete(p.id);
      this.aim(p);
      this.pullTrigger(p);
    });
  }

  private aim(p: Phaser.Input.Pointer): void {
    this.hoverAngle = null;
    this.gunner.moveCrosshair(p.worldX, p.worldY);
  }

  /** Fires at once, then keeps firing at the tier's cadence while the pointer is down. */
  private pullTrigger(pointer: Phaser.Input.Pointer): void {
    this.triggers.add(pointer);
    this.fire();
  }

  /** Allocates every sprite up front; nothing is created during play. */
  private createPool(classType: typeof Fish | typeof Projectile, size: number): Phaser.Physics.Arcade.Group {
    const group = this.physics.add.group({ classType, maxSize: size });
    group.createMultiple({ key: ATLAS, quantity: size });
    for (const o of group.getChildren()) (o as Fish | Projectile).disableBody(true, true);
    return group;
  }

  /** One shot along the current aim. The bet is debited only if a projectile really leaves the barrel. */
  private fire(): void {
    const now = performance.now();
    if (now - this.lastShotAt < MIN_SHOT_INTERVAL || !this.wallet.canAfford) return;
    const { gunner, world } = this;
    const slot = world.shots.findIndex((s) => !s.active);
    if (slot < 0 || !world.fire(gunner.step, gunner.angle)) return;

    this.lastShotAt = now;
    gunner.fired();
    const shot = world.shots[slot];
    this.bets.set(shot, this.wallet.payForShot());
    this.projectiles[slot].appear();
    this.cannon.kick(gunner.angle);
    this.effects.muzzle(shot.x, shot.y, gunner.step);
  }

  private onHit(shot: ShotState, fish: FishState, captured: boolean): void {
    const sprite = this.fish[this.world.fish.indexOf(fish)];
    this.effects.hit(shot.x, shot.y);
    if (!captured) {
      sprite.flashHit();
      return;
    }
    const win = this.bets.get(shot)! * fish.species.multiplier;
    this.wallet.credit(win);
    this.effects.capture(sprite, win);
  }

  update(_time: number, delta: number): void {
    const dt = Math.min(delta, 100) / 1000;
    const { world, gunner } = this;

    // Arcade ran the overlap checks just before this; the world now resolves them and moves on.
    world.update(dt);
    for (const f of this.fish) f.sync(dt);
    for (const p of this.projectiles) p.sync();

    // Polling isDown also covers cancelled touches, which send no pointerup.
    for (const p of this.triggers) if (!p.isDown) this.triggers.delete(p);
    gunner.held = this.triggers.size > 0;
    if (gunner.update(dt)) this.fire();

    const { target } = gunner;
    this.crosshair.setPosition(target?.x ?? gunner.x, target?.y ?? gunner.y)
      .setTint(target ? 0xff5a4a : 0xffffff).setAlpha(target ? 0.95 : 0.5);
    this.crosshair.rotation = target ? this.crosshair.rotation + dt * 1.5 : 0;

    this.background.update(dt);
    this.cannon.update(dt, gunner.held || gunner.auto || target || this.hoverAngle === null ? gunner.angle : this.hoverAngle);
    this.hud.update(dt);
    this.effects.update(dt);
  }
}
