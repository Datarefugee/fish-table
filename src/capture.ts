import calibration from './calibration.json';
import { BET_STEPS, RTP, SPECIES } from './config';

/** What the simulator found for one bet step. */
export interface Calibration {
  /** Fraction of shots fired that hit any fish. */
  hitRate: number;
  /** Scales every species alike so that return per shot fired comes to RTP. */
  norm: number;
  /** Fraction of the return that comes from each species, in SPECIES order. The server's report uses it. */
  returnShare: number[];
  /** captureChances(norm), stored so that the server can hand it to the game. */
  chances: number[];
}

/**
 * Chance that one contact captures a fish already at zero HP, for each species:
 *
 *   r = RTP * rtpBias * norm
 *   p = r / (multiplier - r * HP), clamped at 1
 *
 * A capture takes HP hits plus 1 / p rolls on average, so a fish fought to the
 * end returns multiplier / (HP + 1 / p) = r per hit. `norm` makes up for the
 * shots that earn nothing: misses, and hits on fish that then swim away.
 */
export function captureChances(norm: number): number[] {
  return SPECIES.map((s) => {
    const r = RTP * s.rtpBias * norm;
    const left = s.multiplier - r * s.hp;
    return left > r ? r / left : 1;
  });
}

/** Capture chances for each number of bots at the table: ODDS[bots][betStep][speciesIndex]. */
export type Odds = readonly (readonly (readonly number[])[])[];

/** What the simulator found, by number of bots at the table. Regenerate with `npm run calibrate`. */
export const CALIBRATIONS: readonly Calibration[][] = calibration.tables.reduce<Calibration[][]>((all, t) => {
  all[t.bots] = t.steps;
  return all;
}, []);
export const ODDS: Odds = CALIBRATIONS.map((steps) => steps.map((s) => s.chances));

/** Part of a fight that is wear, for each bet step and species: HP hits out of HP + 1 / chance. With the usual number of bots. */
const WEAR_SHARE = CALIBRATIONS[calibration.typicalBots].map((s) => s.chances.map((p, i) => (SPECIES[i].hp * p) / (SPECIES[i].hp * p + 1)));

/**
 * What a capture wins, in coins. `step` is the bet of the roll that made it, `wearBets` the sum of the bets of the
 * hits that wore the fish down. Each counts for its part of the fight, so that no order of cheap and dear shots pays
 * better than another. At one bet all along it is exactly bet x multiplier. server/rules.js has the same sum.
 */
export function prize(index: number, step: number, wearBets: number): number {
  const { hp, multiplier } = SPECIES[index];
  const wear = WEAR_SHARE[step][index];
  // Rounded down, so that no mix gains by it. The small part takes care of 14.999999.
  return Math.floor(multiplier * ((1 - wear) * BET_STEPS[step] + wear * (wearBets / hp)) + 1e-6);
}
