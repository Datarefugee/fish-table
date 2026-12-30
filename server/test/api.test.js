// Runs against a real Postgres: TEST_DATABASE_URL=postgres://... npm test
// Use a throwaway database; the ledger is append-only, so test rows stay in it.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { BET_STEPS, createApp, MULTIPLIERS, STARTING_COINS } from '../app.js';
import { cleanup } from '../cleanup.js';
import { addToLedger, applySchema, createPool, transaction } from '../db.js';
import { ipKey } from '../rate-limit.js';
import { sessionReport } from '../report.js';

if (!process.env.TEST_DATABASE_URL) throw new Error('Set TEST_DATABASE_URL to a throwaway database');

const NONE = { limit: 1e9, windowMs: 1000 };
const PASSWORD = 'correct horse';
const servers = [];
let pool, base;

async function listen(limits) {
  const server = createApp(pool, limits).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}
before(async () => {
  pool = createPool(process.env.TEST_DATABASE_URL);
  await applySchema(pool);
  await applySchema(pool); // must be repeatable
  base = await listen({ shot: NONE, result: NONE, login: NONE });
});
after(async () => {
  for (const s of servers) {
    s.closeAllConnections();
    s.close();
  }
  await pool.end();
});

async function call(method, path, body, { token, key, to = base } = {}) {
  const res = await fetch(to + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token && { Authorization: `Bearer ${token}` }),
      ...(key && { 'Idempotency-Key': key }),
    },
    body: body === undefined || typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}
const post = (path, body, options) => call('POST', path, body, options);

const newName = () => `t_${randomUUID().slice(0, 12)}`;
/** A new player holding exactly `coins`. */
async function newPlayer(coins = STARTING_COINS) {
  const username = newName();
  const { status, body } = await post('/api/signup', { username, password: PASSWORD });
  assert.equal(status, 201);
  const { rows: [{ id }] } = await pool.query('SELECT id FROM players WHERE username = $1', [username]);
  if (coins !== STARTING_COINS) await addToLedger(pool, id, coins - STARTING_COINS, 'adjust', 'test');
  return { username, token: body.token, id };
}
const shoot = (p, bet, key = randomUUID()) => post('/api/shot', { bet }, { token: p.token, key });
const report = (p, results) => post('/api/results', { results }, { token: p.token });
const balance = async (p) => (await call('GET', '/api/me', undefined, { token: p.token })).body.balance;
const count = async (table, id) => (await pool.query(`SELECT count(*) AS n FROM ${table} WHERE player_id = $1`, [id])).rows[0].n;

test('signup gives 1000 coins once; login, me and logout work', async () => {
  const username = newName();
  const made = await post('/api/signup', { username, password: PASSWORD });
  assert.deepEqual([made.status, made.body.balance, made.body.username], [201, 1000, username]);
  const { rows } = await pool.query('SELECT l.delta, l.kind, l.note FROM ledger l JOIN players p ON p.id = l.player_id WHERE username = $1', [username]);
  assert.deepEqual(rows, [{ delta: 1000, kind: 'adjust', note: 'starting coins' }]);

  assert.equal((await post('/api/signup', { username: username.toUpperCase(), password: PASSWORD })).status, 409);
  const login = await post('/api/login', { username: username.toUpperCase(), password: PASSWORD });
  assert.deepEqual([login.status, login.body.balance], [200, 1000]);
  assert.notEqual(login.body.token, made.body.token);
  const wrong = await post('/api/login', { username, password: 'wrong password' });
  const nobody = await post('/api/login', { username: newName(), password: PASSWORD });
  assert.equal(wrong.status, 401);
  assert.deepEqual(wrong, nobody); // does not reveal which usernames exist

  assert.equal((await post('/api/logout', {}, { token: login.body.token })).status, 200);
  assert.equal((await call('GET', '/api/me', undefined, { token: login.body.token })).status, 401);
  assert.equal((await call('GET', '/api/me', undefined, { token: made.body.token })).status, 200);
});

test('bad credentials formats are refused, and secrets are stored hashed', async () => {
  for (const [username, password] of [['ab', PASSWORD], ['a b c', PASSWORD], [5, PASSWORD], ['okname', 'short'], ['okname', undefined], ['okname', 'x'.repeat(201)], ['okname', ['12345678']]]) {
    assert.equal((await post('/api/signup', { username, password })).status, 400);
  }
  const [a, b] = [await newPlayer(), await newPlayer()];
  const { rows } = await pool.query('SELECT password_hash, token FROM players p JOIN sessions s ON s.player_id = p.id WHERE p.id = ANY($1)', [[a.id, b.id]]);
  assert.notEqual(rows[0].password_hash, rows[1].password_hash); // same password, different salt
  for (const r of rows) assert.ok(!r.password_hash.includes(PASSWORD) && r.token !== a.token && r.token !== b.token);
});

test('same new username requested at once creates one player', async () => {
  const username = newName();
  const all = await Promise.all(Array.from({ length: 6 }, () => post('/api/signup', { username, password: PASSWORD })));
  assert.deepEqual(all.map((r) => r.status).sort(), [201, 409, 409, 409, 409, 409]);
});

test('every game route requires a session', async () => {
  for (const token of [undefined, 'bad']) {
    assert.equal((await call('GET', '/api/me', undefined, { token })).status, 401);
    for (const path of ['/api/shot', '/api/results', '/api/logout']) assert.equal((await post(path, {}, { token, key: 'k' })).status, 401);
  }
});

test('shot requires a valid bet and a key', async () => {
  const p = await newPlayer();
  assert.equal((await post('/api/shot', { bet: 1 }, { token: p.token })).status, 400);
  assert.equal((await shoot(p, 1, 'x'.repeat(201))).status, 400);
  for (const bet of [0, -5, 1.5, 3, 4, 21, 100, '10', [10], true, null, undefined, 1e300]) assert.equal((await shoot(p, bet)).status, 400);
  assert.equal((await post('/api/shot', '{bad', { token: p.token, key: 'k' })).status, 400);
  assert.equal(await count('shots', p.id), 0);
});

test('shot debits the ledger and derives the bet step itself', async () => {
  const p = await newPlayer();
  let expected = 1000;
  for (const [step, bet] of BET_STEPS.entries()) {
    const r = await post('/api/shot', { bet, bet_step: 99 }, { token: p.token, key: `b${bet}` });
    expected -= bet;
    assert.deepEqual([r.status, r.body.bet_step, r.body.balance], [200, step, expected]);
  }
  assert.equal(await count('shots', p.id), BET_STEPS.length);
});

test('insufficient balance is refused, and stays refused for that key', async () => {
  const p = await newPlayer(19);
  const first = await shoot(p, 20, 'k');
  assert.deepEqual([first.status, first.body.error, first.body.balance], [402, 'insufficient_balance', 19]);
  await addToLedger(pool, p.id, 1, 'adjust', 'test');
  assert.deepEqual(await shoot(p, 20, 'k'), first);
  assert.equal(await count('shots', p.id), 0);
  assert.equal((await shoot(p, 20)).body.balance, 0); // exact balance is allowed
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
  assert.equal((await shoot(other, 10, 'same')).body.balance, 90); // keys are per player
});

test('concurrent shots cannot overspend', async () => {
  const p = await newPlayer(100);
  const all = await Promise.all(Array.from({ length: 50 }, () => shoot(p, 10)));
  const ok = all.filter((r) => r.status === 200);
  assert.deepEqual(ok.map((r) => r.body.balance).sort((a, b) => a - b), [0, 10, 20, 30, 40, 50, 60, 70, 80, 90]);
  assert.equal(all.filter((r) => r.status === 402).length, 40);
});

test('results are logged, and captures win bet x multiplier exactly once', async () => {
  const p = await newPlayer(1000);
  const ids = [];
  for (let i = 0; i < 3; i++) ids.push((await shoot(p, 10)).body.shot_id);
  const results = [
    { shot_id: ids[0], species: null, captured: false },
    { shot_id: ids[1], species: 'turtle', captured: false },
    { shot_id: ids[2], species: 'shark', captured: true },
  ];
  assert.equal((await report(p, results)).body.balance, 970 + 10 * MULTIPLIERS.shark);
  const { rows } = await pool.query('SELECT species, hit, captured FROM shots WHERE player_id = $1 ORDER BY id', [p.id]);
  assert.deepEqual(rows, [
    { species: null, hit: false, captured: false },
    { species: 'turtle', hit: true, captured: false },
    { species: 'shark', hit: true, captured: true },
  ]);
  // Repeats, at once or with a better story, change nothing.
  await Promise.all(Array.from({ length: 10 }, () => report(p, results)));
  await report(p, [{ shot_id: ids[0], species: 'dragon', captured: true }]);
  assert.equal(await balance(p), 970 + 10 * MULTIPLIERS.shark);
});

test("nobody can report another player's shot or a malformed result", async () => {
  const [a, b] = [await newPlayer(), await newPlayer()];
  const { shot_id } = (await shoot(a, 20)).body;
  await report(b, [{ shot_id, species: 'dragon', captured: true }]);
  assert.deepEqual([await balance(a), await balance(b)], [980, 1000]);
  const ok = { shot_id, species: 'minnow', captured: true };
  for (const bad of [{ ...ok, species: 'whale' }, { ...ok, species: 'toString' }, { ...ok, species: null }, { ...ok, captured: 1 }, { ...ok, shot_id: '1' }, null]) {
    assert.equal((await report(a, [ok, bad])).status, 400);
  }
  assert.equal((await report(a, Array(51).fill(ok))).status, 400);
  assert.equal((await post('/api/results', {}, { token: a.token })).status, 400);
  assert.equal(await balance(a), 980); // a bad batch saves none of it
});

test('raw concurrent ledger writes keep a consistent running balance', async () => {
  const p = await newPlayer(1000);
  await Promise.all(Array.from({ length: 60 }, (_, i) => addToLedger(pool, p.id, i % 2 ? 7 : -5, 'adjust', 'test')));
  const { rows } = await pool.query(
    'SELECT balance_after AS b, sum(delta) OVER (ORDER BY id)::bigint AS s FROM ledger WHERE player_id = $1', [p.id]);
  assert.equal(rows.length, 61);
  for (const r of rows) assert.equal(r.b, r.s);
});

test('database refuses negative or forged balances, other kinds and ledger edits', async () => {
  const p = await newPlayer(50);
  await assert.rejects(addToLedger(pool, p.id, -51, 'adjust'), { constraint: 'ledger_balance_not_negative' });
  await pool.query("INSERT INTO ledger (player_id, delta, balance_after, kind) VALUES ($1, 1, 999999, 'adjust')", [p.id]);
  assert.equal(await balance(p), 51);
  for (const kind of ['deposit', 'payout', 'reserve', 'release', '']) await assert.rejects(addToLedger(pool, p.id, 1, kind), { constraint: 'ledger_kind_check' });
  for (const sql of ['UPDATE ledger SET delta = 1', 'DELETE FROM ledger', 'TRUNCATE ledger']) await assert.rejects(pool.query(sql), /append-only/);
  await assert.rejects(transaction(pool, async (db) => {
    await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await addToLedger(db, p.id, 1, 'adjust');
  }), /READ COMMITTED/);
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
  await cleanup(pool);
  for (const table of ['sessions', 'shot_requests']) assert.deepEqual([await count(table, old.id), await count(table, fresh.id)], [0, 1], table);
  assert.equal((await shoot(fresh, 10)).status, 200);
  // An expired session is no longer a lost account.
  assert.equal((await post('/api/login', { username: old.username, password: PASSWORD })).body.balance, 90);
  assert.equal((await sessionReport(pool, old.username))[0].shots, 1); // and its report survives
});

test('real limits: 40 shots a second per player, 5 log-ins a minute per IP', async () => {
  const [a, b] = [await newPlayer(1000), await newPlayer(1000)];
  const to = await listen();
  const fire = (p, key = randomUUID()) => post('/api/shot', { bet: 1 }, { token: p.token, key, to });
  const burst = await Promise.all(Array.from({ length: 60 }, (_, i) => fire(a, `r${i}`)));
  assert.equal(burst.filter((r) => r.status === 200).length, 40);
  assert.equal(burst.filter((r) => r.status === 429).length, 20);
  assert.equal(await count('shots', a.id), 40);
  assert.equal((await fire(b)).status, 200); // another player is unaffected
  await new Promise((r) => setTimeout(r, 1050));
  // A limited shot was not charged or remembered, so its key still works.
  assert.equal((await fire(a, `r${burst.findIndex((r) => r.status === 429)}`)).status, 200);

  const calls = [];
  for (let i = 0; i < 6; i++) calls.push((await post(i % 2 ? '/api/login' : '/api/signup', { username: a.username, password: PASSWORD }, { to })).status);
  assert.deepEqual(calls, [409, 200, 409, 200, 409, 429]);
});

test('IPv6 addresses are limited per /64', () => {
  assert.equal(ipKey('::ffff:10.0.0.1'), '10.0.0.1');
  assert.equal(ipKey('2001:db8:1:2:aaaa::1'), ipKey('2001:0db8:1:2:bbbb:0:0:9'));
  assert.notEqual(ipKey('2001:db8:1:2::1'), ipKey('2001:db8:1:3::1'));
});

test('session report: hit rate, return and flags', async () => {
  const p = await newPlayer();
  /** Adds shots straight to the database: [count, bet, species, captured]. */
  const add = (session, ...groups) => Promise.all(groups.map(([n, bet, species, captured]) => pool.query(
    `INSERT INTO shots (player_id, session_id, bet, species, hit, captured)
     SELECT $1, $2, $3, $4, $5, $6 FROM generate_series(1, $7)`,
    [p.id, session, bet, species, species !== null, captured, n])));
  const [honest, liar, short] = [-1, -2, -3].map((i) => i * 1000 - p.id);
  await add(honest, [980, 10, 'minnow', false], [10, 10, null, false], [10, 10, 'shark', true], [146, 10, 'minnow', true]);
  await add(liar, [500, 20, 'shark', false], [500, 20, 'shark', true]);
  await add(short, [5, 1, 'dragon', true]);
  await pool.query('INSERT INTO shots (player_id, session_id, bet) VALUES ($1, $2, 10)', [p.id, honest]);
  const by = Object.fromEntries((await sessionReport(pool, p.username)).map((r) => [r.session, r]));

  assert.deepEqual([by[honest].shots, by[honest].unreported], [1147, 1]);
  assert.ok(Math.abs(by[honest].hitRate - 1136 / 1146) < 1e-9);
  assert.ok(Math.abs(by[honest].measuredReturn - (10 * 50 + 146 * 3) / 1146) < 1e-9);
  assert.equal(by[honest].check, 'ok');
  assert.equal(by[liar].check, 'return too high');
  assert.equal(by[short].check, 'too few shots');
});
