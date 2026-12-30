import calibration from './calibration.json';
import { RTP, SPECIES } from './config';

/** What the simulator measured for one bet step. */
export interface Measured {
  /** Fraction of shots fired that hit any fish. */
  hitRate: number;
  /** Fraction of those hits landing on each species, in SPECIES order. */
  hitShare: number[];
}

/**
 * Capture probability per hit, for each species:
 *
 *   p = RTP * rtpBias * norm / (P_hit * multiplier), clamped at 1
 *
 * `norm` makes the bias average 1 over the fish that shots actually hit, so
 * return per shot fired is RTP overall. (Spawn weights would be wrong here:
 * large fish take far more hits than their share of spawns.)
 */
export function captureChances({ hitRate, hitShare }: Measured): number[] {
  const norm = 1 / SPECIES.reduce((sum, s, i) => sum + hitShare[i] * s.rtpBias, 0);
  return SPECIES.map((s) => Math.min(1, (RTP * s.rtpBias * norm) / (hitRate * s.multiplier)));
}

/** CAPTURE_CHANCES[betStep][speciesIndex]. Regenerate with `npm run calibrate`. */
export const CAPTURE_CHANCES: readonly number[][] = calibration.steps.map(captureChances);
