import calibration from './calibration.json';
import { RTP, SPECIES } from './config';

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
