import { readFileSync } from 'node:fs';
import express from 'express';
import { createSession, getBalance, hashToken, RETENTION, transaction } from './db.js';
import { ipKey, rateLimit } from './rate-limit.js';

/** Allowed bets, shared with the game. One coin is one cent. */
export const BET_STEPS = JSON.parse(readFileSync(new URL('../src/bet-steps.json', import.meta.url), 'utf8'));

export const LIMITS = {
  shot: { limit: 40, windowMs: 1000 }, // per player
  session: { limit: 5, windowMs: 60_000 }, // per IP
};

const USERNAME = /^[A-Za-z0-9_-]{3,32}$/;
const MAX_KEY_LENGTH = 200;

const bearer = (req) => /^Bearer (\S+)$/i.exec(req.get('Authorization') ?? '')?.[1];

export function createApp(pool, limits = LIMITS) {
  const app = express();
  app.disable('x-powered-by');
  // Number of reverse proxies in front of the server. Must be right, or every
  // player shares the proxy's IP (too low) or can fake their own (too high).
  app.set('trust proxy', Number(process.env.TRUST_PROXY ?? 0));

  const shotLimit = rateLimit({ ...limits.shot, key: (req) => req.player.id });
  const sessionLimit = rateLimit({ ...limits.session, key: (req) => ipKey(req.ip) });

  app.use(express.json({ limit: '10kb' }));

  /** Looks up an unexpired token's player and marks the session as seen. */
  async function findPlayer(token) {
    const { rows } = await pool.query(
      `UPDATE sessions s SET last_seen = now() FROM players p
       WHERE s.token = $1 AND p.id = s.player_id AND s.last_seen > now() - $2::interval
       RETURNING p.id, p.username`,
      [hashToken(token), RETENTION],
    );
    return rows[0];
  }

  // With a token: resumes that player. Without: creates `username`.
  // A username alone never resumes, or anyone who knew it could take the account.
  app.post('/api/session', sessionLimit, async (req, res) => {
    const username = req.body?.username;
    const token = bearer(req);

    if (token) {
      const player = await findPlayer(token);
      if (!player) return res.status(401).json({ error: 'invalid_token' });
      if (username !== undefined && String(username).toLowerCase() !== player.username.toLowerCase()) {
        return res.status(409).json({ error: 'token_belongs_to_another_player' });
      }
      return res.json({ token, player, balance_cents: await getBalance(pool, player.id) });
    }

    if (typeof username !== 'string' || !USERNAME.test(username)) {
      return res.status(400).json({ error: 'invalid_username' });
    }
    const created = await transaction(pool, async (db) => {
      const { rows } = await db.query(
        'INSERT INTO players (username) VALUES ($1) ON CONFLICT DO NOTHING RETURNING id, username',
        [username],
      );
      return rows[0] && { token: await createSession(db, rows[0].id), player: rows[0], balance_cents: 0 };
    });
    if (!created) return res.status(409).json({ error: 'username_taken' });
    res.status(201).json(created);
  });

  // Every /api route below this line needs a session.
  app.use('/api', async (req, res, next) => {
    const token = bearer(req);
    req.player = token && (await findPlayer(token));
    if (!req.player) return res.status(401).json({ error: 'invalid_token' });
    next();
  });

  app.post('/api/shot', shotLimit, async (req, res) => {
    const bet = req.body?.bet_cents;
    // Strict match: only the exact numbers in BET_STEPS. The step is ours, never the client's.
    const step = BET_STEPS.indexOf(bet);
    if (step < 0) return res.status(400).json({ error: 'invalid_bet_cents' });
    const key = req.get('Idempotency-Key');
    if (!key || key.length > MAX_KEY_LENGTH) return res.status(400).json({ error: 'invalid_idempotency_key' });

    const { status, response } = await transaction(pool, (db) => shoot(db, req.player.id, key, bet, step));
    res.status(status).json(response);
  });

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

/** Runs inside a transaction. Refusals are remembered too, so a retry can never turn into a late charge. */
async function shoot(db, playerId, key, bet, step) {
  // One shot at a time per player: the duplicate and balance checks below cannot race.
  await db.query('SELECT 1 FROM players WHERE id = $1 FOR UPDATE', [playerId]);

  const { rows: [prior] } = await db.query(
    'SELECT bet_cents, status, response FROM shot_requests WHERE player_id = $1 AND key = $2',
    [playerId, key],
  );
  if (prior) {
    return prior.bet_cents === bet ? prior : { status: 422, response: { error: 'idempotency_key_reused' } };
  }

  let status, response;
  const balance = await getBalance(db, playerId);
  if (balance < bet) {
    status = 402;
    response = { error: 'insufficient_balance', balance_cents: balance };
  } else {
    const { rows: [shot] } = await db.query(
      'INSERT INTO shots (player_id, bet_cents) VALUES ($1, $2) RETURNING id',
      [playerId, bet],
    );
    // balance_after_cents is filled in by a trigger; see schema.sql.
    const { rows: [entry] } = await db.query(
      `INSERT INTO ledger (player_id, delta_cents, kind, note) VALUES ($1, $2, 'shot', $3)
       RETURNING balance_after_cents`,
      [playerId, -bet, `shot ${shot.id}`],
    );
    status = 200;
    response = { shot_id: shot.id, bet_step: step, balance_cents: entry.balance_after_cents };
  }
  await db.query(
    'INSERT INTO shot_requests (player_id, key, bet_cents, status, response) VALUES ($1, $2, $3, $4, $5)',
    [playerId, key, bet, status, JSON.stringify(response)],
  );
  return { status, response };
}
