/**
 * Bots for the empty seats. No rendering and no Phaser: the simulator runs exactly
 * this code, so the calibration describes the bots players meet. Bots have a made-up
 * balance that lives here only. They never reach the server or the ledger.
 */
import { BET_STEPS, SPECIES, TIERS, WIDTH } from '../config';
import type { FishState, Rng, ShotState, World } from '../core';
import { NAMES } from './names';
import { Mount, mounts, Seat } from './seat';

/** What a bot goes for. Never what the player is hitting. */
export const PREFERENCES = ['nearest', 'biggest', 'value', 'random'] as const;
export type Preference = (typeof PREFERENCES)[number];

/** Fixed, because the player's return depends on it. */
const SKILL: Range = [0.5, 0.85];

const STAY: Range = [90, 400]; // seconds
/** At the end of a stay, a bot that is losing leaves only this often; the others stay on. */
const LEAVE_WHEN_LOSING = 0.3;
/** How many bots the table settles on, and how often. */
const TABLES: readonly [bots: number, weight: number][] = [[2, 8], [3, 50], [4, 42]];
const SETTLED: Range = [180, 420]; // seconds between changes of mind
/** Now and then the table nearly empties for a short while. */
const QUIET_CHANCE = 0.08;
const QUIET: Range = [60, 120]; // seconds
const ARRIVE: Range = [10, 60]; // seconds between arrivals
const DEPART: Range = [2, 10]; // seconds between departures when there are too many
/** Chance that the player walks up to an empty table; otherwise it is half full. */
const EMPTY_START = 0.4;
const HALF_FULL = 2;

const IDLE: Range = [2, 8]; // seconds
const CHAT_EVERY = 30; // seconds
const CHAT_CHANCE = 0.04;
const SWING = (85 * Math.PI) / 180;
/** Bot cannons are drawn at this size, and their shots start at the end of the barrel. */
export const BOT_CANNON_SCALE = 0.6;

const COLOURS = [0x7fe0ff, 0xff9ec7, 0xa6f28f, 0xc9a7ff, 0xffb27a, 0x8fb8ff, 0xf28f8f, 0x7ff0c9];
const CHAT = [
  'gl all', 'nice one', 'so close!', 'that shark tho', 'dragon where', 'ooh', 'lol', 'come on turtle',
  'one more', 'missed again', 'big fish pls', 'good shot', 'here we go', 'argh', 'love this one', 'brb',
];

type Range = readonly [min: number, max: number];

export interface BotProfile {
  name: string;
  colour: number;
  /** Cannon tier, which is also the bet step. Drifts during the stay. */
  tier: number;
  skill: number;
  fireRateMs: number;
  aimErrorPx: number;
  betDriftSeconds: number;
  /** Chance per second of pausing. */
  idleChance: number;
  chatLines: readonly string[];
  prefers: Preference;
}

export interface BotEvents {
  joined?(seat: Seat): void;
  left?(seat: Seat): void;
  chat?(seat: Seat, line: string): void;
  fired?(seat: Seat, shot: ShotState, angle: number): void;
}

/** One bot's stay at a seat. */
export class Bot {
  readonly seat: Seat;
  angle: number;
  target: FishState | null = null;
  targetSerial = 0;
  readonly startBalance: number;
  fireIn: number;
  driftIn: number;
  leaveIn: number;
  chatIn = CHAT_EVERY;
  idleCheckIn = 1;

  constructor(id: number, readonly mount: Mount, readonly profile: BotProfile, balance: number, rng: Rng) {
    this.seat = { id, name: profile.name, colour: profile.colour, kind: 'bot', balance };
    this.startBalance = balance;
    this.angle = mount.facing;
    this.fireIn = 0.5 + rng();
    this.driftIn = profile.betDriftSeconds;
    this.leaveIn = between(rng, STAY);
  }
}

const between = (rng: Rng, [a, b]: Range) => a + (b - a) * rng();
const pick = <T>(rng: Rng, from: readonly T[]): T => from[Math.floor(rng() * from.length)];

/** Seats bots, plays them, and lets them come and go. */
export class BotDirector {
  private readonly bots = new Map<number, Bot>();
  /** Who fired the shot in each slot, and for how much. A bot may have left before its shot lands. */
  private readonly owners = new Map<ShotState, { bot: Bot; bet: number }>();
  private readonly mounts: ReadonlyMap<number, Mount>;
  /** How many bots the table is heading for. */
  private wanted = 0;
  private quiet = false;
  private changeIn = 0;
  private moveIn = 0;

  /**
   * `seats` are the seats' ids that bots may use. `reserved` is a name no bot may take: the player's.
   * With `full`, every one of those seats always has a bot; the simulator measures with that.
   */
  constructor(
    private readonly world: World,
    private readonly seats: readonly number[],
    private readonly rng: Rng = Math.random,
    private readonly events: BotEvents = {},
    private readonly reserved = '',
    private readonly full = false,
  ) {
    const places = mounts(WIDTH);
    this.mounts = new Map(seats.map((id, i) => [id, places[i]]));
    // Never quiet to begin with, so that there is always someone on the way.
    do this.settle(); while (this.wanted <= HALF_FULL);
    const present = full ? seats.length : rng() < EMPTY_START ? 0 : HALF_FULL;
    while (this.bots.size < present) this.seatBot(this.freeSeat());
    this.moveIn = between(rng, ARRIVE);
  }

  get seated(): Iterable<Bot> {
    return this.bots.values();
  }

  get count(): number {
    return this.bots.size;
  }

  seat(id: number): Seat | undefined {
    return this.bots.get(id)?.seat;
  }

  /** Removes one bot. Its seat stays empty until another one wanders in. */
  retire(seatId: number): void {
    const bot = this.bots.get(seatId);
    if (!bot) return;
    this.bots.delete(seatId);
    this.world.bots = this.bots.size;
    this.world.clearSeat(seatId);
    this.events.left?.(bot.seat);
    if (this.full) this.welcome(seatId);
  }

  /** Call when a bot's shot is used up. Returns the seat that fired it and what it won. */
  resolve(shot: ShotState, fish: FishState | null, captured: boolean): { seat: Seat; win: number } | undefined {
    const owner = this.owners.get(shot);
    if (!owner) return undefined;
    this.owners.delete(shot);
    const win = fish && captured ? fish.prizeFor(shot.seatId, shot.step) : 0;
    owner.bot.seat.balance += win;
    return { seat: owner.bot.seat, win };
  }

  /** Call once a frame, after the player has had the chance to fire. */
  update(dt: number): void {
    if (!this.full) this.comeAndGo(dt);
    for (const bot of [...this.bots.values()]) this.play(bot, dt);
  }

  /** Picks how many bots the table heads for next, and for how long. */
  private settle(): void {
    const { rng } = this;
    this.quiet = !this.quiet && rng() < QUIET_CHANCE;
    this.changeIn = between(rng, this.quiet ? QUIET : SETTLED);
    if (this.quiet) {
      this.wanted = rng() < 0.5 ? 0 : 1;
      return;
    }
    let roll = rng() * TABLES.reduce((sum, [, w]) => sum + w, 0);
    this.wanted = (TABLES.find(([, w]) => (roll -= w) < 0) ?? TABLES[0])[0];
  }

  private comeAndGo(dt: number): void {
    const { rng, bots } = this;
    const extra = bots.size - this.wanted;
    // A quiet spell is timed from when the table has emptied.
    if (!(this.quiet && extra > 0) && (this.changeIn -= dt) <= 0) {
      this.settle();
      this.moveIn = between(rng, bots.size > this.wanted ? DEPART : ARRIVE);
      return;
    }
    if (extra === 0) return;
    // Whatever was left of a long wait to arrive does not hold up a departure.
    if (extra > 0) this.moveIn = Math.min(this.moveIn, DEPART[1]);
    if ((this.moveIn -= dt) > 0) return;
    if (extra > 0) this.retire(pick(rng, [...bots.keys()]));
    else this.welcome(this.freeSeat());
    this.moveIn = between(rng, extra > 0 ? DEPART : ARRIVE);
  }

  private freeSeat(): number {
    return pick(this.rng, this.seats.filter((id) => !this.bots.has(id)));
  }

  private welcome(id: number): void {
    const { seat } = this.seatBot(id);
    this.events.joined?.(seat);
  }

  private seatBot(id: number): Bot {
    const { rng } = this;
    const others = [...this.bots.values()].map((b) => b.profile);
    const free = <T>(all: readonly T[], used: readonly T[]) => {
      const left = all.filter((v) => !used.includes(v));
      return pick(rng, left.length ? left : all);
    };
    const skill = between(rng, SKILL);
    const bot = new Bot(id, this.mounts.get(id)!, {
      name: free(NAMES, [...others.map((o) => o.name), this.reserved.toLowerCase()]),
      colour: free(COLOURS, others.map((o) => o.colour)),
      tier: Math.floor(rng() * BET_STEPS.length),
      skill,
      fireRateMs: between(rng, [180, 420]),
      aimErrorPx: 90 * (1 - skill),
      betDriftSeconds: between(rng, [20, 90]),
      idleChance: between(rng, [0.01, 0.05]),
      chatLines: Array.from({ length: 4 }, () => pick(rng, CHAT)),
      // All different while they last, so that the mix the odds were calibrated on stays put.
      prefers: free(PREFERENCES, others.map((o) => o.prefers)),
    }, Math.round(between(rng, [400, 6000])), rng);
    this.bots.set(id, bot);
    this.world.bots = this.bots.size;
    return bot;
  }

  private play(bot: Bot, dt: number): void {
    const { rng } = this;
    const { profile, seat } = bot;
    if ((bot.leaveIn -= dt) <= 0) {
      if (seat.balance >= bot.startBalance || rng() < LEAVE_WHEN_LOSING) return this.goHome(bot);
      bot.leaveIn = between(rng, STAY);
    }
    if ((bot.driftIn -= dt) <= 0) {
      bot.driftIn = profile.betDriftSeconds;
      profile.tier = Math.min(BET_STEPS.length - 1, Math.max(0, profile.tier + (rng() < 0.5 ? 1 : -1)));
    }
    if ((bot.chatIn -= dt) <= 0) {
      bot.chatIn = CHAT_EVERY;
      if (rng() < CHAT_CHANCE) this.events.chat?.(seat, pick(rng, profile.chatLines));
    }
    bot.fireIn -= dt;
    if ((bot.idleCheckIn -= dt) <= 0) {
      bot.idleCheckIn = 1;
      if (rng() < profile.idleChance) bot.fireIn = between(rng, IDLE);
    }
    while (seat.balance < BET_STEPS[profile.tier]) {
      if (profile.tier === 0) return this.goHome(bot);
      profile.tier--;
    }
    if (bot.fireIn <= 0) this.shoot(bot);
  }

  /** Leaves of its own accord. The next arrival takes the usual time. */
  private goHome(bot: Bot): void {
    if (this.bots.size === this.wanted) this.moveIn = between(this.rng, ARRIVE);
    this.retire(bot.seat.id);
  }

  private shoot(bot: Bot): void {
    const { rng, world } = this;
    const { profile, mount } = bot;
    const t = bot.target;
    if (!(t?.active && t.serial === bot.targetSerial && t.onScreen)) {
      bot.target = this.choose(bot);
      bot.targetSerial = bot.target?.serial ?? 0;
    }
    if (!bot.target) return;

    // Leads the fish a little wrong, and misses by up to aimErrorPx: worse with less skill.
    const { speed, barrel: [w], pivot } = TIERS[profile.tier];
    const flight = Math.hypot(bot.target.x - mount.x, bot.target.y - mount.y) / speed;
    const off = () => 2 * rng() - 1;
    const [x, y] = bot.target.ahead(flight * (1 + off() * 0.4 * (1 - profile.skill)));
    const wanted = Math.atan2(y + off() * profile.aimErrorPx - mount.y, x + off() * profile.aimErrorPx - mount.x) - mount.facing;
    const turn = Math.atan2(Math.sin(wanted), Math.cos(wanted));
    bot.angle = mount.facing + Math.min(SWING, Math.max(-SWING, turn));

    const shot = world.fire(profile.tier, bot.angle, bot.seat.id, { x: mount.x, y: mount.y, reach: (w - pivot) * BOT_CANNON_SCALE });
    if (!shot) return; // every slot is in flight: try again next frame
    const bet = BET_STEPS[profile.tier];
    bot.seat.balance -= bet;
    bot.fireIn = (profile.fireRateMs / 1000) * (0.8 + 0.4 * rng());
    this.owners.set(shot, { bot, bet });
    this.events.fired?.(bot.seat, shot, bot.angle);
  }

  private choose({ mount, profile }: Bot): FishState | null {
    const fish = this.world.fish.filter((f) => f.active && f.onScreen);
    if (!fish.length) return null;
    if (profile.prefers === 'random') return pick(this.rng, fish);
    const near = (f: FishState) => -Math.hypot(f.x - mount.x, f.y - mount.y);
    const chance = this.world.chances[profile.tier];
    const score: Record<Exclude<Preference, 'random'>, (f: FishState) => number> = {
      nearest: () => 0,
      biggest: (f) => f.index,
      // From full HP, whatever has been taken off already.
      value: (f) => SPECIES[f.index].multiplier / (SPECIES[f.index].hp + 1 / chance[f.index]),
    };
    const of = score[profile.prefers];
    return fish.reduce((best, f) => (of(f) - of(best) || near(f) - near(best)) > 0 ? f : best);
  }
}
