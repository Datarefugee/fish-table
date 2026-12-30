/**
 * The game's rules, with no rendering and no Phaser. The browser game and the
 * RTP simulator both run exactly this code.
 */
import { Odds, ODDS, prize } from './capture';
import {
  BET_STEPS, CANNON_X, CANNON_Y, FISH_POOL, HEIGHT, pickSpecies, PROJECTILE_POOL,
  SPECIES, Species, TARGET_FISH, TIERS, WIDTH,
} from './config';

export type Rng = () => number;

/** The game has 5; the simulator also tries bigger tables. */
const MAX_SEATS = 8;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Vertical band fish swim in; the bottom is kept clear for the cannon. */
const TOP = 150;
const BOTTOM = HEIGHT - 330;
const POINTS = 5;
const SAMPLES = 160;

export class FishState {
  active = false;
  /** Changes on every spawn, so a reused slot is never mistaken for the old fish. */
  serial = 0;
  species: Species = SPECIES[0];
  index = 0;
  x = 0;
  y = 0;
  angle = 0;
  dir: 1 | -1 = 1;
  /** Shots taken since spawning from each seat, rolls included. Wear is never shared: a seat rolls only after its own hits. */
  private readonly hits = new Uint16Array(MAX_SEATS);
  /** Sum of the bets of the hits that wore it down, by seat. */
  private readonly wear = new Float64Array(MAX_SEATS);

  private speed = 0;
  private travelled = 0;
  // Catmull-Rom path, sampled: position, heading and distance from the start.
  private readonly px = new Float64Array(SAMPLES + 1);
  private readonly py = new Float64Array(SAMPLES + 1);
  private readonly pa = new Float64Array(SAMPLES + 1);
  private readonly pd = new Float64Array(SAMPLES + 1);
  private segment = 0;

  spawn(species: Species, rng: Rng): void {
    this.active = true;
    this.serial++;
    this.species = species;
    this.index = SPECIES.indexOf(species);
    this.speed = species.speed[0] + (species.speed[1] - species.speed[0]) * rng();
    this.dir = rng() < 0.5 ? 1 : -1;
    this.hits.fill(0);
    this.wear.fill(0);
    this.travelled = 0;
    this.segment = 0;
    this.buildPath(rng);
    this.moveTo(0);
  }

  /** Off-screen edge -> wandering control points -> off-screen side. x is monotonic, so facing never flips. */
  private buildPath(rng: Rng): void {
    const between = (a: number, b: number) => a + (b - a) * rng();
    const { size: [w, h], sway } = this.species;
    const margin = Math.hypot(w, h) / 2 + 10;
    const top = TOP + h / 4;
    const bottom = BOTTOM - h / 4;
    const last = POINTS - 1;
    const fromTop = rng() < 0.2;

    // Work left-to-right, then mirror for leftward fish.
    const x0 = fromTop ? between(40, WIDTH * 0.4) : -margin;
    const x1 = WIDTH + margin;
    let y = fromTop ? -margin : between(top, bottom);
    const cx = [x0], cy = [y];
    if (fromTop) y = top;
    for (let i = 1; i <= last; i++) {
      const jitter = i < last ? between(-0.05, 0.05) : 0;
      y += fromTop && i < 3 ? between(60, 200) * (i === 1 ? 0.5 : 1) : between(-sway, sway);
      y = clamp(y, top, bottom);
      cx.push(x0 + (x1 - x0) * (i / last + jitter));
      cy.push(y);
    }
    if (this.dir < 0) for (let i = 0; i <= last; i++) cx[i] = WIDTH - cx[i];

    const curve = (c: number[], i: number, t: number) => {
      const p0 = c[Math.max(0, i - 1)], p1 = c[i], p2 = c[i + 1], p3 = c[Math.min(last, i + 2)];
      const v0 = (p2 - p0) / 2, v1 = (p3 - p1) / 2;
      return ((2 * p1 - 2 * p2 + v0 + v1) * t + (-3 * p1 + 3 * p2 - 2 * v0 - v1)) * t * t + v0 * t + p1;
    };
    const { px, py, pa, pd } = this;
    for (let k = 0; k <= SAMPLES; k++) {
      const u = (k / SAMPLES) * last;
      const i = Math.min(last - 1, Math.floor(u));
      px[k] = curve(cx, i, u - i);
      py[k] = curve(cy, i, u - i);
      if (k) pd[k] = pd[k - 1] + Math.hypot(px[k] - px[k - 1], py[k] - py[k - 1]);
    }
    for (let k = 0; k <= SAMPLES; k++) {
      const a = Math.max(0, k - 1), b = Math.min(SAMPLES, k + 1);
      pa[k] = Math.atan2(py[b] - py[a], px[b] - px[a]);
    }
  }

  hitsFrom(seatId: number): number {
    return this.hits[seatId];
  }

  /** Hits a seat still has to land before its next one is a capture roll. */
  hpFor(seatId: number): number {
    return Math.max(0, this.species.hp - this.hits[seatId]);
  }

  /** What a capture by this seat with a shot of this bet step wins. */
  prizeFor(seatId: number, step: number): number {
    return prize(this.index, step, this.wear[seatId]);
  }

  /** Records a hit, and returns whether it was a roll. */
  hitBy(seatId: number, bet: number): boolean {
    const roll = this.hits[seatId]++ >= this.species.hp;
    if (!roll) this.wear[seatId] += bet;
    return roll;
  }

  forget(seatId: number): void {
    this.hits[seatId] = 0;
    this.wear[seatId] = 0;
  }

  private moveTo(distance: number): void {
    const { px, py, pa, pd } = this;
    let k = this.segment;
    while (k < SAMPLES - 1 && pd[k + 1] < distance) k++;
    this.segment = k;
    const t = (distance - pd[k]) / (pd[k + 1] - pd[k]);
    this.x = px[k] + (px[k + 1] - px[k]) * t;
    this.y = py[k] + (py[k + 1] - py[k]) * t;
    let turn = pa[k + 1] - pa[k];
    if (turn > Math.PI) turn -= Math.PI * 2;
    else if (turn < -Math.PI) turn += Math.PI * 2;
    this.angle = pa[k] + turn * t;
  }

  advance(dt: number): void {
    this.travelled += this.speed * dt;
    if (this.travelled >= this.pd[SAMPLES]) this.active = false;
    else this.moveTo(this.travelled);
  }

  /** Where the fish will be in `seconds`. */
  ahead(seconds: number): [x: number, y: number] {
    const d = Math.min(this.travelled + this.speed * seconds, this.pd[SAMPLES]);
    let k = this.segment;
    while (k < SAMPLES - 1 && this.pd[k + 1] < d) k++;
    const t = (d - this.pd[k]) / (this.pd[k + 1] - this.pd[k]);
    return [this.px[k] + (this.px[k + 1] - this.px[k]) * t, this.py[k] + (this.py[k + 1] - this.py[k]) * t];
  }

  get onScreen(): boolean {
    return this.x > 0 && this.x < WIDTH && this.y > 0;
  }
}

/** Where a shot leaves from: a cannon's pivot, and how far its muzzle is from it. */
export interface Muzzle { x: number; y: number; reach: number }

export class ShotState {
  active = false;
  /** The seat that fired it. */
  seatId = 0;
  step = 0;
  x = 0;
  y = 0;
  vx = 0;
  vy = 0;
  private fromX = 0;
  private fromY = 0;
  private bounces = 0;
  /** Earliest contact found this frame. */
  target: FishState | null = null;
  private targetTime = Infinity;

  launch(step: number, angle: number, seatId: number, from?: Muzzle): void {
    const { barrel: [w], pivot, speed } = TIERS[step];
    const { x, y, reach } = from ?? { x: CANNON_X, y: CANNON_Y, reach: w - pivot };
    this.active = true;
    this.seatId = seatId;
    this.step = step;
    this.x = this.fromX = x + Math.cos(angle) * reach;
    this.y = this.fromY = y + Math.sin(angle) * reach;
    this.vx = Math.cos(angle) * speed;
    this.vy = Math.sin(angle) * speed;
    this.bounces = 0;
    this.clearContact();
  }

  clearContact(): void {
    this.target = null;
    this.targetTime = Infinity;
  }

  /** Moves the shot, stopping at a wall for the rest of the frame when it bounces. */
  advance(dt: number): void {
    const r = TIERS[this.step].radius;
    const dx = this.vx * dt, dy = this.vy * dt;
    this.fromX = this.x;
    this.fromY = this.y;
    const tx = dx > 0 ? (WIDTH - r - this.x) / dx : dx < 0 ? (r - this.x) / dx : Infinity;
    const ty = dy > 0 ? (HEIGHT - r - this.y) / dy : dy < 0 ? (r - this.y) / dy : Infinity;
    const t = Math.max(0, Math.min(1, tx, ty));
    this.x += dx * t;
    this.y += dy * t;
    if (t < 1) {
      if (this.bounces === TIERS[this.step].bounces) {
        this.active = false;
        return;
      }
      this.bounces++;
      if (tx < ty) this.vx = -this.vx;
      else this.vy = -this.vy;
    }
  }

  /** Tests this frame's movement against a fish's rotated ellipse; keeps the first fish touched. */
  contact(fish: FishState): void {
    const r = TIERS[this.step].radius;
    const a = fish.species.hit[0] + r, b = fish.species.hit[1] + r;
    const ox = this.fromX - fish.x, oy = this.fromY - fish.y;
    const mx = this.x - this.fromX, my = this.y - this.fromY;
    // Out of reach whichever way the fish is turned (a is the longer half-axis).
    const reach = a + Math.abs(mx) + Math.abs(my);
    if (ox * ox + oy * oy > reach * reach) return;
    const cos = Math.cos(fish.angle), sin = Math.sin(fish.angle);
    // Into fish space, scaled so the ellipse becomes a unit circle.
    const ax = (ox * cos + oy * sin) / a, ay = (oy * cos - ox * sin) / b;
    const dx = (mx * cos + my * sin) / a, dy = (my * cos - mx * sin) / b;
    const C = ax * ax + ay * ay - 1;
    let t = 0;
    if (C > 0) {
      const A = dx * dx + dy * dy, B = ax * dx + ay * dy;
      const disc = B * B - A * C;
      if (B >= 0 || disc < 0) return;
      t = (-B - Math.sqrt(disc)) / A;
      if (t > 1) return;
    }
    // On a tie the smaller species wins: it is drawn on top.
    if (t < this.targetTime || (t === this.targetTime && fish.index < this.target!.index)) {
      this.target = fish;
      this.targetTime = t;
    }
  }
}

export interface WorldEvents {
  /** A shot reached a fish and was used up. `rolled` is false while the hit only took HP. */
  hit?(shot: ShotState, fish: FishState, captured: boolean, rolled: boolean): void;
  /** A shot used all its bounces without hitting anything. */
  miss?(shot: ShotState): void;
  /** A fish swam off the screen uncaptured. */
  left?(fish: FishState): void;
}

export class World {
  readonly fish = Array.from({ length: FISH_POOL }, () => new FishState());
  readonly shots = Array.from({ length: PROJECTILE_POOL }, () => new ShotState());
  /** Bots at the table now. Each roll uses the odds for this number, so that the bots do not change the player's return. */
  bots = 0;

  constructor(
    private readonly events: WorldEvents,
    private readonly rng: Rng = Math.random,
    private readonly odds: Odds = ODDS,
  ) {
    this.stock();
  }

  /** Spawns until the target population is swimming. */
  private stock(): void {
    for (let n = this.fish.filter((f) => f.active).length; n < TARGET_FISH; n++) this.spawn();
  }

  /** Capture chance per roll right now, [bet step][species]. */
  get chances(): readonly (readonly number[])[] {
    return this.odds[this.bots];
  }

  /** A random species, skipping one that swims alone while it is already there. */
  private pick(): Species {
    for (;;) {
      const species = pickSpecies(this.rng());
      if (!species.alone || !this.fish.some((f) => f.active && f.species === species)) return species;
    }
  }

  spawn(species: Species = this.pick()): FishState | undefined {
    const fish = this.fish.find((f) => !f.active);
    fish?.spawn(species, this.rng);
    return fish;
  }

  /** Fires from the player's cannon unless told otherwise. Returns undefined if every shot slot is in flight. */
  fire(step: number, angle: number, seatId = 0, from?: Muzzle): ShotState | undefined {
    const shot = this.shots.find((s) => !s.active);
    shot?.launch(step, angle, seatId, from);
    return shot;
  }

  /** Call when someone leaves a seat, so that the next one there starts afresh. */
  clearSeat(seatId: number): void {
    for (const f of this.fish) f.forget(seatId);
  }

  /** One frame: collisions for the last movement, then movement, then spawning. */
  update(dt: number): void {
    for (const shot of this.shots) {
      if (shot.active) for (const fish of this.fish) if (fish.active) shot.contact(fish);
    }
    for (const shot of this.shots) {
      if (!shot.active) continue;
      const fish = shot.target;
      if (fish?.active) {
        shot.active = false;
        const rolled = fish.hitBy(shot.seatId, BET_STEPS[shot.step]);
        const captured = rolled && this.rng() < this.chances[shot.step][fish.index];
        if (captured) fish.active = false;
        this.events.hit?.(shot, fish, captured, rolled);
      }
      shot.clearContact();
    }

    for (const f of this.fish) {
      if (!f.active) continue;
      f.advance(dt);
      if (!f.active) this.events.left?.(f);
    }
    for (const s of this.shots) {
      if (!s.active) continue;
      s.advance(dt);
      if (!s.active) this.events.miss?.(s);
    }
    this.stock();
  }
}

const UP = -Math.PI / 2;
const MAX_SWING = (82 * Math.PI) / 180;

/** Barrel angle for a point, limited to the cannon's swing. */
export function aimAngle(x: number, y: number): number {
  // Offset from straight up, so clamping has no wrap-around at the left.
  return UP + clamp(Math.atan2(x - CANNON_X, CANNON_Y - y), -MAX_SWING, MAX_SWING);
}

/** Aim and trigger: crosshair, hold-to-fire, auto-fire and target lock. */
export class Gunner {
  step = 0;
  x = CANNON_X;
  y = HEIGHT * 0.4;
  angle = UP;
  held = false;
  auto = false;
  target: FishState | null = null;
  private lockOn = false;
  private targetSerial = 0;
  private cooldown = 0;

  constructor(private readonly world: World) {}

  get lock(): boolean {
    return this.lockOn;
  }

  set lock(on: boolean) {
    this.lockOn = on;
    this.target = null;
  }

  /** Moving the crosshair also drops the current target, so lock re-picks the nearest fish. */
  moveCrosshair(x: number, y: number): void {
    this.x = x;
    this.y = y;
    this.target = null;
    this.track();
  }

  /** The fish the player is looking at: the locked one, or else the nearest to the crosshair. */
  get focus(): FishState | null {
    return this.target ?? this.nearest();
  }

  private nearest(): FishState | null {
    let found: FishState | null = null;
    let best = Infinity;
    for (const f of this.world.fish) {
      if (!f.active || !f.onScreen) continue;
      const d = (f.x - this.x) ** 2 + (f.y - this.y) ** 2;
      if (d < best) {
        best = d;
        found = f;
      }
    }
    return found;
  }

  private track(): void {
    const t = this.target;
    if (t && !(t.active && t.serial === this.targetSerial && t.onScreen)) this.target = null;
    if (this.lockOn && !this.target) {
      this.target = this.nearest();
      if (this.target) this.targetSerial = this.target.serial;
    }
    if (this.target) {
      // Lead the target by the shot's flight time.
      const { speed } = TIERS[this.step];
      const [x, y] = this.target.ahead(Math.hypot(this.target.x - CANNON_X, this.target.y - CANNON_Y) / speed);
      this.angle = aimAngle(x, y);
    } else {
      this.angle = aimAngle(this.x, this.y);
    }
  }

  /** Returns true when hold or auto-fire wants a shot this frame. */
  update(dt: number): boolean {
    this.track();
    // Carry over at most one frame, so the average cadence is exact but idling builds no backlog.
    this.cooldown = Math.max(this.cooldown - dt, -dt);
    return (this.held || this.auto) && this.cooldown <= 0;
  }

  /** Call after each shot, tapped or automatic. */
  fired(): void {
    this.cooldown = Math.min(this.cooldown, 0) + 1 / TIERS[this.step].cadence;
  }
}
