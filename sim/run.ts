/**
 * RTP simulator.
 *   npm run sim        checks the committed calibration, writes README, exits 1 on failure (part of `npm run build`)
 *   npm run calibrate  finds the norm that brings each bet step to RTP, writes src/calibration.json, then checks as above
 *   ... -- --batches N  longer run
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, Worker } from 'node:worker_threads';
import calibration from '../src/calibration.json';
import { Calibration, CAPTURE_CHANCES, captureChances } from '../src/capture';
import { BET_STEPS, RTP, SPECIES, TIERS } from '../src/config';
import { MEAN_BOTS } from '../src/seats/seat';
import { play, Player, PLAYERS, Result, Table } from './play';

const TOLERANCE = 0.01; // relative: 0.9405 to 0.9595
const BATCH_SHOTS = 40_000;
const REFERENCE: Player = 'auto-fire + target lock';
/** No style in PLAYERS may return more than this per shot fired, at any bet. */
const CEILING = 1;
const ROUNDS = 5;
/** How many of the last rounds `norm` is averaged over. */
const AVERAGED = 3;
/** Largest hit-rate change allowed between the last two calibration rounds. */
const SETTLED = 0.005;
// Calibration and checking use different random numbers, so the check is independent.
const CALIBRATE_SEED = 1_000_000;
const CHECK_SEED = 2_000_000;
const STYLE_SEED = 3_000_000;
const SENSITIVITY_SEED = 4_000_000;
/** The return is also reported at these tables, on odds calibrated for MEAN_BOTS. */
const TABLES: Table[] = [0, 1, 2, MEAN_BOTS, 4, 6, 'live'];
/** Most the return may differ between 2 and 4 bots, which are both ordinary tables. */
const MAX_SPREAD = 0.02;

interface Job { step: number; seed: number; player: Player; chances: number[][]; table: Table }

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
async function sessions(batches: number, seed: number, player: Player, chances: number[][], table: Table = MEAN_BOTS): Promise<Result[][]> {
  const jobs = BET_STEPS.flatMap((_, step) =>
    Array.from({ length: batches }, (_, b) => ({ step, seed: seed + step * 10_000 + b, player, chances, table })));
  const flat = await runAll(jobs);
  return BET_STEPS.map((_, step) => flat.slice(step * batches, (step + 1) * batches));
}

function total(rs: Result[]): Result {
  const add = (key: Exclude<keyof Result, 'shots' | 'seated'>) => SPECIES.map((_, i) => sum(rs.map((r) => r[key][i])));
  return {
    shots: sum(rs.map((r) => r.shots)),
    hits: add('hits'), rolls: add('rolls'), captures: add('captures'),
    worn: add('worn'), wornHits: add('wornHits'), escaped: add('escaped'), taken: add('taken'),
    seated: rs[0].seated.map((_, i) => sum(rs.map((r) => r.seated[i]))),
  };
}

/**
 * Return per shot fired, from the rolls that really happened, each valued at its
 * capture chance x multiplier. Same mean as counting payouts, without the noise of rare 75x wins.
 */
const returns = (r: Result, chance: readonly number[]) => r.rolls.map((n, i) => (n * chance[i] * SPECIES[i].multiplier) / r.shots);
const rtpOf = (r: Result, chance: readonly number[]) => sum(returns(r, chance));
const paidOf = (r: Result) => sum(r.captures.map((c, i) => c * SPECIES[i].multiplier)) / r.shots;

async function calibrate(batches: number): Promise<number[][]> {
  // Capture chances change which fish are on screen, which changes the hits. Repeat until settled.
  let previous: Calibration[] = [];
  // Each settled round is an independent estimate of norm; averaging the last few cuts the noise.
  const norms: number[][] = BET_STEPS.map(() => []);
  let found: Calibration[] = BET_STEPS.map(() => ({ hitRate: 0, norm: 1, returnShare: [], chances: [] }));
  for (let round = 0; round < ROUNDS; round++) {
    const chances = found.map((f) => captureChances(f.norm));
    const runs = await sessions(batches, CALIBRATE_SEED + round * 100_000, REFERENCE, chances);
    previous = found;
    found = runs.map((rs, step) => {
      const t = total(rs);
      const rtp = rtpOf(t, chances[step]);
      return {
        hitRate: sum(t.hits) / t.shots,
        norm: found[step].norm * (RTP / rtp),
        returnShare: returns(t, chances[step]).map((v) => v / rtp),
        chances: chances[step],
      };
    });
    found.forEach((f, step) => norms[step].push(f.norm));
    const list = (key: 'hitRate' | 'norm') => found.map((f) => f[key].toFixed(4)).join('  ');
    console.log(`calibration round ${round + 1}/${ROUNDS}: P_hit ${list('hitRate')} | norm ${list('norm')}`);
  }
  const moved = found.map((m, i) => Math.abs(m.hitRate - previous[i].hitRate));
  if (!moved.every((d) => d < SETTLED)) {
    throw new Error(`Calibration has not settled: hit rate moved ${moved.map((d) => d.toFixed(4)).join(', ')} between rounds ${ROUNDS - 1} and ${ROUNDS} (limit ${SETTLED}). calibration.json was not changed.`);
  }
  const steps = found.map((f, step) => {
    const norm = +(sum(norms[step].slice(-AVERAGED)) / AVERAGED).toFixed(5);
    return { hitRate: +f.hitRate.toFixed(5), norm, returnShare: f.returnShare.map((v) => +v.toFixed(5)), chances: captureChances(norm) };
  });
  writeFileSync('src/calibration.json', JSON.stringify({ steps }, null, 2) + '\n');
  return steps.map((s) => s.chances);
}

const pct = (v: number, d = 1) => `${(v * 100).toFixed(d)}%`;

async function main(): Promise<void> {
  const at = process.argv.indexOf('--batches');
  const batches = at > 0 ? Number(process.argv[at + 1]) : 16;
  if (!Number.isInteger(batches) || batches < 2) throw new Error('--batches must be a whole number, 2 or more');
  const stale = calibration.steps.some((s) => captureChances(s.norm).some((p, i) => Math.abs(p - s.chances[i]) > 1e-9));
  if (stale && !process.argv.includes('--calibrate')) throw new Error('src/calibration.json does not match the fish settings. Run: npm run calibrate');
  const chances = process.argv.includes('--calibrate') ? await calibrate(batches) : CAPTURE_CHANCES.map((c) => [...c]);

  const measure = async (player: Player, seed: number, count: number, at: Table = MEAN_BOTS) => (await sessions(count, seed, player, chances, at)).map((rs, step) => {
    const t = total(rs);
    const rtp = rtpOf(t, chances[step]);
    const each = rs.map((r) => rtpOf(r, chances[step]));
    const se = Math.sqrt(sum(each.map((v) => (v - sum(each) / count) ** 2)) / (count - 1) / count);
    const hitRate = sum(t.hits) / t.shots;
    const paid = paidOf(t);
    const paidSe = Math.sqrt(sum(t.captures.map((c, i) => c * SPECIES[i].multiplier ** 2)) / t.shots - paid ** 2) / Math.sqrt(t.shots);
    // The rolls themselves must agree with the chances they were given.
    return { t, rtp, se, hitRate, paid, paidSe, rollsOk: Math.abs(paid - rtp) < 4 * paidSe };
  });
  const rows = (await measure(REFERENCE, CHECK_SEED, batches)).map((r) => ({ ...r, pass: Math.abs(r.rtp / RTP - 1) <= TOLERANCE && r.rollsOk }));
  const styles: { player: Player; limits: { floor?: number; warnBelow?: number }; rows: ((typeof rows)[number] & { low: boolean })[] }[] = [];
  for (const player of Object.keys(PLAYERS) as Player[]) {
    const measured = player === REFERENCE ? rows : await measure(player, STYLE_SEED, Math.max(2, Math.ceil(batches / 2)));
    const limits: { floor?: number; warnBelow?: number } = PLAYERS[player];
    styles.push({
      player,
      limits,
      rows: measured.map((r) => ({
        ...r,
        pass: r.rtp >= (limits.floor ?? 0) && r.rtp <= CEILING && r.rollsOk,
        low: r.rtp < (limits.warnBelow ?? 0),
      })),
    });
  }

  const byBots: Awaited<ReturnType<typeof measure>>[] = [];
  for (const [i, at] of TABLES.entries()) byBots.push(at === MEAN_BOTS ? rows : await measure(REFERENCE, SENSITIVITY_SEED + i * 100_000, Math.max(2, Math.ceil(batches / 2)), at));
  const spread = byBots[TABLES.indexOf(2)].map((r, step) => r.rtp - byBots[TABLES.indexOf(4)][step].rtp);
  const live = byBots[TABLES.indexOf('live')].reduce((all, r) => all.map((v, n) => v + r.t.seated[n]), Array.from({ length: 7 }, () => 0));
  const meanBots = sum(live.map((v, n) => v * n)) / sum(live);

  const inGame = (at: Table) => at === 'live' || at <= 4;

  const names = SPECIES.map((s) => `${s.id} x${s.multiplier}`);
  const report = [
    table(['Bet', 'Shots/sec', 'RTP per shot fired', 'Std. error', 'RTP per hit', 'Hit rate', 'Shots per capture', 'Paid out by the rolls', 'Result'],
      rows.map((r, i) => [BET_STEPS[i], TIERS[i].cadence, `**${r.rtp.toFixed(4)}**`, r.se.toFixed(4), (r.rtp / r.hitRate).toFixed(4), pct(r.hitRate),
        (r.t.shots / sum(r.t.captures)).toFixed(1), `${r.paid.toFixed(3)} ± ${r.paidSe.toFixed(3)}`, r.pass ? 'PASS' : '**FAIL**'])),
    `\nNo way of playing may return more than ${CEILING.toFixed(2)} per shot fired. Lock styles also have a floor (hit rate in brackets):\n`,
    table(['Style', ...BET_STEPS.map((b) => `Bet ${b}`), 'Floor', 'Result'], styles.map((s) => [
      s.player,
      ...s.rows.map((r) => (r.pass && !r.low ? `${r.rtp.toFixed(3)} (${pct(r.hitRate, 0)})` : `**${r.rtp.toFixed(3)}** (${pct(r.hitRate, 0)})`)),
      s.limits.floor?.toFixed(2) ?? (s.limits.warnBelow ? `${s.limits.warnBelow.toFixed(2)} (report only)` : 'none'),
      !s.rows.every((r) => r.pass) ? '**FAIL**' : s.rows.some((r) => r.low) ? '**LOW**' : 'PASS',
    ])),
    `\nThe reference player's return by number of bots, on the same odds. 2 and 4 bots must be within ${MAX_SPREAD * 100} points, and a table the game can have (0 to 4) may not return more than ${CEILING.toFixed(2)}:\n`,
    table(['Bots', ...BET_STEPS.map((b) => `Bet ${b}`)], [
      ...byBots.map((r, i) => [
        TABLES[i] === MEAN_BOTS ? `**${MEAN_BOTS}** (calibrated)` : TABLES[i] === 'live' ? 'as in the game' : TABLES[i],
        ...r.map((v) => (inGame(TABLES[i]) && v.rtp > CEILING ? `**${v.rtp.toFixed(3)}**` : v.rtp.toFixed(3)))]),
      ['2 minus 4', ...spread.map((d) => (Math.abs(d) > MAX_SPREAD ? `**${d.toFixed(3)}**` : d.toFixed(3)))],
    ]),
    `\nBots at the table in the game, by share of the time (average ${meanBots.toFixed(2)}):\n`,
    table([0, 1, 2, 3, 4], [live.slice(0, 5).map((v) => pct(v / sum(live), 0))]),
    '\nHits to bring a fish to zero HP, measured on every fish that got there:\n',
    table(['Bet', ...names], [
      ['HP', ...SPECIES.map((s) => s.hp)],
      ...rows.map((r, i) => [BET_STEPS[i], ...r.t.wornHits.map((h, s) => (h / r.t.worn[s]).toFixed(2))]),
    ]),
    '\nCapture chance per roll, once at zero HP:\n',
    table(['Bet', ...names], chances.map((c, i) => [BET_STEPS[i], ...c.map((p) => pct(p, 2))])),
    '\nAverage hits to capture a fish fought to the end (HP + 1 / chance):\n',
    table(['Bet', ...names], chances.map((c, i) => [BET_STEPS[i], ...c.map((p, s) => (SPECIES[s].hp + 1 / p).toFixed(1))])),
    '\nShots spent per capture, counting misses and fish that got away:\n',
    table(['Bet', ...names], rows.map((r, i) => [BET_STEPS[i], ...r.t.captures.map((c, s) => (r.t.hits[s] / c / r.hitRate).toFixed(1))])),
    '\nEscape rate: of the fish that took at least one hit, how many left the screen uncaptured:\n',
    table(['Bet', ...names], rows.map((r, i) => [BET_STEPS[i], ...r.t.escaped.map((e, s) => pct(e / (e + r.t.captures[s] + r.t.taken[s])))])),
    '\nTaken by a bot: of the fish the player hit at least once, how many a bot caught:\n',
    table(['Bet', ...names], rows.map((r, i) => [BET_STEPS[i], ...r.t.taken.map((n, s) => pct(n / (n + r.t.captures[s] + r.t.escaped[s])))])),
  ].join('\n');

  const readme = readFileSync('README.md', 'utf8');
  const block = /(<!-- sim:start -->\n)[\s\S]*(<!-- sim:end -->)/;
  if (!block.test(readme)) throw new Error('README.md is missing its sim:start / sim:end markers');
  const intro = `Measured on the human seat, at a table with ${MEAN_BOTS} bots. Target ${RTP} ±${pct(TOLERANCE, 0)} (${(RTP * (1 - TOLERANCE)).toFixed(4)} to ${(RTP * (1 + TOLERANCE)).toFixed(4)}). ${(batches * BATCH_SHOTS).toLocaleString('en-US')} shots per bet step.\n\n`;
  writeFileSync('README.md', readme.replace(block, (_, a, b) => `${a}${intro}${report}\n${b}`));

  console.log(`\n${intro}${report}\n`);
  const failures = (player: Player, checked: { pass: boolean }[]) => checked.flatMap((r, i) => (r.pass ? [] : [`bet ${BET_STEPS[i]} (${player})`]));
  const failed = [...failures(REFERENCE, rows), ...styles.flatMap((s) => failures(s.player, s.rows).map((f) => `${f} outside its limits`)),
    ...byBots.flatMap((r, i) => (inGame(TABLES[i]) ? r.flatMap((v, step) => (v.rtp > CEILING ? [`bet ${BET_STEPS[step]} with ${TABLES[i]} bots over ${CEILING.toFixed(2)}`] : [])) : [])),
    ...spread.flatMap((d, step) => (Math.abs(d) > MAX_SPREAD ? [`bet ${BET_STEPS[step]} 2 against 4 bots`] : []))];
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
else parentPort!.on('message', (j: Job) => parentPort!.postMessage(play(j.step, BATCH_SHOTS, j.seed, j.player, j.chances, j.table)));
