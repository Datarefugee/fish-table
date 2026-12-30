import { World } from '../src/core';
import { BotDirector } from '../src/seats/bots';
import { SEATS } from '../src/seats/seat';

/**
 * Most bots the game may seat. The return limits are enforced up to here and only
 * reported beyond. Written out on purpose, not derived from SEATS: raising it means
 * settling first how the game should pay with more bots.
 */
export const MAX_BOTS = 4;

const GAMES = 60;
const MINUTES = 30;
const DT = 1 / 10;

/** Throws if the table can ever hold more than MAX_BOTS bots, by its seats or by how bots come and go. */
export function checkBotCap(rng: () => number): void {
  if (SEATS - 1 > MAX_BOTS) throw new Error(`BOT CAP FAILED: ${SEATS} seats leave room for ${SEATS - 1} bots, the most allowed is ${MAX_BOTS}`);
  let most = 0;
  for (let game = 0; game < GAMES; game++) {
    const world = new World({ hit() {}, miss() {} }, rng);
    const seats = Array.from({ length: SEATS }, (_, id) => id).filter((id) => id !== game % SEATS);
    const bots = new BotDirector(world, seats, rng);
    for (let t = 0; t < MINUTES * 60; t += DT) {
      most = Math.max(most, bots.count, world.bots);
      if (most > MAX_BOTS) throw new Error(`BOT CAP FAILED: ${most} bots at the table, the most allowed is ${MAX_BOTS}`);
      bots.update(DT);
    }
  }
  if (most < MAX_BOTS) throw new Error(`BOT CAP CHECK IS TOO SHORT: it never saw a full table, only ${most} bots`);
  console.log(`checked: never more than ${most} bots, over ${GAMES * MINUTES / 60} hours of play`);
}
