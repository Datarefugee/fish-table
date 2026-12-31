import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { addToLedger, createSession, getBalance, hashToken, RETENTION, transaction } from './db.js';
import { demoName } from './demo-name.js';
import { boardsFor, leaderboards, offBoards } from './leaderboard.js';
import { checkPassword, hashPassword } from './password.js';
import { ipKey, rateLimit } from './rate-limit.js';
import { sessionReport } from './report.js';
import { BET_STEPS, CHANCES, DAILY, HP, MULTIPLIERS, ODDS, prize } from './rules.js';
import { buy, cosmeticsOf, findItem, isKind, wear } from './shop.js';

export const STARTING_COINS = 500;
/** A little over the minute between the game's requests. */
const ONLINE_WITHIN = '90 seconds';
export const LIMITS = {
  shot: { limit: 40, windowMs: 1000 }, // per player
  login: { limit: 5, windowMs: 60_000 }, // per IP, sign-ups, demos and log-ins together
};

const USERNAME = /^[A-Za-z0-9_-]{3,32}$/;
const PASSWORD_LENGTH = [8, 200];
const MAX_KEY_LENGTH = 200;
/** Largest single credit or debit. Keeps balances far inside the range a number can hold exactly. */
const MAX_ADJUST = 1_000_000_000;
const MAX_NOTE_LENGTH = 200;
/** The leaderboards are worked out at most this often, however many players look. */
const BOARDS_FOR = 5000; // ms
const HEALTH_TIMEOUT = 3000; // ms
const GAME = fileURLToPath(new URL('../dist', import.meta.url));

const bearer = (req) => /^Bearer (\S+)$/i.exec(req.get('Authorization') ?? '')?.[1];

/** The player's IP: from CLIENT_IP_HEADER if set (only safe if the host always overwrites that header), else see TRUST_PROXY. */
const clientIp = (req) => (process.env.CLIENT_IP_HEADER && req.get(process.env.CLIENT_IP_HEADER)) || req.ip;

export const validCredentials = (username, password) => typeof username === 'string' && typeof password === 'string'
  && USERNAME.test(username) && password.length >= PASSWORD_LENGTH[0] && password.length <= PASSWORD_LENGTH[1];

/** Adds a player with the starting coins. Returns undefined if the name is taken. */
export async function createPlayer(db, username, passwordHash, demo = false) {
  const { rows: [player] } = await db.query(
    'INSERT INTO players (username, password_hash, is_demo) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING id, username',
    [username, passwordHash, demo],
  );
  if (!player) return undefined;
  return { ...player, ...(await addToLedger(db, player.id, STARTING_COINS, 'adjust', 'starting coins')) };
}

/** Adds a player and logs them in: what the game needs to start. Returns undefined if the name is taken. */
async function signUp(db, username, passwordHash, demo) {
  const player = await createPlayer(db, username, passwordHash, demo);
  if (!player) return undefined;
  const { id, ...account } = player;
  return { token: await createSession(db, id), ...account, ...(await dailyWait(db, id)), cosmetics: await cosmeticsOf(db, id), chances: CHANCES, odds: ODDS };
}

export function createApp(pool, limits = LIMITS) {
  const app = express();
  app.disable('x-powered-by');
  // Number of reverse proxies in front of the server. Must be right, or every
  // player shares the proxy's IP (too low) or can fake their own (too high).
  app.set('trust proxy', Number(process.env.TRUST_PROXY ?? 0));
  app.use(express.json({ limit: '10kb' }));

  const perPlayer = (limit) => rateLimit({ ...limit, key: (req) => req.player.id });
  const loginLimit = rateLimit({ ...limits.login, key: (req) => ipKey(clientIp(req)) });

  function credentials(req, res) {
    const { username, password } = req.body ?? {};
    const ok = validCredentials(username, password);
    if (!ok) res.status(400).json({ error: 'invalid_username_or_password_format' });
    return ok && { username, password };
  }

  // For the host's health check: up, and able to reach the database.
  app.get('/api/health', async (_req, res) => {
    const timeout = sleep(HEALTH_TIMEOUT, null, { ref: false }).then(() => { throw new Error('timed out'); });
    try {
      await Promise.race([pool.query('SELECT 1'), timeout]);
      res.json({ status: 'ok' });
    } catch (err) {
      console.error('Health check failed:', err.message);
      res.status(503).json({ error: 'database_unavailable' });
    }
  });

  app.post('/api/signup', loginLimit, async (req, res) => {
    const input = credentials(req, res);
    if (!input) return;
    const hash = await hashPassword(input.password);
    const created = await transaction(pool, (db) => signUp(db, input.username, hash));
    if (!created) return res.status(409).json({ error: 'username_taken' });
    res.status(201).json(created);
  });

  // A throwaway account in one tap. Its password is random and shown to nobody, so there is no logging back in.
  app.post('/api/demo', loginLimit, async (_req, res) => {
    const hash = await hashPassword(randomBytes(32).toString('base64'));
    let created;
    while (!created) created = await transaction(pool, (db) => signUp(db, demoName(), hash, true)); // again if the name is taken
    res.status(201).json(created);
  });

  app.post('/api/login', loginLimit, async (req, res) => {
    const input = credentials(req, res);
    if (!input) return;
    const { rows: [player] } = await pool.query(
      'SELECT id, username, password_hash FROM players WHERE lower(username) = lower($1)',
      [input.username],
    );
    if (!(await checkPassword(input.password, player?.password_hash))) {
      return res.status(401).json({ error: 'wrong_username_or_password' });
    }
    const token = await createSession(pool, player.id);
    res.json({ token, username: player.username, ...(await getBalance(pool, player.id)), ...(await dailyWait(pool, player.id)), cosmetics: await cosmeticsOf(pool, player.id), chances: CHANCES, odds: ODDS });
  });

  // Every /api route below this line needs a session.
  app.use('/api', async (req, res, next) => {
    const token = bearer(req);
    const { rows } = token
      ? await pool.query(
        `UPDATE sessions s SET last_seen = now() FROM players p
         WHERE s.token = $1 AND p.id = s.player_id AND s.last_seen > now() - $2::interval
         RETURNING p.id, p.username, p.is_admin, p.is_demo, s.id AS session_id`,
        [hashToken(token), RETENTION],
      )
      : { rows: [] };
    [req.player] = rows;
    if (!req.player) return res.status(401).json({ error: 'invalid_token' });
    next();
  });

  app.get('/api/me', async (req, res) => {
    const { id, username } = req.player;
    res.json({ username, ...(await getBalance(pool, id)), ...(await dailyWait(pool, id)), cosmetics: await cosmeticsOf(pool, id), chances: CHANCES, odds: ODDS });
  });

  // Players with the game open: it asks once a minute, and every request marks the session as seen.
  app.get('/api/online', async (_req, res) => {
    const { rows: [{ online }] } = await pool.query(
      'SELECT count(DISTINCT player_id)::int AS online FROM sessions WHERE last_seen > now() - $1::interval', [ONLINE_WITHIN]);
    res.json({ online });
  });

  let boards, boardsUntil = 0;
  const finishedDays = new Map();
  app.get('/api/leaderboard', async (req, res) => {
    if (Date.now() >= boardsUntil) {
      boardsUntil = Date.now() + BOARDS_FOR;
      boards = leaderboards(pool, Date.now(), finishedDays);
      boards.catch(() => { boardsUntil = 0; });
    }
    res.json({ ...boardsFor(await boards, req.player.id), off: offBoards(req.player) });
  });

  app.post('/api/daily', async (req, res) => {
    const { status, response } = await transaction(pool, (db) => giveDaily(db, req.player.id));
    res.status(status).json(response);
  });

  // The price the player was shown comes along, so that nobody pays another one.
  app.post('/api/shop/buy', async (req, res) => {
    const item = findItem(req.body?.item);
    if (!item) return res.status(404).json({ error: 'no_such_item' });
    if (req.body.price !== item.price) return res.status(409).json({ error: 'price_changed' });
    const key = idempotencyKey(req, res);
    if (!key) return;
    const { status, response } = await transaction(pool, async (db) => {
      await lockPlayers(db, req.player.id);
      const asked = [req.player.id, `buy:${key}`, item.price, item.id];
      const prior = await priorAnswer(db, ...asked);
      if (prior) return prior;
      const answer = await buy(db, req.player.id, item);
      await rememberAnswer(db, ...asked, answer);
      return answer;
    });
    res.status(status).json(response);
  });

  // `item` null takes that kind off. Harmless to repeat, so it needs no key.
  app.post('/api/shop/wear', async (req, res) => {
    const { kind, item } = req.body ?? {};
    if (!isKind(kind) || (item !== null && findItem(item)?.kind !== kind)) return res.status(400).json({ error: 'invalid_item' });
    const cosmetics = await transaction(pool, async (db) => {
      await lockPlayers(db, req.player.id);
      return (await wear(db, req.player.id, kind, item)) && cosmeticsOf(db, req.player.id);
    });
    if (!cosmetics) return res.status(403).json({ error: 'not_owned' });
    res.json({ cosmetics });
  });

  app.post('/api/logout', async (req, res) => {
    await pool.query('DELETE FROM sessions WHERE id = $1', [req.player.session_id]);
    res.json({});
  });

  // One finished shot. Anything else in the body, such as a payout, is ignored.
  app.post('/api/shot', perPlayer(limits.shot), async (req, res) => {
    const { bet, species = null, hit, captured, fish = null } = req.body ?? {};
    // Strict match: only the exact numbers in BET_STEPS.
    if (!BET_STEPS.includes(bet)) return res.status(400).json({ error: 'invalid_bet' });
    const known = species === null || (typeof species === 'string' && Object.hasOwn(MULTIPLIERS, species));
    if (!known || typeof hit !== 'boolean' || typeof captured !== 'boolean' || hit !== (species !== null) || (captured && !hit)) {
      return res.status(400).json({ error: 'invalid_outcome' });
    }
    // Which fish it was, in the page's own words. Missing from pages opened before it was asked for.
    if (fish !== null && !(hit && typeof fish === 'string' && /^[\w.-]{1,64}$/.test(fish))) return res.status(400).json({ error: 'invalid_fish' });
    const key = idempotencyKey(req, res);
    if (!key) return;

    const { status, response } = await transaction(pool, (db) => shoot(db, req.player, key, { bet, species, hit, captured, fish }));
    res.status(status).json(response);
  });

  // Every /api/admin route is for admins only.
  app.use('/api/admin', (req, res, next) => (req.player.is_admin ? next() : res.status(403).json({ error: 'not_admin' })));

  app.get('/api/admin/report', async (_req, res) => {
    res.json({ sessions: await sessionReport(pool) });
  });

  app.get('/api/admin/player', async (req, res) => {
    const player = await findPlayer(pool, req.query.username);
    if (!player) return res.status(404).json({ error: 'no_such_player' });
    res.json({ username: player.username, ...(await getBalance(pool, player.id)) });
  });

  // Credits (delta above 0) or debits (below 0) a player.
  app.post('/api/admin/adjust', async (req, res) => {
    const { username, delta, note } = req.body ?? {};
    if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > MAX_ADJUST) return res.status(400).json({ error: 'invalid_delta' });
    const reason = typeof note === 'string' ? note.trim() : '';
    if (!reason || reason.length > MAX_NOTE_LENGTH) return res.status(400).json({ error: 'invalid_note' });
    const key = idempotencyKey(req, res);
    if (!key) return;

    const { status, response } = await transaction(pool, (db) => adjust(db, req.player, key, { username, delta, note: reason }));
    res.status(status).json(response);
  });

  app.use('/api', (_req, res) => res.status(404).json({ error: 'not_found' }));
  // The built game, when there is one (`npm run build`).
  if (existsSync(GAME)) app.use(express.static(GAME, { extensions: ['html'] }));
  app.use((_req, res) => res.status(404).json({ error: 'not_found' }));

  app.use((err, _req, res, next) => {
    if (res.headersSent) return next(err);
    // Body-parser errors (bad JSON, too large) carry their own 4xx status.
    if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: 'invalid_request' });
    console.error(err);
    res.status(500).json({ error: 'internal_error' });
  });

  return app;
}

async function findPlayer(db, username) {
  if (typeof username !== 'string') return undefined;
  const { rows } = await db.query('SELECT id, username FROM players WHERE lower(username) = lower($1)', [username.trim()]);
  return rows[0];
}

/** When the player's next daily coins are due: null and 0 if there is no wait. The milliseconds save the game from trusting its own clock. */
async function dailyWait(db, playerId) {
  const { rows: [last] } = await db.query(
    `SELECT created_at + $2::interval AS next, extract(epoch FROM created_at + $2::interval - now())::float8 * 1000 AS wait
     FROM ledger WHERE player_id = $1 AND kind = 'daily' ORDER BY id DESC LIMIT 1`,
    [playerId, `${DAILY.hours} hours`],
  );
  return last && last.wait >= 0
    ? { next_daily_at: last.next.toISOString(), daily_wait_ms: Math.ceil(last.wait) + 1 }
    : { next_daily_at: null, daily_wait_ms: 0 };
}

/** Needs no idempotency key: a repeat is refused as too soon, with the balance the first one left. */
async function giveDaily(db, playerId) {
  await lockPlayers(db, playerId);
  const [now, wait] = [await getBalance(db, playerId), await dailyWait(db, playerId)];
  if (wait.next_daily_at) return { status: 409, response: { error: 'too_soon', ...now, ...wait } };
  if (now.balance >= DAILY.below) return { status: 409, response: { error: 'balance_too_high', ...now, ...wait } };
  const after = await addToLedger(db, playerId, DAILY.coins, 'daily', 'daily coins');
  return { status: 200, response: { ...after, ...(await dailyWait(db, playerId)) } };
}

function idempotencyKey(req, res) {
  const key = req.get('Idempotency-Key');
  if (key && key.length <= MAX_KEY_LENGTH) return key;
  res.status(400).json({ error: 'invalid_idempotency_key' });
}

/** One request at a time per player, so the checks that follow cannot race. Always in id order, so two locks cannot deadlock. */
const lockPlayers = (db, ...ids) => db.query('SELECT 1 FROM players WHERE id = ANY($1) ORDER BY id FOR UPDATE', [ids]);

/** The answer already given to this key, if any. `amount` and `outcome` are what was asked. */
async function priorAnswer(db, playerId, key, amount, outcome) {
  const { rows: [prior] } = await db.query(
    'SELECT bet, outcome, status, response FROM shot_requests WHERE player_id = $1 AND key = $2',
    [playerId, key],
  );
  if (!prior) return undefined;
  return prior.bet === amount && prior.outcome === outcome ? prior : { status: 422, response: { error: 'idempotency_key_reused' } };
}

const rememberAnswer = (db, playerId, key, amount, outcome, { status, response }) => db.query(
  'INSERT INTO shot_requests (player_id, key, bet, outcome, status, response) VALUES ($1, $2, $3, $4, $5, $6)',
  [playerId, key, amount, outcome, status, JSON.stringify(response)],
);

/**
 * Credits or debits a player, once per key. Keys are kept with the admin's shot
 * requests, under a prefix so that the two cannot meet. As with shots, a refusal
 * is remembered, so a retry can never turn into a late debit.
 */
async function adjust(db, admin, key, { username, delta, note }) {
  const player = await findPlayer(db, username);
  if (!player) return { status: 404, response: { error: 'no_such_player' } };
  await lockPlayers(db, admin.id, player.id);
  const asked = [admin.id, `adjust:${key}`, delta, `${player.id}:${note}`];
  const prior = await priorAnswer(db, ...asked);
  if (prior) return prior;

  const now = await getBalance(db, player.id);
  const answer = now.balance + delta < 0
    ? { status: 402, response: { error: 'insufficient_balance', ...now } }
    : { status: 200, response: { username: player.username, ...(await addToLedger(db, player.id, delta, 'adjust', note, admin.id)) } };
  await rememberAnswer(db, ...asked, answer);
  return answer;
}

/**
 * Debits the bet, credits any win and stores the shot, all in one transaction.
 * Refusals are remembered too, so a retry can never turn into a late charge.
 *
 * The outcome is the browser's claim: this checks that it is possible, not that
 * it is true. report.js shows sessions whose claims look unlikely.
 */
/** Sum of the bets that wore this fish down: the player's first hits on it. Ones that never arrived count as the cheapest. */
async function wearBets(db, playerId, { bet, species, fish }) {
  const hp = HP[species];
  if (fish === null) return hp * bet;
  const { rows: [{ n, sum }] } = await db.query(
    `SELECT count(*) AS n, coalesce(sum(bet), 0)::bigint AS sum
     FROM (SELECT bet FROM shots WHERE player_id = $1 AND fish = $2 AND species = $3 ORDER BY id LIMIT $4) AS wear`,
    [playerId, fish, species, hp],
  );
  return sum + (hp - n) * BET_STEPS[0];
}

async function shoot(db, player, key, { bet, species, hit, captured, fish }) {
  await lockPlayers(db, player.id);
  const outcome = `${species ?? 'miss'}:${captured}`;
  const prior = await priorAnswer(db, player.id, key, bet, outcome);
  if (prior) return prior;

  let status, response;
  const now = await getBalance(db, player.id);
  if (now.balance < bet) {
    status = 402;
    response = { error: 'insufficient_balance', ...now };
  } else {
    const win = captured ? prize(species, bet, await wearBets(db, player.id, { bet, species, fish })) : 0;
    const { rows: [shot] } = await db.query(
      `INSERT INTO shots (player_id, session_id, bet, species, hit, captured, win, fish)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [player.id, player.session_id, bet, species, hit, captured, win, fish],
    );
    let after = await addToLedger(db, player.id, -bet, 'shot', `shot ${shot.id}`);
    if (win) after = await addToLedger(db, player.id, win, 'win', `shot ${shot.id}: ${species}`);
    status = 200;
    response = { shot_id: shot.id, win, ...after };
  }
  await rememberAnswer(db, player.id, key, bet, outcome, { status, response });
  return { status, response };
}
