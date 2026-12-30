// The game's rules, read from the same files as the game and the simulator.
import { readFileSync } from 'node:fs';

const shared = (name) => JSON.parse(readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8'));

export const BET_STEPS = shared('bet-steps.json');
export const MULTIPLIERS = shared('multipliers.json');
/** Hits to wear each fish down, before the first capture roll. */
export const HP = shared('hp.json');
/** Daily coins: how many, for balances under what, and the hours between them. */
export const DAILY = shared('daily.json');
/** Everything the shop sells, with its price in coins. */
export const COSMETICS = shared('cosmetics.json');
const { tables, typicalBots } = shared('calibration.json');
const atTable = (bots) => tables.find((t) => t.bots === bots).steps;
/** At the usual table. Which one each shot was fired at is not stored. */
export const CALIBRATION = atTable(typicalBots);
/** Capture chance per roll, [bots at the table, 0 to 4][bet step][species]. Sent to the game when a session starts. */
export const ODDS = [0, 1, 2, 3, 4].map((bots) => atTable(bots).map((s) => s.chances));
/** For pages opened before there were bots, which read this instead of ODDS. */
export const CHANCES = ODDS[0];
export const RTP = 0.95;
const SPECIES = Object.keys(MULTIPLIERS);
/**
 * What a capture wins. `wearBets` is the sum of the bets of the hits that wore the fish down. The same sum as
 * `prize` in src/capture.ts, which explains it.
 */
export function prize(species, bet, wearBets) {
  const p = CALIBRATION[BET_STEPS.indexOf(bet)].chances[SPECIES.indexOf(species)];
  const wear = (HP[species] * p) / (HP[species] * p + 1);
  return Math.floor(MULTIPLIERS[species] * ((1 - wear) * bet + wear * (wearBets / HP[species])) + 1e-6);
}
const prizes = Object.values(MULTIPLIERS);
/** Per shot and bet step, in bets: how widely honest results scatter around RTP. */
export const VARIANCE = CALIBRATION.map(({ returnShare }) => RTP * returnShare.reduce((v, h, i) => v + h * prizes[i], 0) - RTP ** 2);
