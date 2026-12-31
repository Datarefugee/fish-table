import { Cosmetic, COSMETICS, Kind, Wardrobe } from '../cosmetics';
import type { Rng } from '../core';
import type { Seat } from './seat';

/** Seconds from one remark to the next, counted only while there is something to remark on. */
const EVERY = [240, 600] as const;

const LINES: Record<Kind, readonly string[]> = {
  skin: ['nice cannon', 'ok that cannon looks good', 'love the cannon', 'that cannon tho'],
  trail: ['that trail is clean', 'those shots look so good', 'nice trail', 'ooh the trail'],
  name: ['nice name colour', 'that name colour tho'],
};
const HOLO_LINES: Partial<Record<Kind, readonly string[]>> = {
  skin: ['is that a kraken cannon??', 'that cannon is unreal', 'nice cannon'],
  trail: ['kraken shots!!', 'that trail is clean', 'whoa those shots'],
};

/**
 * Now and then a bot says something about what the player wears. Apart from bots.ts and with its own
 * dice, so that the bots the odds were calibrated on play exactly as before.
 */
export class Remarks {
  private wait: number;

  constructor(private readonly say: (seat: Seat, line: string) => void, private readonly rng: Rng = Math.random) {
    this.wait = this.next();
  }

  update(dt: number, { worn }: Wardrobe, bots: readonly Seat[]): void {
    const items = COSMETICS.filter((c) => worn[c.kind] === c.id);
    if (!items.length || !bots.length || (this.wait -= dt) > 0) return;
    this.wait = this.next();
    const item = this.pick<Cosmetic>(items);
    this.say(this.pick(bots), this.pick((item.finish === 'holo' && HOLO_LINES[item.kind]) || LINES[item.kind]));
  }

  private next(): number {
    return EVERY[0] + (EVERY[1] - EVERY[0]) * this.rng();
  }

  private pick<T>(from: readonly T[]): T {
    return from[Math.floor(this.rng() * from.length)];
  }
}
