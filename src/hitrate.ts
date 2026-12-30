import { CALIBRATIONS } from './capture';
import { BET_STEPS } from './config';

const LOG_INTERVAL = 60; // seconds
/** Points (0.02 = 2 percentage points) the live rate may differ from the calibrated one. */
const MAX_DRIFT = 0.02;
/** Below this, ordinary luck alone can exceed MAX_DRIFT. */
const MIN_SHOTS = 500;

/**
 * Compares the hit rate in real play with the P_hit the capture odds were built on.
 * A shot counts once it has hit something or run out of bounces, exactly as in the
 * simulator; counting shots still in flight would make the live rate look too low.
 */
export class HitRateMonitor {
  private readonly shots = BET_STEPS.map(() => 0);
  private readonly hits = BET_STEPS.map(() => 0);
  /** Hits the calibration would expect from the same shots, given the bots at the table each time. */
  private readonly expected = BET_STEPS.map(() => 0);
  private elapsed = 0;

  record(step: number, hit: boolean, bots: number): void {
    this.shots[step]++;
    this.expected[step] += CALIBRATIONS[bots][step].hitRate;
    if (hit) this.hits[step]++;
  }

  update(dt: number): void {
    this.elapsed += dt;
    if (this.elapsed < LOG_INTERVAL) return;
    this.elapsed -= LOG_INTERVAL;
    this.shots.forEach((n, step) => {
      if (!n) return;
      const line = `[hit rate] ${this.describe(step)}`;
      if (this.drifted(step)) console.warn(`${line} - more than ${MAX_DRIFT * 100} points from calibration.json`);
      else console.log(line);
    });
  }

  /** One line per bet step, for the debug HUD. */
  summary(): string {
    return BET_STEPS.map((_, step) => `${this.drifted(step) ? '! ' : ''}${this.describe(step)}`).join('\n');
  }

  private drifted(step: number): boolean {
    const n = this.shots[step];
    return n >= MIN_SHOTS && Math.abs(this.hits[step] - this.expected[step]) / n > MAX_DRIFT;
  }

  private describe(step: number): string {
    const n = this.shots[step];
    const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
    const live = n ? pct(this.hits[step] / n) : '-';
    return `cost per shot ${BET_STEPS[step]}: live ${live}, calibrated ${n ? pct(this.expected[step] / n) : '-'}, ${this.hits[step]}/${n} shots`;
  }
}
