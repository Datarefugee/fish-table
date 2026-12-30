import { Account, api, ApiError, Balance, DailyWait, newKey } from './api';
import { BET_STEPS, DAILY } from './config';
import { FishState } from './core';
import { Cosmetic, Kind, Wardrobe } from './cosmetics';

/** Stop firing while this many finished shots wait for the server. */
const MAX_WAITING = 30;
const RETRY_FIRST = 250; // ms, doubling up to:
const RETRY_MAX = 4000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One shot, from leaving the barrel until the server has stored it. */
export interface Ticket {
  readonly bet: number;
  readonly key: string;
  win: number;
  outcome?: { species: string | null; hit: boolean; captured: boolean; fish?: string };
}

/**
 * Shows the player's coins and picks the bet. The server owns the balance: results
 * show at once, but what is on screen is always the server's figure plus the shots
 * it has not answered yet. If the two ever disagree, the server's figure is taken.
 */
export class Wallet {
  shotsFired = 0;
  readonly username: string;
  /** Capture chances by number of bots at the table, from the server. */
  readonly odds: number[][][];
  /** What the player owns and wears. Replaced whenever the server sends it. */
  cosmetics: Wardrobe;
  /** False while requests are failing and being retried. */
  online = true;
  /** Counts the times the display had to be corrected. The HUD flashes when it changes. */
  corrections = 0;
  /** Balance counting only shots the server has answered. */
  private settled: number;
  /** Newest balance the server has sent. */
  private latest: Balance;
  private index = 0;
  /** Bets and wins of shots in the air or waiting for an answer. */
  private openBets = 0;
  private openWins = 0;
  private readonly posting = new Set<Ticket>();
  /** Tells this page's fish from those of other pages, on the server. */
  private readonly page = newKey();
  private readonly fishIds = new Map<FishState, { serial: number; id: string }>();
  private fishCount = 0;
  private syncing?: Promise<void>;
  /** When daily coins are due, on this device's clock. */
  private dailyAt = 0;
  /** Daily coins or a purchase are on their way. */
  private claiming = false;

  constructor(account: Account, private readonly signedOut: () => void) {
    this.username = account.username;
    this.odds = account.odds;
    this.cosmetics = account.cosmetics;
    this.latest = account;
    this.settled = account.balance;
    this.waitForDaily(account);
    // Last chance to deliver when the page closes. The key makes a repeat harmless.
    addEventListener('pagehide', () => {
      for (const t of this.posting) api('shot', body(t), { key: t.key, keepalive: true }).catch(() => {});
    });
  }

  get balance(): number {
    // Briefly below zero only if the server is about to refuse shots already in the air.
    return Math.max(0, this.settled - this.openBets + this.openWins);
  }

  /** Index of the current bet, which is also the cannon tier. */
  get step(): number {
    return this.index;
  }

  get bet(): number {
    return BET_STEPS[this.index];
  }

  /** Wins count only once the server has confirmed them. */
  get canAfford(): boolean {
    return this.settled - this.openBets >= this.bet;
  }

  get canFire(): boolean {
    return this.canAfford && this.online && !this.syncing && this.posting.size < MAX_WAITING;
  }

  /** Whether the server should give daily coins now. It has the last word. */
  get canClaim(): boolean {
    return !this.claiming && this.online && !this.syncing && Date.now() >= this.dailyAt
      && Math.max(this.settled, this.balance) < DAILY.below;
  }

  /** Asks for the daily coins. Callers check `canClaim` first. Resolves to true if they came. */
  async claimDaily(): Promise<boolean> {
    this.claiming = true;
    try {
      // The key only counts it as sent, so that a resync waits for it.
      const answer = await this.send<Balance & DailyWait>('daily', {}, newKey());
      if (!answer) {
        this.resync();
        return false;
      }
      this.waitForDaily(answer);
      this.settled += DAILY.coins;
      this.claiming = false;
      this.take(answer);
      return true;
    } finally {
      this.claiming = false;
    }
  }

  /** Wins on their way to the server cannot be spent yet. */
  canPay(price: number): boolean {
    return this.online && !this.syncing && this.settled - this.openBets >= price;
  }

  /** Buys an item and puts it on. Resolves to true if it worked. */
  async buy(item: Cosmetic): Promise<boolean> {
    this.claiming = true;
    try {
      const answer = await this.send<Balance & { cosmetics: Wardrobe }>('shop/buy', { item: item.id, price: item.price }, newKey());
      if (!answer) {
        this.resync();
        return false;
      }
      this.cosmetics = answer.cosmetics;
      this.settled -= item.price;
      this.claiming = false;
      this.take(answer);
      return true;
    } finally {
      this.claiming = false;
    }
  }

  /** Puts an owned item on, or with null takes that kind off. */
  async wear(kind: Kind, item: string | null): Promise<boolean> {
    const answer = await this.send<{ cosmetics: Wardrobe }>('shop/wear', { kind, item });
    if (answer) this.cosmetics = answer.cosmetics;
    return answer !== undefined;
  }

  private waitForDaily({ daily_wait_ms }: DailyWait): void {
    this.dailyAt = daily_wait_ms ? Date.now() + daily_wait_ms : 0;
  }

  canStep(by: 1 | -1): boolean {
    return BET_STEPS[this.index + by] !== undefined;
  }

  stepBet(by: 1 | -1): void {
    if (this.canStep(by)) this.index += by;
  }

  /** Takes the bet off the display. Callers check `canFire` first. */
  fire(): Ticket {
    const ticket: Ticket = { bet: this.bet, key: newKey(), win: 0 };
    this.shotsFired++;
    this.openBets += ticket.bet;
    return ticket;
  }

  /** Call the moment a shot hits a fish or is lost (`fish` null). Shows `win` and tells the server, which works it out itself. */
  resolve(ticket: Ticket, fish: FishState | null, captured = false, win = 0): number {
    ticket.outcome = fish ? { species: fish.species.id, hit: true, captured, fish: this.idOf(fish) } : { species: null, hit: false, captured: false };
    ticket.win = win;
    this.openWins += ticket.win;
    void this.post(ticket);
    return ticket.win;
  }

  /** One name per fish and life, so that the server can add up what was spent on it. */
  private idOf(fish: FishState): string {
    let known = this.fishIds.get(fish);
    if (known?.serial !== fish.serial) {
      known = { serial: fish.serial, id: `${this.page}.${++this.fishCount}` };
      this.fishIds.set(fish, known);
    }
    return known!.id;
  }

  /** Resolves when no shot is in the air or unanswered. */
  async settle(): Promise<void> {
    while (this.openBets > 0) await sleep(50);
  }

  private async post(ticket: Ticket): Promise<void> {
    this.posting.add(ticket);
    while (this.syncing) await this.syncing;
    // The server pays a capture by the hits it knows of, so those go first.
    const { captured, fish } = ticket.outcome!;
    if (captured) while ([...this.posting].some((t) => t !== ticket && t.outcome!.fish === fish)) await sleep(20);
    const answer = await this.send<Balance & { win: number }>('shot', body(ticket), ticket.key);
    this.posting.delete(ticket);
    this.openBets -= ticket.bet;
    this.openWins -= ticket.win;
    if (!answer) {
      this.resync();
      return;
    }
    // The server works out the win itself; that figure counts, not ours.
    this.settled += answer.win - ticket.bet;
    this.take(answer);
  }

  /** Notes a balance the server sent, and checks ours against it once no answer is outstanding. */
  private take(answer: Balance): void {
    if (answer.ledger_id > this.latest.ledger_id) this.latest = answer;
    if (!this.posting.size && !this.claiming && !this.syncing) this.correct(this.latest);
  }

  /** After a refusal: pause, let the requests already sent finish, then take the server's balance. */
  private resync(): void {
    this.syncing ??= (async () => {
      while (this.sent > 0) await sleep(20);
      const account = await this.send<Account>('me');
      if (account) {
        this.waitForDaily(account);
        this.cosmetics = account.cosmetics;
        this.correct(account, true);
      }
      this.syncing = undefined;
    })();
  }

  private correct(server: Balance, always = false): void {
    this.latest = server;
    if (server.balance === this.settled && !always) return;
    this.settled = server.balance;
    this.corrections++;
  }

  /** Shots, daily coins and purchases sent and not yet answered. */
  private sent = 0;

  /** Retries with the same key until the server answers. Returns undefined if it refused. */
  private async send<T>(path: string, data?: unknown, key?: string): Promise<T | undefined> {
    if (key) this.sent++;
    try {
      for (let delay = RETRY_FIRST; ; delay = Math.min(delay * 2, RETRY_MAX)) {
        try {
          const answer = await api<T>(path, data, { key });
          this.online = true;
          return answer;
        } catch (err) {
          if (err instanceof ApiError && err.status < 500 && err.status !== 429) {
            this.online = true;
            if (err.status === 401) this.signedOut();
            else console.warn(`[server] ${path} refused: ${err.status} ${err.code}`);
            return undefined;
          }
          // 429 means "later", not "no": the shot still counts.
          if (!(err instanceof ApiError && err.status === 429)) this.online = false;
          await sleep(delay);
        }
      }
    } finally {
      if (key) this.sent--;
    }
  }
}

const body = (t: Ticket) => ({ bet: t.bet, ...t.outcome });
