import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { addToLedger, createSession, getBalance, hashToken, RETENTION, transaction } from './db.js';
import { checkPassword, hashPassword } from './password.js';
import { ipKey, rateLimit } from './rate-limit.js';

const shared = (name) => JSON.parse(readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8'));
/** Shared with the game. */
export const BET_STEPS = shared('bet-steps.json');
export const MULTIPLIERS = shared('multipliers.json');

export const STARTING_COINS = 1000;
export const LIMITS = {
  shot: { limit: 40, windowMs: 1000 }, // per player
  result: { limit: 40, windowMs: 1000 }, // per player
  login: { limit: 5, windowMs: 60_000 }, // per IP, sign-ups and log-ins together
};

const USERNAME = /^[A-Za-z0-9_-]{3,32}$/;
const PASSWORD_LENGTH = [8, 200];
const MAX_KEY_LENGTH = 200;
const MAX_RESULTS = 50;
const GAME = fileURLToPath(new URL('../dist', import.meta.url));

const bearer = (req) => /^Bearer (\S+)$/i.exec(req.get('Authorization') ?? '')?.[1];

export function createApp(pool, limits = LIMITS) {
  const app = express();
  app.disable('x-powered-by');
  // Number of reverse proxies in front of the server. Must be right, or every
  // player shares the proxy's IP (too low) or can fake their own (too high).
  app.set('trust proxy', Number(process.env.TRUST_PROXY ?? 0));
  app.use(express.json({ limit: '10kb' }));

  const perPlayer = (limit) => rateLimit({ ...limit, key: (req) => req.player.id });
  const loginLimit = rateLimit({ ...limits.login, key: (req) => ipKey(req.ip) });

  function credentials(req, res) {
    const { username, password } = req.body ?? {};
    const ok = typeof username === 'string' && typeof password === 'string' && USERNAME.test(username)
      && password.length >= PASSWORD_LENGTH[0] && password.length <= PASSWORD_LENGTH[1];
    if (!ok) res.status(400).json({ error: 'invalid_username_or_password_format' });
    return ok && { username, password };
  }

  app.post('/api/signup', loginLimit, async (req, res) => {
    const input = credentials(req, res);
    if (!input) return;
    const hash = await hashPassword(input.password);
    const created = await transaction(pool, async (db) => {
      const { rows: [player] } = await db.query(
        'INSERT INTO players (username, password_hash) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING id, username',
        [input.username, hash],
      );
      if (!player) return;
      const balance = await addToLedger(db, player.id, STARTING_COINS, 'adjust', 'starting coins');
      return { token: await createSession(db, player.id), username: player.username, ...balance };
    });
    if (!created) return res.status(409).json({ error: 'username_taken' });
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
    res.json({ token, username: player.username, ...(await getBalance(pool, player.id)) });
  });

  // Every /api route below this line needs a session.
  app.use('/api', async (req, res, next) => {
    const token = bearer(req);
    const { rows } = token
      ? await pool.query(
        `UPDATE sessions s SET last_seen = now() FROM players p
         WHERE s.token = $1 AND p.id = s.player_id AND s.last_seen > now() - $2::interval
         RETURNING p.id, p.username, s.id AS session_id`,
        [hashToken(token), RETENTION],
      )
      : { rows: [] };
    [req.player] = rows;
    if (!req.player) return res.status(401).json({ error: 'invalid_token' });
    next();
  });

  app.get('/api/me', async (req, res) => {
    res.json({ username: req.player.username, ...(await getBalance(pool, req.player.id)) });
  });

  app.post('/api/logout', async (req, res) => {
    await pool.query('DELETE FROM sessions WHERE id = $1', [req.player.session_id]);
    res.json({});
  });

  app.post('/api/shot', perPlayer(limits.shot), async (req, res) => {
    const bet = req.body?.bet;
    // Strict match: only the exact numbers in BET_STEPS. The step is ours, never the client's.
    const step = BET_STEPS.indexOf(bet);
    if (step < 0) return res.status(400).json({ error: 'invalid_bet' });
    const key = req.get('Idempotency-Key');
    if (!key || key.length > MAX_KEY_LENGTH) return res.status(400).json({ error: 'invalid_idempotency_key' });

    const { status, response } = await transaction(pool, (db) => shoot(db, req.player, key, bet, step));
    res.status(status).json(response);
  });

  app.post('/api/results', perPlayer(limits.result), async (req, res) => {
    const results = req.body?.results;
    if (!Array.isArray(results) || results.length > MAX_RESULTS || !results.every(isResult)) {
      return res.status(400).json({ error: 'invalid_results' });
    }
    res.json(await transaction(pool, (db) => saveResults(db, req.player.id, results)));
  });

  app.use('/api', (_req, res) => res.status(404).json({ error: 'not_found' }));
  // The built game, when there is one (`npm run build`).
  if (existsSync(GAME)) app.use(express.static(GAME));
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

/** One request at a time per player, so the checks that follow cannot race. */
const lockPlayer = (db, playerId) => db.query('SELECT 1 FROM players WHERE id = $1 FOR UPDATE', [playerId]);

/** Runs inside a transaction. Refusals are remembered too, so a retry can never turn into a late charge. */
async function shoot(db, player, key, bet, step) {
  await lockPlayer(db, player.id);
  const { rows: [prior] } = await db.query(
    'SELECT bet, status, response FROM shot_requests WHERE player_id = $1 AND key = $2',
    [player.id, key],
  );
  if (prior) return prior.bet === bet ? prior : { status: 422, response: { error: 'idempotency_key_reused' } };

  let status, response;
  const now = await getBalance(db, player.id);
  if (now.balance < bet) {
    status = 402;
    response = { error: 'insufficient_balance', ...now };
  } else {
    const { rows: [shot] } = await db.query(
      'INSERT INTO shots (player_id, session_id, bet) VALUES ($1, $2, $3) RETURNING id',
      [player.id, player.session_id, bet],
    );
    status = 200;
    response = { shot_id: shot.id, bet_step: step, ...(await addToLedger(db, player.id, -bet, 'shot', `shot ${shot.id}`)) };
  }
  await db.query(
    'INSERT INTO shot_requests (player_id, key, bet, status, response) VALUES ($1, $2, $3, $4, $5)',
    [player.id, key, bet, status, JSON.stringify(response)],
  );
  return { status, response };
}

/** { shot_id, species, captured }; species is null for a miss. */
const isResult = (r) => Number.isSafeInteger(r?.shot_id) && typeof r.captured === 'boolean'
  && (r.species === null ? !r.captured : typeof r.species === 'string' && Object.hasOwn(MULTIPLIERS, r.species));

/**
 * Stores outcomes the game reports and credits wins. Each shot takes one outcome,
 * so repeating a request is harmless. Captures are still decided in the browser:
 * this trusts the claim, and report.js shows sessions whose claims look unlikely.
 */
async function saveResults(db, playerId, results) {
  await lockPlayer(db, playerId);
  for (const { shot_id: id, species, captured } of results) {
    const { rows: [shot] } = await db.query(
      `UPDATE shots SET species = $3, hit = $4, captured = $5
       WHERE id = $1 AND player_id = $2 AND hit IS NULL RETURNING bet`,
      [id, playerId, species, species !== null, captured],
    );
    if (shot && captured) await addToLedger(db, playerId, shot.bet * MULTIPLIERS[species], 'win', `shot ${id}: ${species}`);
  }
  return getBalance(db, playerId);
}
