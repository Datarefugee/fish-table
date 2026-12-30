/**
 * RTP simulator.
 *   npm run sim        checks the committed calibration, writes README, exits 1 on failure (part of `npm run build`)
 *   npm run calibrate  re-measures P_hit and hit shares, writes src/calibration.json, then checks as above
 *   ... -- --batches N  longer run
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';
import { CAPTURE_CHANCES, captureChances, Measured } from '../src/capture';
import { BET_STEPS, RTP, SPECIES, TIERS } from '../src/config';
import { play, Player, PLAYERS, Result } from './play';

const TOLERANCE = 0.01; // relative: 0.9405 to 0.9595
const BATCH_SHOTS = 40_000;
const REFERENCE: Player = 'auto-fire + target lock';
/** Going only for minnows, the most generously biased fish: from the usual lower bound up to this ceiling. */
const CEILING_PLAYER: Player = 'lock, minnows only';
const CEILING = 0.98;
const FLOOR = RTP * (1 - TOLERANCE);
const ROUNDS = 5;
/** Largest hit-rate change allowed between the last two calibration rounds. */
const SETTLED = 0.005;
// Calibration and checking use different random numbers, so the check is independent.
const CALIBRATE_SEED = 1_000_000;
const CHECK_SEED = 2_000_000;
const STYLE_SEED = 3_000_000;
const CEILING_SEED = 4_000_000;

interface Job { step: number; seed: number; player: Player; chances: number[][] }

const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);

async function runAll(jobs: Job[]): Promise<Result[]> {
  const results: Result[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(availableParallelism(), jobs.length) }, () => new Promise<void>((resolve, reject) => {
    const file = fileURLToPath(import.meta.url);
    const worker = new Worker(file);
    let current = -1;
    const give = () => {
      if (next >= jobs.length) {
        void worker.terminate();
        resolve();
        return;
      }
      current = next++;
      worker.postMessage(jobs[current]);
    };
    worker.on('message', (r: Result) => {
      results[current] = r;
      give();
    });
    worker.on('error', reject);
    give();
  })));
  return results;
}

/** `batches` independent sessions for every bet step. */
async function sessions(batches: number, seed: number, player: Player, chances: number[][]): Promise<Result[][]> {
  const jobs = BET_STEPS.flatMap((_, step) =>
    Array.from({ length: batches }, (_, b) => ({ step, seed: seed + step * 10_000 + b, player, chances })));
  const flat = await runAll(jobs);
  return BET_STEPS.map((_, step) => flat.slice(step * batches, (step + 1) * batches));
}

const total = (rs: Result[]): Result => ({
  shots: sum(rs.map((r) => r.shots)),
  hits: SPECIES.map((_, i) => sum(rs.map((r) => r.hits[i]))),
  captures: SPECIES.map((_, i) => sum(rs.map((r) => r.captures[i]))),
});

/**
 * Return per shot fired, from the hits that really happened, each valued at its
 * capture chance x multiplier. Same mean as counting payouts, without the noise of rare 150x wins.
 */
const rtpOf = (r: Result, chance: readonly number[]) => sum(r.hits.map((h, i) => h * chance[i] * SPECIES[i].multiplier)) / r.shots;
const paidOf = (r: Result) => sum(r.captures.map((c, i) => c * SPECIES[i].multiplier)) / r.shots;

async function calibrate(batches: number): Promise<number[][]> {
  // Captures change which fish are on screen, which changes the hits. Repeat until settled.
  let previous: Measured[] = [];
  let measured: Measured[] = BET_STEPS.map(() => ({ hitRate: 0.95, hitShare: SPECIES.map((s) => s.weight / 100) }));
  for (let round = 0; round < ROUNDS; round++) {
    const runs = await sessions(batches, CALIBRATE_SEED + round * 100_000, REFERENCE, measured.map(captureChances));
    previous = measured;
    measured = runs.map((rs) => {
      const t = total(rs);
      const hits = sum(t.hits);
      return { hitRate: hits / t.shots, hitShare: t.hits.map((h) => h / hits) };
    });
    console.log(`calibration round ${round + 1}/${ROUNDS}: P_hit ${measured.map((m) => m.hitRate.toFixed(4)).join('  ')}`);
  }
  const moved = measured.map((m, i) => Math.abs(m.hitRate - previous[i].hitRate));
  if (!moved.every((d) => d < SETTLED)) {
    throw new Error(`Calibration has not settled: hit rate moved ${moved.map((d) => d.toFixed(4)).join(', ')} between rounds ${ROUNDS - 1} and ${ROUNDS} (limit ${SETTLED}). calibration.json was not changed.`);
  }
  const steps = measured.map((m) => ({ hitRate: +m.hitRate.toFixed(5), hitShare: m.hitShare.map((h) => +h.toFixed(5)) }));
  writeFileSync('src/calibration.json', JSON.stringify({ steps }, null, 2) + '\n');
  return steps.map(captureChances);
}

async function main(): Promise<void> {
  const at = process.argv.indexOf('--batches');
  const batches = at > 0 ? Number(process.argv[at + 1]) : 16;
  if (!Number.isInteger(batches) || batches < 2) throw new Error('--batches must be a whole number, 2 or more');
  const chances = process.argv.includes('--calibrate') ? await calibrate(batches) : CAPTURE_CHANCES.map((c) => [...c]);

  const measure = async (player: Player, seed: number) => (await sessions(batches, seed, player, chances)).map((rs, step) => {
    const t = total(rs);
    const rtp = rtpOf(t, chances[step]);
    const each = rs.map((r) => rtpOf(r, chances[step]));
    const se = Math.sqrt(sum(each.map((v) => (v - sum(each) / batches) ** 2)) / (batches - 1) / batches);
    const hitRate = sum(t.hits) / t.shots;
    const paid = paidOf(t);
    const paidSe = Math.sqrt(sum(t.captures.map((c, i) => c * SPECIES[i].multiplier ** 2)) / t.shots - paid ** 2) / Math.sqrt(t.shots);
    // The rolls themselves must agree with the chances they were given.
    return { t, rtp, se, hitRate, paid, paidSe, rollsOk: Math.abs(paid - rtp) < 4 * paidSe };
  });
  const rows = (await measure(REFERENCE, CHECK_SEED)).map((r) => ({ ...r, pass: Math.abs(r.rtp / RTP - 1) <= TOLERANCE && r.rollsOk }));
  const ceiling = (await measure(CEILING_PLAYER, CEILING_SEED)).map((r) => ({ ...r, pass: r.rtp >= FLOOR && r.rtp <= CEILING && r.rollsOk }));

  const styles: string[][] = [];
  for (const player of Object.keys(PLAYERS) as Player[]) {
    if (player === REFERENCE || player === CEILING_PLAYER) continue;
    const rs = await sessions(4, STYLE_SEED, player, chances);
    styles.push([player, ...rs.map((r, step) => rtpOf(total(r), chances[step]).toFixed(3))]);
  }

  const pct = (v: number, d = 1) => `${(v * 100).toFixed(d)}%`;
  const names = SPECIES.map((s) => `${s.id} x${s.multiplier}`);
  const report = [
    table(['Bet', 'Shots/sec', 'RTP per shot fired', 'Std. error', 'RTP per hit', 'Hit rate', 'Shots per capture', 'Paid out by the rolls', 'Result'],
      rows.map((r, i) => [BET_STEPS[i], TIERS[i].cadence, `**${r.rtp.toFixed(4)}**`, r.se.toFixed(4), (r.rtp / r.hitRate).toFixed(4), pct(r.hitRate),
        (r.t.shots / sum(r.t.captures)).toFixed(1), `${r.paid.toFixed(3)} ± ${r.paidSe.toFixed(3)}`, r.pass ? 'PASS' : '**FAIL**'])),
    `\n"${CEILING_PLAYER}" must return between ${FLOOR.toFixed(4)} and ${CEILING}:\n`,
    table(['Bet', 'RTP per shot fired', 'Std. error', 'Hit rate', 'Allowed', 'Paid out by the rolls', 'Result'],
      ceiling.map((r, i) => [BET_STEPS[i], `**${r.rtp.toFixed(4)}**`, r.se.toFixed(4), pct(r.hitRate), `${FLOOR.toFixed(4)} to ${CEILING}`, `${r.paid.toFixed(3)} ± ${r.paidSe.toFixed(3)}`, r.pass ? 'PASS' : '**FAIL**'])),
    '\nCapture rate per hit:\n',
    table(['Bet', ...names], rows.map((r, i) => [BET_STEPS[i], ...r.t.captures.map((c, s) => pct(c / r.t.hits[s], 2))])),
    '\nMean shots to capture (misses included):\n',
    table(['Bet', ...names], rows.map((r, i) => [BET_STEPS[i], ...r.t.captures.map((c, s) => (r.t.hits[s] / c / r.hitRate).toFixed(1))])),
    '\nRTP per shot fired for other ways of playing (information only, not part of the check):\n',
    table(['Style', ...BET_STEPS.map((b) => `Bet ${b}`)], styles),
  ].join('\n');

  const readme = readFileSync('README.md', 'utf8');
  const block = /(<!-- sim:start -->\n)[\s\S]*(<!-- sim:end -->)/;
  if (!block.test(readme)) throw new Error('README.md is missing its sim:start / sim:end markers');
  const intro = `Target ${RTP} ±${pct(TOLERANCE, 0)} (${(RTP * (1 - TOLERANCE)).toFixed(4)} to ${(RTP * (1 + TOLERANCE)).toFixed(4)}). ${(batches * BATCH_SHOTS).toLocaleString('en-US')} shots per bet step.\n\n`;
  writeFileSync('README.md', readme.replace(block, (_, a, b) => `${a}${intro}${report}\n${b}`));

  console.log(`\n${intro}${report}\n`);
  const failures = (player: Player, checked: { pass: boolean }[]) => checked.flatMap((r, i) => (r.pass ? [] : [`bet ${BET_STEPS[i]} (${player})`]));
  const failed = [...failures(REFERENCE, rows), ...failures(CEILING_PLAYER, ceiling)];
  if (failed.length) {
    console.error(`RTP CHECK FAILED: ${failed.join(', ')}. If you changed fish, cannon or multipliers, run: npm run calibrate`);
    process.exitCode = 1;
  } else {
    console.log('RTP check passed.');
  }
}

function table(head: (string | number)[], body: (string | number)[][]): string {
  const line = (cells: (string | number)[]) => `| ${cells.join(' | ')} |`;
  return [line(head), line(head.map(() => '---')), ...body.map(line)].join('\n');
}

if (isMainThread) await main();
else parentPort!.on('message', (j: Job) => parentPort!.postMessage(play(j.step, BATCH_SHOTS, j.seed, j.player, j.chances)));
