import { Account, api, ApiError, Balance, newKey } from './api';
import { BET_STEPS } from './config';

/** Stop firing while this many shots wait for the server. */
const MAX_WAITING = 30;
const REPORT_INTERVAL = 200; // ms
const REPORT_BATCH = 50; // the server's maximum
const RETRY_FIRST = 250; // ms, doubling up to:
const RETRY_MAX = 4000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One shot, from leaving the barrel to its outcome being stored. */
export interface Ticket {
  readonly bet: number;
  id?: number;
  outcome?: { species: string | null; captured: boolean };
}

/**
 * Shows the server's balance and picks the bet. The server debits every shot and
 * credits every win; here, only bets it has not answered yet are taken off early.
 */
export class Wallet {
  shotsFired = 0;
  readonly username: string;
  /** False while requests are failing and being retried. */
  online = true;
  private confirmed: Balance;
  private index = 0;
  private waiting = 0;
  private waitingBets = 0;
  private finished: Ticket[] = [];
  private sending: Ticket[] = [];
  private timer = 0;

  constructor(account: Account, private readonly signedOut: () => void) {
    this.username = account.username;
    this.confirmed = account;
    // Last chance to save outcomes when the page closes. Reporting one twice is harmless.
    addEventListener('pagehide', () => {
      const all = [...this.sending, ...this.finished];
      for (let i = 0; i < all.length; i += REPORT_BATCH) {
        api('results', payload(all.slice(i, i + REPORT_BATCH)), { keepalive: true }).catch(() => {});
      }
    });
  }

  get balance(): number {
    return Math.max(0, this.confirmed.balance - this.waitingBets);
  }

  /** Index of the current bet, which is also the cannon tier. */
  get step(): number {
    return this.index;
  }

  get bet(): number {
    return BET_STEPS[this.index];
  }

  get canAfford(): boolean {
    return this.balance >= this.bet;
  }

  get canFire(): boolean {
    return this.canAfford && this.online && this.waiting < MAX_WAITING;
  }

  canStep(by: 1 | -1): boolean {
    return BET_STEPS[this.index + by] !== undefined;
  }

  stepBet(by: 1 | -1): void {
    if (this.canStep(by)) this.index += by;
  }

  /** Asks the server to debit one shot. Callers check `canFire` first. */
  payForShot(): Ticket {
    const ticket: Ticket = { bet: this.bet };
    this.shotsFired++;
    void this.debit(ticket);
    return ticket;
  }

  /** Tells the server how a shot ended. `species` is null for a miss. */
  report(ticket: Ticket, species: string | null, captured: boolean): void {
    ticket.outcome = { species, captured };
    this.queue(ticket);
  }

  /** Sends everything still queued. */
  async flush(): Promise<void> {
    if (this.sending.length) return;
    while (this.finished.length) {
      this.sending = this.finished.splice(0, REPORT_BATCH);
      const answer = await this.send<Balance>('results', payload(this.sending));
      this.sending = [];
      if (answer) this.accept(answer);
    }
  }

  private async debit(ticket: Ticket): Promise<void> {
    this.waiting++;
    this.waitingBets += ticket.bet;
    // The key makes retries safe: the server charges it once however often it arrives.
    const answer = await this.send<Balance & { shot_id: number }>('shot', { bet: ticket.bet }, newKey());
    this.waiting--;
    this.waitingBets -= ticket.bet;
    if (!answer) return;
    this.accept(answer);
    ticket.id = answer.shot_id;
    this.queue(ticket);
  }

  private queue(ticket: Ticket): void {
    if (ticket.id === undefined || !ticket.outcome) return;
    this.finished.push(ticket);
    this.timer ||= window.setTimeout(() => {
      this.timer = 0;
      void this.flush();
    }, REPORT_INTERVAL);
  }

  /** Answers can arrive out of order; only a newer ledger row may change the balance. */
  private accept({ balance, ledger_id }: Balance): void {
    if (ledger_id >= this.confirmed.ledger_id) this.confirmed = { balance, ledger_id };
  }

  /** Retries until the server answers. Returns undefined if it refused. */
  private async send<T>(path: string, body: unknown, key?: string): Promise<T | undefined> {
    for (let delay = RETRY_FIRST; ; delay = Math.min(delay * 2, RETRY_MAX)) {
      try {
        const answer = await api<T>(path, body, { key });
        this.online = true;
        return answer;
      } catch (err) {
        if (err instanceof ApiError && err.status < 500 && err.status !== 429) {
          this.online = true;
          if (err.status === 401) this.signedOut();
          else if (err.status === 402) this.accept(err.body as Balance);
          else console.error(`[server] ${path} refused: ${err.code}`);
          return undefined;
        }
        if (!(err instanceof ApiError && err.status === 429)) this.online = false;
        await sleep(delay);
      }
    }
  }
}

const payload = (tickets: Ticket[]) => ({ results: tickets.map((t) => ({ shot_id: t.id, ...t.outcome })) });
