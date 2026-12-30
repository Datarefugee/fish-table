/**
 * Bots for the empty seats. No rendering and no Phaser: the simulator runs exactly
 * this code, so the calibration describes the bots players meet. Bots have a made-up
 * balance that lives here only. They never reach the server or the ledger.
 */
import { BET_STEPS, SPECIES, TIERS, WIDTH } from '../config';
import type { FishState, Rng, ShotState, World } from '../core';
import { NAMES } from './names';
import { Mount, mounts, Seat } from './seat';

/** What a bot goes for. Never what the player is hitting, nor how worn a fish already is. */
export const PREFERENCES = ['nearest', 'biggest', 'value', 'random'] as const;
export type Preference = (typeof PREFERENCES)[number];

/** Fixed, because the player's return depends on it. */
const SKILL: Range = [0.5, 0.85];

const STAY: Range = [90, 400]; // seconds
/** At the end of a stay, a bot that is losing leaves only this often; the others stay on. */
const LEAVE_WHEN_LOSING = 0.3;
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

/** Keeps a bot in every seat it is given, and plays them. */
export class BotDirector {
  private readonly bots = new Map<number, Bot>();
  /** Who fired the shot in each slot, and for how much. A bot may have left before its shot lands. */
  private readonly owners = new Map<ShotState, { bot: Bot; bet: number }>();
  private readonly mounts: ReadonlyMap<number, Mount>;

  /** `seats` are the empty seats' ids. `reserved` is a name no bot may take: the player's. */
  constructor(
    private readonly world: World,
    seats: readonly number[],
    private readonly chances: readonly (readonly number[])[],
    private readonly rng: Rng = Math.random,
    private readonly events: BotEvents = {},
    private readonly reserved = '',
  ) {
    const places = mounts(WIDTH);
    this.mounts = new Map(seats.map((id, i) => [id, places[i]]));
    for (const id of seats) this.seatBot(id);
  }

  get seated(): Iterable<Bot> {
    return this.bots.values();
  }

  seat(id: number): Seat | undefined {
    return this.bots.get(id)?.seat;
  }

  /**
   * Removes one bot. Another takes the seat at once, because the odds are calibrated
   * for a full table; pass `refill` false when a person is about to sit there.
   */
  retire(seatId: number, refill = true): void {
    const bot = this.bots.get(seatId);
    if (!bot) return;
    this.bots.delete(seatId);
    this.events.left?.(bot.seat);
    if (!refill) return;
    const { seat } = this.seatBot(seatId);
    this.events.joined?.(seat);
  }

  /** Call when a bot's shot is used up. Returns the seat that fired it and what it won. */
  resolve(shot: ShotState, fish: FishState | null, captured: boolean): { seat: Seat; win: number } | undefined {
    const owner = this.owners.get(shot);
    if (!owner) return undefined;
    this.owners.delete(shot);
    const win = fish && captured ? owner.bet * fish.species.multiplier : 0;
    owner.bot.seat.balance += win;
    return { seat: owner.bot.seat, win };
  }

  /** Call once a frame, after the player has had the chance to fire. */
  update(dt: number): void {
    for (const bot of [...this.bots.values()]) this.play(bot, dt);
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
      // One of each at a full table, so that the mix the odds were calibrated on stays put.
      prefers: free(PREFERENCES, others.map((o) => o.prefers)),
    }, Math.round(between(rng, [400, 6000])), rng);
    this.bots.set(id, bot);
    return bot;
  }

  private play(bot: Bot, dt: number): void {
    const { rng } = this;
    const { profile, seat } = bot;
    if ((bot.leaveIn -= dt) <= 0) {
      if (seat.balance >= bot.startBalance || rng() < LEAVE_WHEN_LOSING) return this.retire(seat.id);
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
      if (profile.tier === 0) return this.retire(seat.id);
      profile.tier--;
    }
    if (bot.fireIn <= 0) this.shoot(bot);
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
    const chance = this.chances[profile.tier];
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
