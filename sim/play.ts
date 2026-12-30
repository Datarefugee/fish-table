import { aimAngle, FishState, Gunner, Rng, World } from '../src/core';
import { BotDirector } from '../src/seats/bots';
import { BOTS } from '../src/seats/seat';
import { CANNON_X, CANNON_Y, HEIGHT, SPECIES, TIERS, WIDTH } from '../src/config';

const DT = 1 / 60;
const WARMUP = 60; // simulated seconds before counting

/**
 * Every style must stay at or below the ceiling. `floor` is the lowest return per
 * shot allowed; below `warnBelow` the report says so but the check still passes.
 */
export const PLAYERS = {
  'auto-fire + target lock': { floor: 0.93 },
  'lock, minnows only': { floor: 0.92 },
  'lock, biggest fish only': { floor: 0.93 },
  'auto-fire, no lock': {},
  'aiming by hand': {},
  'lock, worn-out fish only': {},
  'worn-out fish only, clear shots only': {},
  'minnows only, clear shots only': { warnBelow: 0.75 },
} satisfies Record<string, { floor?: number; warnBelow?: number }>;
export type Player = keyof typeof PLAYERS;

/** The person's seat. Bots get the ones after it. */
const HUMAN = 0;

/** Everything here is the human seat's, except `worn` and `wornHits`, which are about the fish. */
export interface Result {
  shots: number;
  hits: number[];
  /** Hits on fish already at zero HP. */
  rolls: number[];
  captures: number[];
  /** Fish that reached their first roll, and the hits that took. */
  worn: number[];
  wornHits: number[];
  /** Fish that left the screen uncaptured after taking at least one hit from the human. */
  escaped: number[];
  /** Fish that a bot caught after they had taken at least one hit from the human. */
  taken: number[];
}

/** mulberry32: small seeded generator, so every run is repeatable. */
function seeded(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Plays one bet step until `shots` shots have finished (hit something or run out of bounces). */
export function play(step: number, shots: number, seed: number, player: Player, chances: number[][], botCount = BOTS): Result {
  const rng = seeded(seed);
  const zeros = () => SPECIES.map(() => 0);
  const out: Result = { shots: 0, hits: zeros(), rolls: zeros(), captures: zeros(), worn: zeros(), wornHits: zeros(), escaped: zeros(), taken: zeros() };
  /** Fish already rolled on, by slot. */
  const rolledOn = new Map<FishState, number>();
  /** Fish the human has hit, by slot. */
  const hitOn = new Map<FishState, number>();
  let counting = false;
  const world = new World({
    hit(shot, fish, captured, rolled) {
      const human = shot.seatId === HUMAN;
      if (human) hitOn.set(fish, fish.serial);
      else bots.resolve(shot, fish, captured);
      const first = rolled && rolledOn.get(fish) !== fish.serial;
      if (first) rolledOn.set(fish, fish.serial);
      if (!counting) return;
      const i = fish.index;
      if (first) {
        out.worn[i]++;
        out.wornHits[i] += fish.hits - 1; // all but this roll
      }
      if (!human) {
        if (captured && hitOn.get(fish) === fish.serial) out.taken[i]++;
        return;
      }
      out.shots++;
      out.hits[i]++;
      if (rolled) out.rolls[i]++;
      if (captured) out.captures[i]++;
    },
    miss(shot) {
      if (shot.seatId !== HUMAN) bots.resolve(shot, null, false);
      else if (counting) out.shots++;
    },
    left(fish) {
      if (counting && hitOn.get(fish) === fish.serial) out.escaped[fish.index]++;
    },
  }, rng, chances);

  const bots = new BotDirector(world, Array.from({ length: botCount }, (_, i) => HUMAN + 1 + i), chances, rng);
  const gun = new Gunner(world);
  gun.step = step;
  gun.auto = true;
  const steer = controls(gun, world, rng, player);

  for (let frame = 0; out.shots < shots; frame++) {
    counting = frame * DT >= WARMUP;
    // Same order as GameScene.update().
    world.update(DT);
    steer();
    if (gun.update(DT) && world.fire(step, gun.angle, HUMAN)) gun.fired();
    bots.update(DT);
  }
  return out;
}

function controls(gun: Gunner, world: World, rng: Rng, player: Player): () => void {
  let wait = 0;
  const every = (seconds: number, act: () => void) => () => {
    if ((wait -= DT) <= 0) {
      wait = seconds;
      act();
    }
  };
  const anywhere = () => gun.moveCrosshair(rng() * WIDTH, 100 + rng() * (HEIGHT - 430));
  const onScreen = () => world.fish.filter((f) => f.active && f.onScreen);
  const hunt = (pick: (fish: FishState[]) => FishState | undefined) => {
    gun.lock = true;
    let serial = 0;
    return () => {
      const t = gun.target;
      if (t?.active && t.serial === serial && t.onScreen) return;
      const f = pick(onScreen());
      // With nothing suitable on screen, hold fire.
      gun.auto = f !== undefined;
      if (f) {
        gun.moveCrosshair(f.x, f.y);
        serial = f.serial;
      }
    };
  };

  /** Holds fire until a shot at a wanted fish has no unwanted fish in the way. */
  const clearShots = (wanted: (f: FishState) => boolean) => () => {
    const { speed, radius } = TIERS[gun.step];
    gun.auto = false;
    for (const m of onScreen()) {
      if (!wanted(m)) continue;
      const [x, y] = m.ahead(Math.hypot(m.x - CANNON_X, m.y - CANNON_Y) / speed);
      const aim = aimAngle(x, y), cos = Math.cos(aim), sin = Math.sin(aim);
      const reach = Math.hypot(x - CANNON_X, y - CANNON_Y);
      const clear = world.fish.every((f) => {
        if (!f.active || wanted(f)) return true;
        const along = (f.x - CANNON_X) * cos + (f.y - CANNON_Y) * sin;
        const [a, b] = f.species.hit;
        if (along > reach + a + 40) return true;
        const [fx, fy] = f.ahead(Math.max(0, along) / speed);
        const turn = f.angle - aim;
        return Math.abs((fy - CANNON_Y) * cos - (fx - CANNON_X) * sin) > Math.hypot(a * Math.sin(turn), b * Math.cos(turn)) + radius + 4;
      });
      if (!clear || x < 20 || x > WIDTH - 20) continue;
      gun.moveCrosshair(x, y);
      gun.auto = true;
      return;
    }
  };

  switch (player) {
    case 'auto-fire + target lock':
      gun.lock = true;
      return every(3, anywhere);
    case 'auto-fire, no lock':
      return every(2, anywhere);
    case 'aiming by hand':
      // Re-aims at a random fish's current position, a little off and without leading it.
      return every(0.6, () => {
        const fish = onScreen();
        const f = fish[Math.floor(rng() * fish.length)];
        if (f) gun.moveCrosshair(f.x + (rng() - 0.5) * 80, f.y + (rng() - 0.5) * 80);
      });
    case 'lock, minnows only':
      return hunt((fish) => fish.find((f) => f.index === 0));
    case 'lock, worn-out fish only':
      // Leaves the wearing down to the bots, and takes the biggest prize going.
      return hunt((fish) => fish.filter((f) => f.hp === 0).sort((a, b) => b.index - a.index)[0]);
    case 'lock, biggest fish only':
      return hunt((fish) => fish.sort((a, b) => b.index - a.index)[0]);
    case 'minnows only, clear shots only':
      return clearShots((f) => f.index === 0);
    case 'worn-out fish only, clear shots only':
      return clearShots((f) => f.hp === 0);
  }
}
