import { BET_STEPS, STARTING_BALANCE } from './config';

const KEY = 'fish-cannon.balance';

function load(): number {
  try {
    const raw = localStorage.getItem(KEY);
    const value = Number(raw);
    if (raw !== null && raw !== '' && Number.isSafeInteger(value) && value >= 0) return value;
  } catch {
    // Storage blocked (e.g. private mode): play on with an unsaved balance.
  }
  return STARTING_BALANCE;
}

/** Local balance and selected bet. All amounts are whole numbers. */
export class Wallet {
  shotsFired = 0;
  private amount = load();
  private index = 0;

  constructor() {
    this.save();
  }

  get balance(): number {
    return this.amount;
  }

  /** Index of the current bet, which is also the cannon tier. */
  get step(): number {
    return this.index;
  }

  get bet(): number {
    return BET_STEPS[this.index];
  }

  get canAfford(): boolean {
    return this.amount >= this.bet;
  }

  canStep(by: 1 | -1): boolean {
    return BET_STEPS[this.index + by] !== undefined;
  }

  stepBet(by: 1 | -1): void {
    if (this.canStep(by)) this.index += by;
  }

  /** Debits the current bet for one shot. Callers check `canAfford` first. */
  payForShot(): number {
    this.amount -= this.bet;
    this.shotsFired++;
    this.save();
    return this.bet;
  }

  credit(win: number): void {
    this.amount += win;
    this.save();
  }

  private save(): void {
    try {
      localStorage.setItem(KEY, String(this.amount));
    } catch {
      // See load().
    }
  }
}
