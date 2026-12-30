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
import { Calibration, captureChances, Odds, ODDS } from '../src/capture';
import { BET_STEPS, RTP, SPECIES, TIERS } from '../src/config';
import { checkBotCap, MAX_BOTS } from './bot-cap';
import { play, Player, PLAYERS, Result, seeded, Table } from './play';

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
const CAP_SEED = 5_000_000;
/** Numbers of bots with their own odds. Beyond MAX_BOTS the return is reported but not held to its limits. */
const COUNTS = calibration.tables.map((t) => t.bots);
const TYPICAL = calibration.typicalBots;
const TABLES: Table[] = [...COUNTS, 'live'];
/** Most the return may differ between 2 and 4 bots. */
const MAX_SPREAD = 0.02;

interface Job { step: number; seed: number; player: Player; odds: Odds; table: Table }

const enforced = (at: Table) => at === 'live' || at <= MAX_BOTS;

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
async function sessions(batches: number, seed: number, player: Player, odds: Odds, table: Table): Promise<Result[][]> {
  const jobs = BET_STEPS.flatMap((_, step) =>
    Array.from({ length: batches }, (_, b) => ({ step, seed: seed + step * 10_000 + b, player, odds, table })));
  const flat = await runAll(jobs);
  return BET_STEPS.map((_, step) => flat.slice(step * batches, (step + 1) * batches));
}

function total(rs: Result[]): Result {
  const add = (key: Exclude<keyof Result, 'shots' | 'spent' | 'seated'>) => SPECIES.map((_, i) => sum(rs.map((r) => r[key][i])));
  return {
    shots: sum(rs.map((r) => r.shots)), spent: sum(rs.map((r) => r.spent)), won: add('won'), wonSquared: add('wonSquared'),
    hits: add('hits'), rolls: add('rolls'), captures: add('captures'), worth: add('worth'),
    worn: add('worn'), wornHits: add('wornHits'), escaped: add('escaped'), taken: add('taken'),
    seated: rs[0].seated.map((_, i) => sum(rs.map((r) => r.seated[i]))),
  };
}

/**
 * Return per coin spent on shots, from the rolls that really happened, each valued at its
 * capture chance x prize. Same mean as counting payouts, without the noise of rare big wins.
 */
const returns = (r: Result) => r.worth.map((v) => v / r.spent);
const rtpOf = (r: Result) => sum(returns(r));
const paidOf = (r: Result) => sum(r.won) / r.spent;

/** Finds the odds for a table with `bots` bots, starting from `norm`. */
async function calibrateTable(bots: number, batches: number, start: number[]): Promise<Calibration[]> {
  // Capture chances change which fish are on screen, which changes the hits. Repeat until settled.
  let previous: Calibration[] = [];
  // Each settled round is an independent estimate of norm; averaging the last few cuts the noise.
  const norms: number[][] = BET_STEPS.map(() => []);
  let found: Calibration[] = start.map((norm) => ({ hitRate: 0, norm, returnShare: [], chances: [] }));
  for (let round = 0; round < ROUNDS; round++) {
    const chances = found.map((f) => captureChances(f.norm));
    const odds: Odds = Array.from({ length: bots + 1 }, () => chances);
    const runs = await sessions(batches, CALIBRATE_SEED + bots * 10_000_000 + round * 100_000, REFERENCE, odds, bots);
    previous = found;
    found = runs.map((rs, step) => {
      const t = total(rs);
      const rtp = rtpOf(t);
      return {
        hitRate: sum(t.hits) / t.shots,
        norm: found[step].norm * (RTP / rtp),
        returnShare: returns(t).map((v) => v / rtp),
        chances: chances[step],
      };
    });
    found.forEach((f, step) => norms[step].push(f.norm));
    const list = (key: 'hitRate' | 'norm') => found.map((f) => f[key].toFixed(4)).join('  ');
    console.log(`calibration, ${bots} bots, round ${round + 1}/${ROUNDS}: P_hit ${list('hitRate')} | norm ${list('norm')}`);
  }
  const moved = found.map((m, i) => Math.abs(m.hitRate - previous[i].hitRate));
  if (!moved.every((d) => d < SETTLED)) {
    throw new Error(`Calibration has not settled with ${bots} bots: hit rate moved ${moved.map((d) => d.toFixed(4)).join(', ')} between rounds ${ROUNDS - 1} and ${ROUNDS} (limit ${SETTLED}). calibration.json was not changed.`);
  }
  return found.map((f, step) => {
    const norm = +(sum(norms[step].slice(-AVERAGED)) / AVERAGED).toFixed(5);
    return { hitRate: +f.hitRate.toFixed(5), norm, returnShare: f.returnShare.map((v) => +v.toFixed(5)), chances: captureChances(norm) };
  });
}

async function calibrate(batches: number): Promise<Odds> {
  const tables: { bots: number; steps: Calibration[] }[] = [];
  let norm = BET_STEPS.map(() => 1.2);
  for (const bots of COUNTS) {
    const steps = await calibrateTable(bots, batches, norm);
    tables.push({ bots, steps });
    norm = steps.map((s) => s.norm);
  }
  writeFileSync('src/calibration.json', JSON.stringify({ typicalBots: TYPICAL, tables }, null, 2) + '\n');
  const odds: number[][][] = [];
  for (const { bots, steps } of tables) odds[bots] = steps.map((s) => s.chances);
  return odds;
}

const pct = (v: number, d = 1) => `${(v * 100).toFixed(d)}%`;

async function main(): Promise<void> {
  const at = process.argv.indexOf('--batches');
  const batches = at > 0 ? Number(process.argv[at + 1]) : 16;
  if (!Number.isInteger(batches) || batches < 2) throw new Error('--batches must be a whole number, 2 or more');
  checkBotCap(seeded(CAP_SEED));
  const stale = calibration.tables.some((t) => t.steps.some((s) => captureChances(s.norm).some((p, i) => Math.abs(p - s.chances[i]) > 1e-9)));
  const calibrating = process.argv.includes('--calibrate');
  if (stale && !calibrating) throw new Error('src/calibration.json does not match the fish settings. Run: npm run calibrate');
  const odds = calibrating ? await calibrate(batches) : ODDS;

  const measure = async (player: Player, seed: number, count: number, at: Table) => (await sessions(count, seed, player, odds, at)).map((rs) => {
    const t = total(rs);
    const rtp = rtpOf(t);
    const each = rs.map(rtpOf);
    const se = Math.sqrt(sum(each.map((v) => (v - sum(each) / count) ** 2)) / (count - 1) / count);
    const hitRate = sum(t.hits) / t.shots;
    const paid = paidOf(t);
    const paidSe = Math.sqrt(sum(t.wonSquared) - sum(t.won) ** 2 / t.shots) / t.spent;
    // The rolls themselves must agree with the chances they were given.
    return { t, rtp, se, hitRate, paid, paidSe, rollsOk: Math.abs(paid - rtp) < 4 * paidSe };
  });
  type Row = Awaited<ReturnType<typeof measure>>[number];
  const failed: string[] = [];
  /** Every style at every table: [table][style] -> one row per bet step. */
  const measured = new Map<Table, Map<Player, Row[]>>();
  for (const [i, at] of TABLES.entries()) {
    const styles = new Map<Player, Row[]>();
    measured.set(at, styles);
    for (const player of Object.keys(PLAYERS) as Player[]) {
      const [seed, count] = player === REFERENCE ? [CHECK_SEED, batches] : [STYLE_SEED, Math.max(2, Math.ceil(batches / 2))];
      styles.set(player, await measure(player, seed + i * 100_000, count, at));
    }
    console.log(`checked: ${where(at)}`);
  }
  const reference = (at: Table) => measured.get(at)!.get(REFERENCE)!;
  const limits = (player: Player): { floor?: number; warnBelow?: number } => PLAYERS[player];
  const onTarget = (r: Row) => Math.abs(r.rtp / RTP - 1) <= TOLERANCE;
  const within = (player: Player, r: Row) => r.rtp >= (limits(player).floor ?? 0) && r.rtp <= CEILING;
  for (const [at, styles] of measured) for (const [player, rows] of styles) rows.forEach((r, step) => {
    const place = `cost ${BET_STEPS[step]}, ${where(at)}, ${player}: ${r.rtp.toFixed(4)}`;
    if (enforced(at) && player === REFERENCE && !onTarget(r)) failed.push(`${place} is off target`);
    if (enforced(at) && !within(player, r)) failed.push(`${place} is outside its limits`);
    if (!r.rollsOk) failed.push(`${place} does not match what the rolls paid, ${r.paid.toFixed(4)}`);
  });
  const spread = reference(2).map((r, step) => r.rtp - reference(4)[step].rtp);
  spread.forEach((d, step) => {
    if (Math.abs(d) > MAX_SPREAD) failed.push(`cost ${BET_STEPS[step]}: 2 and 4 bots are ${(d * 100).toFixed(1)} points apart`);
  });
  const live = reference('live').reduce((all, r) => all.map((v, n) => v + r.t.seated[n]), Array.from({ length: 7 }, () => 0));
  const meanBots = sum(live.map((v, n) => v * n)) / sum(live);

  const names = SPECIES.map((s) => `${s.id} x${s.multiplier}`);
  const rows = reference(TYPICAL);
  const bold = (v: number, ok: boolean) => (ok ? v.toFixed(3) : `**${v.toFixed(3)}**`);
  const report = [
    `The return with the reference style, by number of bots at the table:\n`,
    table(['Bots', ...BET_STEPS.map((b) => `Bet ${b}`)], [
      ...TABLES.map((at) => [at === 'live' ? 'coming and going, as in the game' : at, ...reference(at).map((r) => bold(r.rtp, onTarget(r)))]),
      ['2 minus 4', ...spread.map((d) => bold(d, Math.abs(d) <= MAX_SPREAD))],
    ]),
    `\nBots at the table in the game, by share of the time (average ${meanBots.toFixed(2)}):\n`,
    table([0, 1, 2, 3, 4], [live.slice(0, 5).map((v) => pct(v / sum(live), 0))]),
    `\nEvery style at every table. None may return more than ${CEILING.toFixed(2)} per shot fired; lock styles also have a floor (hit rate in brackets). Enforced with 0 to ${MAX_BOTS} bots, the most the game can seat; more than that is only reported:\n`,
    table(['Style', 'Bots', ...BET_STEPS.map((b) => `Bet ${b}`), 'Floor', 'Result'], (Object.keys(PLAYERS) as Player[]).flatMap((player) => TABLES.map((at) => {
      const { floor, warnBelow } = limits(player);
      const all = measured.get(at)!.get(player)!;
      const low = (r: Row) => r.rtp < (warnBelow ?? 0);
      return [
        player, at === 'live' ? 'as in the game' : at,
        ...all.map((r) => `${bold(r.rtp, within(player, r) && !low(r))} (${pct(r.hitRate, 0)})`),
        floor?.toFixed(2) ?? (warnBelow ? `${warnBelow.toFixed(2)} (report only)` : 'none'),
        !all.every((r) => within(player, r)) ? (enforced(at) ? '**FAIL**' : '**OUTSIDE** (report only)') : all.some(low) ? '**LOW**' : 'PASS',
      ];
    }))),
    '\nCapture chance per roll, once at zero HP:\n',
    table(['Bots', 'Bet', ...names], COUNTS.flatMap((n) => odds[n].map((c, i) => [n, BET_STEPS[i], ...c.map((p) => pct(p, 2))]))),
    `\n**The rest is with ${TYPICAL} bots and the reference style.**\n`,
    table(['Bet', 'Shots/sec', 'RTP per shot fired', 'Std. error', 'RTP per hit', 'Hit rate', 'Shots per capture', 'Paid out by the rolls'],
      rows.map((r, i) => [BET_STEPS[i], TIERS[i].cadence, r.rtp.toFixed(4), r.se.toFixed(4), (r.rtp / r.hitRate).toFixed(4), pct(r.hitRate),
        (r.t.shots / sum(r.t.captures)).toFixed(1), `${r.paid.toFixed(3)} ± ${r.paidSe.toFixed(3)}`])),
    '\nHits to bring a fish to zero HP, measured on every fish that got there:\n',
    table(['Bet', ...names], [
      ['HP', ...SPECIES.map((s) => s.hp)],
      ...rows.map((r, i) => [BET_STEPS[i], ...r.t.wornHits.map((h, s) => (h / r.t.worn[s]).toFixed(2))]),
    ]),
    '\nAverage hits to capture a fish fought to the end (HP + 1 / chance):\n',
    table(['Bet', ...names], odds[TYPICAL].map((c, i) => [BET_STEPS[i], ...c.map((p, s) => (SPECIES[s].hp + 1 / p).toFixed(1))])),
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
  const intro = `The player's own return, target ${RTP} ±${pct(TOLERANCE, 0)} (${(RTP * (1 - TOLERANCE)).toFixed(4)} to ${(RTP * (1 + TOLERANCE)).toFixed(4)}) with 0 to ${MAX_BOTS} bots. ${(batches * BATCH_SHOTS).toLocaleString('en-US')} shots per bet step and table, half that for the other styles.\n\n`;
  writeFileSync('README.md', readme.replace(block, (_, a, b) => `${a}${intro}${report}\n${b}`));

  console.log(`\n${intro}${report}\n`);
  if (failed.length) {
    console.error(`RTP CHECK FAILED:\n  ${failed.join('\n  ')}\nIf you changed fish, cannon, bots or multipliers, run: npm run calibrate`);
    process.exitCode = 1;
  } else {
    console.log('RTP check passed.');
  }
}

const where = (at: Table) => (at === 'live' ? 'bots as in the game' : `${at} bots`);

function table(head: (string | number)[], body: (string | number)[][]): string {
  const line = (cells: (string | number)[]) => `| ${cells.join(' | ')} |`;
  return [line(head), line(head.map(() => '---')), ...body.map(line)].join('\n');
}

if (isMainThread) await main();
else parentPort!.on('message', (j: Job) => parentPort!.postMessage(play(j.step, BATCH_SHOTS, j.seed, j.player, j.odds, j.table)));
