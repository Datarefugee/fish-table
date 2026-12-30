import { Wardrobe } from './cosmetics';

/** Talks to the server. The browser keeps only the session token, never a balance. */
const TOKEN = 'fish-cannon.token';

export interface Balance {
  balance: number;
  /** The ledger row the balance comes from: the higher one is the newer. */
  ledger_id: number;
}
export interface DailyWait {
  /** Until the server will give daily coins again, balance permitting. */
  daily_wait_ms: number;
}
export interface Account extends Balance, DailyWait {
  username: string;
  /** Capture chance per roll, [bots at the table][bet step][species]. */
  odds: number[][][];
  cosmetics: Wardrobe;
}

/** The server answered with an error. Anything else thrown here means it could not be reached. */
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, readonly body: Partial<Balance>) {
    super(code);
  }
}

let token = '';
try {
  token = localStorage.getItem(TOKEN) ?? '';
} catch {
  // Storage blocked: the player logs in again next time.
}

export function setToken(value: string): void {
  token = value;
  try {
    if (value) localStorage.setItem(TOKEN, value);
    else localStorage.removeItem(TOKEN);
  } catch {
    // See above.
  }
}
export const hasToken = () => token !== '';

export async function api<T>(path: string, body?: unknown, options: { key?: string; keepalive?: boolean } = {}): Promise<T> {
  const res = await fetch(`/api/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(options.key && { 'Idempotency-Key': options.key }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    keepalive: options.keepalive,
    signal: AbortSignal.timeout(10_000),
  });
  const data = await res.json();
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'error', data);
  return data as T;
}

/** crypto.randomUUID needs HTTPS; this also works on a phone over plain http on the LAN. */
export const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
