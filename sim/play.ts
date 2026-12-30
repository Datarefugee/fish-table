import { FishState, Gunner, Rng, World } from '../src/core';
import { HEIGHT, SPECIES, WIDTH } from '../src/config';

const DT = 1 / 60;
const WARMUP = 60; // simulated seconds before counting

export const PLAYERS = {
  'auto-fire + target lock': true,
  'auto-fire, no lock': true,
  'aiming by hand': true,
  'lock, minnows only': true,
  'lock, biggest fish only': true,
};
export type Player = keyof typeof PLAYERS;

export interface Result {
  shots: number;
  hits: number[];
  captures: number[];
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
export function play(step: number, shots: number, seed: number, player: Player, chances?: number[][]): Result {
  const rng = seeded(seed);
  const out: Result = { shots: 0, hits: SPECIES.map(() => 0), captures: SPECIES.map(() => 0) };
  let counting = false;
  const world = new World({
    hit(_shot, fish, captured) {
      if (!counting) return;
      out.shots++;
      out.hits[fish.index]++;
      if (captured) out.captures[fish.index]++;
    },
    miss() {
      if (counting) out.shots++;
    },
  }, rng, chances);

  const gun = new Gunner(world);
  gun.step = step;
  gun.auto = true;
  const steer = controls(gun, world, rng, player);

  for (let frame = 0; out.shots < shots; frame++) {
    counting = frame * DT >= WARMUP;
    // Same order as GameScene.update().
    world.testAllPairs();
    world.update(DT);
    steer();
    if (gun.update(DT) && world.fire(step, gun.angle)) gun.fired();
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
    case 'lock, biggest fish only':
      return hunt((fish) => fish.sort((a, b) => b.index - a.index)[0]);
  }
}
