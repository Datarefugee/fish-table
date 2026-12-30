// The game's rules, read from the same files as the game and the simulator.
import { readFileSync } from 'node:fs';

const shared = (name) => JSON.parse(readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8'));

export const BET_STEPS = shared('bet-steps.json');
export const MULTIPLIERS = shared('multipliers.json');
/** Daily coins: how many, for balances under what, and the hours between them. */
export const DAILY = shared('daily.json');
export const CALIBRATION = shared('calibration.json').steps;
/** Capture chance per roll, [bet step][species]. Sent to the game when a session starts. */
export const CHANCES = CALIBRATION.map((s) => s.chances);
export const RTP = 0.95;
