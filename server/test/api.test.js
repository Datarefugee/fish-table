// Runs against a real Postgres: TEST_DATABASE_URL=postgres://... npm test
// Use a throwaway database; the ledger is append-only, so test rows stay in it.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { BET_STEPS, createApp } from '../app.js';
import { cleanup } from '../cleanup.js';
import { applySchema, createPool, transaction } from '../db.js';
import { ipKey } from '../rate-limit.js';

if (!process.env.TEST_DATABASE_URL) throw new Error('Set TEST_DATABASE_URL to a throwaway database');

const UNLIMITED = { shot: { limit: 1e9, windowMs: 1000 }, session: { limit: 1e9, windowMs: 1000 } };

let pool, server, base;
before(async () => {
  pool = createPool(process.env.TEST_DATABASE_URL);
  await applySchema(pool);
  await applySchema(pool); // must be repeatable
  server = createApp(pool, UNLIMITED).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.closeAllConnections();
  server.close();
  await pool.end();
});

async function post(path, body, { token, key, to = base } = {}) {
  const res = await fetch(to + path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(key && { 'Idempotency-Key': key }),
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

const credit = (id, cents, db = pool) =>
  db.query("INSERT INTO ledger (player_id, delta_cents, kind) VALUES ($1, $2, 'adjust')", [id, cents]);

async function newPlayer(cents = 0) {
  const username = `t_${randomUUID().slice(0, 12)}`;
  const { status, body } = await post('/api/session', { username });
  assert.equal(status, 201);
  if (cents) await credit(body.player.id, cents);
  return { username, token: body.token, id: body.player.id };
}
const shoot = (p, bet_cents, key = randomUUID()) => post('/api/shot', { bet_cents }, { token: p.token, key });
const count = async (table, id) => (await pool.query(`SELECT count(*) AS n FROM ${table} WHERE player_id = $1`, [id])).rows[0].n;

test('session: create, resume by token, never by username alone', async () => {
  const p = await newPlayer(500);
  const resumed = await post('/api/session', {}, { token: p.token });
  assert.deepEqual([resumed.status, resumed.body.player.id, resumed.body.balance_cents, resumed.body.token], [200, p.id, 500, p.token]);
  assert.equal((await post('/api/session', { username: p.username.toUpperCase() })).status, 409);
  assert.equal((await post('/api/session', { username: 'someone_else' }, { token: p.token })).status, 409);
  assert.equal((await post('/api/session', {}, { token: 'nope' })).status, 401);
  for (const username of [undefined, '', 'ab', 'a b c', 5]) assert.equal((await post('/api/session', { username })).status, 400);
  const { rows } = await pool.query('SELECT token FROM sessions WHERE player_id = $1', [p.id]);
  assert.notEqual(rows[0].token, p.token);
});

test('same new username requested at once creates one player', async () => {
  const username = `t_${randomUUID().slice(0, 12)}`;
  const all = await Promise.all(Array.from({ length: 8 }, () => post('/api/session', { username })));
  assert.deepEqual(all.map((r) => r.status).sort(), [201, 409, 409, 409, 409, 409, 409, 409]);
});

test('shot requires a session, a valid bet and a key', async () => {
  const p = await newPlayer(100);
  assert.equal((await post('/api/shot', { bet_cents: 1 }, { key: 'k' })).status, 401);
  assert.equal((await post('/api/shot', { bet_cents: 1 }, { key: 'k', token: 'bad' })).status, 401);
  assert.equal((await post('/api/shot', { bet_cents: 1 }, { token: p.token })).status, 400);
  assert.equal((await shoot(p, 1, 'x'.repeat(201))).status, 400);
  for (const bet of [0, -5, 1.5, 3, 4, 21, 100, '10', [10], true, null, undefined, 1e300]) assert.equal((await shoot(p, bet)).status, 400);
  assert.equal((await post('/api/shot', '{bad', { token: p.token, key: 'k' })).status, 400);
  assert.equal(await count('shots', p.id), 0);
});

test('shot debits the ledger and records the shot', async () => {
  const p = await newPlayer(100);
  const r = await shoot(p, 20);
  assert.deepEqual([r.status, r.body.balance_cents], [200, 80]);
  const { rows } = await pool.query('SELECT delta_cents, balance_after_cents, kind FROM ledger WHERE player_id = $1 ORDER BY id', [p.id]);
  assert.deepEqual(rows[1], { delta_cents: -20, balance_after_cents: 80, kind: 'shot' });
  assert.equal(await count('shots', p.id), 1);
});

test('insufficient balance is refused, and stays refused for that key', async () => {
  const p = await newPlayer(19);
  const first = await shoot(p, 20, 'k');
  assert.deepEqual([first.status, first.body], [402, { error: 'insufficient_balance', balance_cents: 19 }]);
  await credit(p.id, 1);
  assert.deepEqual(await shoot(p, 20, 'k'), first);
  assert.equal(await count('shots', p.id), 0);
  assert.equal((await shoot(p, 20)).body.balance_cents, 0); // exact balance is allowed
});

test('duplicate keys return the first result and charge once', async () => {
  const p = await newPlayer(100);
  const all = await Promise.all(Array.from({ length: 20 }, () => shoot(p, 10, 'same')));
  for (const r of all) assert.deepEqual(r, all[0]);
  await shoot(p, 10);
  assert.deepEqual(await shoot(p, 10, 'same'), all[0]); // original result, not today's balance
  assert.equal(await count('shots', p.id), 2);
  assert.equal((await shoot(p, 20, 'same')).status, 422);
  const other = await newPlayer(100);
  assert.equal((await shoot(other, 10, 'same')).body.balance_cents, 90); // keys are per player
});

test('concurrent shots cannot overspend', async () => {
  const p = await newPlayer(100);
  const all = await Promise.all(Array.from({ length: 50 }, () => shoot(p, 10)));
  const ok = all.filter((r) => r.status === 200);
  assert.deepEqual(ok.map((r) => r.body.balance_cents).sort((a, b) => a - b), [0, 10, 20, 30, 40, 50, 60, 70, 80, 90]);
  assert.equal(all.filter((r) => r.status === 402).length, 40);
});

test('raw concurrent ledger writes keep a consistent running balance', async () => {
  const p = await newPlayer(1000);
  await Promise.all(Array.from({ length: 60 }, (_, i) => credit(p.id, i % 2 ? 7 : -5)));
  const { rows } = await pool.query(
    `SELECT balance_after_cents AS b, sum(delta_cents) OVER (ORDER BY id)::bigint AS s FROM ledger WHERE player_id = $1`, [p.id]);
  assert.equal(rows.length, 61);
  for (const r of rows) assert.equal(r.b, r.s);
});

test('database refuses negative balances, forged balances and ledger edits', async () => {
  const p = await newPlayer(50);
  await assert.rejects(credit(p.id, -51), { constraint: 'ledger_balance_not_negative' });
  await pool.query("INSERT INTO ledger (player_id, delta_cents, balance_after_cents, kind) VALUES ($1, 1, 999999, 'adjust')", [p.id]);
  assert.equal((await post('/api/session', {}, { token: p.token })).body.balance_cents, 51);
  for (const sql of ['UPDATE ledger SET delta_cents = 1', 'DELETE FROM ledger', 'TRUNCATE ledger']) {
    await assert.rejects(pool.query(sql), /append-only/);
  }
  await assert.rejects(transaction(pool, async (db) => {
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await credit(p.id, 1, db);
  }), /READ COMMITTED/);
});

test('bet step is derived by the server for every allowed bet', async () => {
  const p = await newPlayer(1000);
  for (const [step, bet] of BET_STEPS.entries()) {
    const r = await post('/api/shot', { bet_cents: bet, bet_step: 99 }, { token: p.token, key: `b${bet}` });
    assert.deepEqual([r.status, r.body.bet_step], [200, step]);
  }
});

test('ledger accepts only the listed kinds', async () => {
  const p = await newPlayer();
  const add = (kind) => pool.query('INSERT INTO ledger (player_id, delta_cents, kind) VALUES ($1, 1, $2)', [p.id, kind]);
  for (const kind of ['shot', 'win', 'deposit', 'payout', 'adjust', 'reserve', 'release']) await add(kind);
  for (const kind of ['seed', 'WIN', '']) await assert.rejects(add(kind), { constraint: 'ledger_kind_check' });
});

test('expired sessions are refused, then deleted; old shot requests are pruned', async () => {
  const [old, fresh] = [await newPlayer(100), await newPlayer(100)];
  for (const p of [old, fresh]) await shoot(p, 10, 'k');
  const age = (id, days) => Promise.all([
    pool.query("UPDATE sessions SET last_seen = now() - $2 * interval '1 day' WHERE player_id = $1", [id, days]),
    pool.query("UPDATE shot_requests SET created_at = now() - $2 * interval '1 day' WHERE player_id = $1", [id, days]),
  ]);
  await age(old.id, 30.01);
  await age(fresh.id, 29.9);
  assert.equal((await shoot(old, 10)).status, 401);
  assert.equal((await post('/api/session', {}, { token: old.token })).status, 401);
  const removed = await cleanup(pool);
  assert.ok(removed.sessions >= 1 && removed.shotRequests >= 1);
  for (const table of ['sessions', 'shot_requests']) {
    assert.deepEqual([await count(table, old.id), await count(table, fresh.id)], [0, 1], table);
  }
  assert.equal(await count('ledger', old.id), 2); // money history is never pruned
  assert.equal((await shoot(fresh, 10)).status, 200);
});

test('real limits: 40 shots a second per player, 5 session calls a minute per IP', async () => {
  const [a, b] = [await newPlayer(1000), await newPlayer(1000)];
  const limited = createApp(pool).listen(0, '127.0.0.1');
  await new Promise((r) => limited.once('listening', r));
  const to = `http://127.0.0.1:${limited.address().port}`;
  const fire = (p, key = randomUUID()) => post('/api/shot', { bet_cents: 1 }, { token: p.token, key, to });
  try {
    const burst = await Promise.all(Array.from({ length: 60 }, (_, i) => fire(a, `r${i}`)));
    assert.equal(burst.filter((r) => r.status === 200).length, 40);
    assert.equal(burst.filter((r) => r.status === 429).length, 20);
    assert.equal(await count('shots', a.id), 40);
    assert.equal((await fire(b)).status, 200); // another player is unaffected
    await new Promise((r) => setTimeout(r, 1050));
    // A limited shot was not charged or remembered, so its key still works.
    assert.equal((await fire(a, `r${burst.findIndex((r) => r.status === 429)}`)).status, 200);

    const calls = [];
    for (let i = 0; i < 7; i++) calls.push((await post('/api/session', {}, { token: a.token, to })).status);
    assert.deepEqual(calls, [200, 200, 200, 200, 200, 429, 429]);
  } finally {
    limited.closeAllConnections();
    limited.close();
  }
});

test('IPv6 addresses are limited per /64', () => {
  assert.equal(ipKey('::ffff:10.0.0.1'), '10.0.0.1');
  assert.equal(ipKey('2001:db8:1:2:aaaa::1'), ipKey('2001:0db8:1:2:bbbb:0:0:9'));
  assert.notEqual(ipKey('2001:db8:1:2::1'), ipKey('2001:db8:1:3::1'));
  assert.equal(ipKey('::1'), '0:0:0:0');
});
