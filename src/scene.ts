import Phaser from 'phaser';
import { Banner } from './banner';
import { Background } from './background';
import { api } from './api';
import { Cannon, SideCannon } from './cannon';
import { MIN_SHOT_INTERVAL, WIDTH } from './config';
import { aimAngle, FishState, Gunner, ShotState, World } from './core';
import { Wardrobe, wornColour, wornHolo } from './cosmetics';
import { Fish } from './fish';
import { Effects, HitsLeft } from './fx';
import { HitRateMonitor } from './hitrate';
import { Hud } from './hud';
import { showLeaderboard } from './leaderboard';
import { Projectile } from './projectile';
import { BOT_CANNON_SCALE, BotDirector } from './seats/bots';
import { Feed, SeatPanel } from './seats/panel';
import { Remarks } from './seats/remarks';
import { css, mounts, PLAYER_COLOUR, Seat, SEATS } from './seats/seat';
import { showShop } from './shop';
import { Sound } from './sound';
import { ATLAS, buildAtlas, buildBackgroundTextures } from './textures';
import { Ticket, Wallet } from './wallet';

const ONLINE_EVERY = 60_000; // ms
/** Open the game with ?debug or #debug to show live hit rates. */
const DEBUG = /[?&#]debug\b/.test(location.search + location.hash);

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
  cannon!: Cannon;
  fish!: Fish[];
  projectiles!: Projectile[];
  private readonly audio = new Sound();
  private readonly hitRate = new HitRateMonitor();
  private hud!: Hud;
  private banner!: Banner;
  /** The last kraken announced. */
  private announced = '';
  private background!: Background;
  private effects!: Effects;
  private crosshair!: Phaser.GameObjects.Image;
  private hitsLeft!: HitsLeft;
  private lastShotAt = -Infinity;
  /** The looks on screen now, and the trail of the player's shots in them. */
  private wearing?: Wardrobe;
  private trail: number | 'holo' | null = null;
  /** The player's seat, picked at random. Bots come and go in the others. */
  private readonly me: Seat;
  private bots!: BotDirector;
  private readonly remarks = new Remarks((seat, line) => this.feed.add(`${seat.name}: ${line}`, seat.colour));
  private readonly sideCannons = new Map<number, SideCannon>();
  private panel!: SeatPanel;
  private feed!: Feed;
  /** Players really online, from the server. Null until it answers. */
  private online: number | null = null;
  /** The paid shot in each slot. */
  private readonly tickets = new Map<ShotState, Ticket>();
  /** Pointers whose current press began on the HUD; they never aim. */
  private readonly hudPointers = new Set<number>();
  /** Pointers holding the trigger, on the water or on the fire button. */
  private readonly triggers = new Set<Phaser.Input.Pointer>();
  /** Where an idle mouse points. Turns the barrel but does not move the crosshair. */
  private hoverAngle: number | null = null;

  constructor(readonly wallet: Wallet, private readonly room: string) {
    super('game');
    this.me = { id: Math.floor(Math.random() * SEATS), name: wallet.username, colour: PLAYER_COLOUR, kind: 'human', balance: wallet.balance };
  }

  create(): void {
    this.world = new World({
      hit: (shot, fish, captured) => this.onHit(shot, fish, captured),
      miss: (shot) => {
        if (shot.seatId !== this.me.id) {
          this.bots.resolve(shot, null, false);
          return;
        }
        this.hitRate.record(shot.step, false, this.world.bots);
        this.wallet.resolve(this.tickets.get(shot)!, null);
      },
    }, Math.random, this.wallet.odds);
    this.gunner = new Gunner(this.world);

    this.background = new Background(this);
    // One sprite per world slot, all allocated up front; nothing is created during play.
    this.fish = this.world.fish.map((slot) => this.add.existing(new Fish(this, slot)));
    this.projectiles = this.world.shots.map((slot) => this.add.existing(new Projectile(this, slot)));

    this.effects = new Effects(this);
    this.cannon = new Cannon(this);
    this.crosshair = this.add.image(0, 0, ATLAS, 'crosshair').setDepth(36);
    this.hitsLeft = this.add.existing(new HitsLeft(this));
    this.hud = new Hud(this, this.wallet, this.gunner, this.audio, {
      trigger: (pointer) => this.pullTrigger(pointer),
      betChanged: () => {
        this.gunner.step = this.wallet.step;
        this.cannon.setTier(this.wallet.step);
      },
      leaders: () => {
        this.gunner.auto = false; // never spend coins behind the board
        showLeaderboard();
      },
      shop: () => {
        this.gunner.auto = false;
        showShop(this.wallet);
      },
    }, DEBUG ? this.hitRate : undefined);

    this.banner = this.add.existing(new Banner(this));
    this.panel = new SeatPanel(this, this.room);
    this.feed = new Feed(this);
    this.createBots();

    this.createInput();
    void this.countOnline();
  }

  private createBots(): void {
    const empty = Array.from({ length: SEATS }, (_, id) => id).filter((id) => id !== this.me.id);
    empty.forEach((id, i) => this.sideCannons.set(id, new SideCannon(this, mounts(WIDTH)[i])));
    this.bots = new BotDirector(this.world, empty, Math.random, {
      joined: (seat) => {
        this.sideCannons.get(seat.id)!.seat(seat);
        this.feed.add(`${seat.name} joined`, seat.colour);
      },
      left: (seat) => {
        this.sideCannons.get(seat.id)!.seat(undefined);
        this.feed.add(`${seat.name} left`, seat.colour);
      },
      chat: (seat, line) => this.feed.add(`${seat.name}: ${line}`, seat.colour),
      fired: (seat, shot, angle) => {
        this.projectiles[this.world.shots.indexOf(shot)].appear(seat.colour, BOT_CANNON_SCALE);
        this.sideCannons.get(seat.id)!.kick(angle, shot.step);
      },
    }, this.wallet.username);
    for (const [id, cannon] of this.sideCannons) cannon.seat(this.bots.seat(id));
  }

  private async countOnline(): Promise<void> {
    for (;;) {
      if (!document.hidden) {
        // Only for show: on any error the last count goes, and the next minute tries again.
        this.online = await api<{ online: number }>('online').then((r) => r.online, () => null);
      }
      await new Promise((r) => setTimeout(r, ONLINE_EVERY));
    }
  }

  private createInput(): void {
    type Over = Phaser.GameObjects.GameObject[];
    // Screen positions, not world ones: they are the same here, except that a shaking camera moves the world.
    this.input.on('pointermove', (p: Phaser.Input.Pointer, over: Over) => {
      if (p.isDown ? this.hudPointers.has(p.id) : over.length > 0) this.hoverAngle = null;
      else if (p.isDown || this.gunner.auto) this.aim(p);
      else this.hoverAngle = aimAngle(p.x, p.y);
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
    this.gunner.moveCrosshair(p.x, p.y);
  }

  /** Fires at once, then keeps firing at the tier's cadence while the pointer is down. */
  private pullTrigger(pointer: Phaser.Input.Pointer): void {
    this.triggers.add(pointer);
    this.fire();
  }

  /** One shot along the current aim. The bet is taken only if a projectile really leaves the barrel. */
  private fire(): void {
    const now = performance.now();
    if (now - this.lastShotAt < MIN_SHOT_INTERVAL || !this.wallet.canFire) return;
    const { gunner, world } = this;
    const shot = world.fire(gunner.step, gunner.angle, this.me.id);
    if (!shot) return;

    this.lastShotAt = now;
    gunner.fired();
    this.tickets.set(shot, this.wallet.fire());
    const sprite = this.projectiles[world.shots.indexOf(shot)];
    if (this.trail === null) sprite.appear();
    else sprite.appearIn(this.trail);
    this.cannon.kick(gunner.angle);
    this.effects.muzzle(shot.x, shot.y, gunner.step);
  }

  private dress(look: Wardrobe): void {
    this.wearing = look;
    // Without WebGL there is no hologram, only its colour.
    const holo = (kind: 'trail' | 'skin') => this.renderer.type === Phaser.WEBGL && wornHolo(look, kind);
    this.trail = holo('trail') ? 'holo' : wornColour(look, 'trail');
    this.cannon.setSkin(wornColour(look, 'skin'), holo('skin'));
    const name = wornColour(look, 'name');
    this.me.colour = name ?? PLAYER_COLOUR;
    this.hud.setNameColour(name === null ? null : css(name));
  }

  /** Once per kraken, when enough of it is on screen to be seen. */
  private announce(): void {
    for (const [i, f] of this.world.fish.entries()) {
      if (!f.active || f.species.id !== 'kraken' || this.announced === `${i}.${f.serial}`) continue;
      const reach = f.species.size[0] / 2 - 40;
      if (f.x < -reach || f.x > WIDTH + reach || f.y < -f.species.size[1] / 4) continue;
      this.announced = `${i}.${f.serial}`;
      this.banner.arrive();
      this.audio.arrival();
    }
  }

  private onHit(shot: ShotState, fish: FishState, captured: boolean): void {
    const sprite = this.fish[this.world.fish.indexOf(fish)];
    const mine = shot.seatId === this.me.id;
    let seat = this.me, win: number;
    if (mine) {
      this.hitRate.record(shot.step, true, this.world.bots);
      this.effects.hit(shot.x, shot.y);
      win = this.wallet.resolve(this.tickets.get(shot)!, fish, captured, captured ? fish.prizeFor(this.me.id, shot.step) : 0);
    } else {
      ({ seat, win } = this.bots.resolve(shot, fish, captured)!);
    }
    if (!captured) {
      sprite.flashHit();
      return;
    }
    this.effects.capture(sprite, win, css(seat.colour), mine);
    const kraken = fish.species.id === 'kraken';
    if (mine) this.audio.capture(fish.species.multiplier);
    else if (kraken) this.banner.caughtBy(seat.name, css(seat.colour));
    this.feed.add(`${seat.name} caught ${kraken ? 'the Kraken' : `a ${fish.species.id}`} +${win.toLocaleString('en-US')}`, seat.colour);
  }

  update(_time: number, delta: number): void {
    const dt = Math.min(delta, 100) / 1000;
    const { world, gunner } = this;

    if (this.wallet.cosmetics !== this.wearing) this.dress(this.wallet.cosmetics);
    world.update(dt);
    this.hitRate.update(dt);
    for (const f of this.fish) f.sync(dt, this.me.id);
    for (const p of this.projectiles) p.sync();

    // Polling isDown also covers cancelled touches, which send no pointerup.
    for (const p of this.triggers) if (!p.isDown) this.triggers.delete(p);
    gunner.held = this.triggers.size > 0;
    if (gunner.update(dt)) this.fire();
    // After the player, who gets first pick of a free shot slot.
    this.bots.update(dt);
    this.remarks.update(dt, this.wallet.cosmetics, [...this.bots.seated].map((b) => b.seat));
    for (const c of this.sideCannons.values()) c.update(dt);
    this.me.balance = this.wallet.balance;
    this.panel.show(Array.from({ length: SEATS }, (_, id) => (id === this.me.id ? this.me : this.bots.seat(id))), this.online);
    this.feed.update(dt);

    const { target } = gunner;
    this.crosshair.setPosition(target?.x ?? gunner.x, target?.y ?? gunner.y)
      .setTint(target ? 0xff5a4a : 0xffffff).setAlpha(target ? 0.95 : 0.5);
    this.crosshair.rotation = target ? this.crosshair.rotation + dt * 1.5 : 0;

    this.hitsLeft.show(gunner.focus, this.me.id);

    this.background.update(dt);
    this.cannon.update(dt, gunner.held || gunner.auto || target || this.hoverAngle === null ? gunner.angle : this.hoverAngle);
    this.announce();
    this.banner.step(dt);
    this.hud.update(dt);
    this.effects.update(dt);
  }
}
