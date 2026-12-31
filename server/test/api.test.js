// Runs against a real Postgres: TEST_DATABASE_URL=postgres://... npm test
// Use a throwaway database; the ledger is append-only, so test rows stay in it.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { after, before, test } from 'node:test';
import { ensureAdmin } from '../admin.js';
import { createApp, STARTING_COINS } from '../app.js';
import { tierOf } from '../../src/celebrate.ts';
import { backupConfig, backupIfDue } from '../backup.js';
import { cleanup } from '../cleanup.js';
import { addToLedger, applySchema, createPool, transaction } from '../db.js';
import { boardsFor, botDays, ENOUGH_PLAYERS, leaderboards, rank } from '../leaderboard.js';
import { ipKey } from '../rate-limit.js';
import { sessionReport } from '../report.js';
import { BET_STEPS, CALIBRATION, CHANCES, COSMETICS, DAILY, HP, MULTIPLIERS, ODDS, prize } from '../rules.js';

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
  base = await listen({ shot: NONE, login: NONE });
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
const MISS = { species: null, hit: false, captured: false };
const caught = (species) => ({ species, hit: true, captured: true });
const shoot = (p, bet, key = randomUUID(), outcome = MISS) => post('/api/shot', { bet, ...outcome }, { token: p.token, key });
const balance = async (p) => (await call('GET', '/api/me', undefined, { token: p.token })).body.balance;
const count = async (table, id) => (await pool.query(`SELECT count(*) AS n FROM ${table} WHERE player_id = $1`, [id])).rows[0].n;

test('signup gives 500 coins once; login, me and logout work', async () => {
  const username = newName();
  const made = await post('/api/signup', { username, password: PASSWORD });
  assert.deepEqual([made.status, made.body.balance, made.body.username], [201, 500, username]);
  const { rows } = await pool.query('SELECT l.delta, l.kind, l.note FROM ledger l JOIN players p ON p.id = l.player_id WHERE username = $1', [username]);
  assert.deepEqual(rows, [{ delta: 500, kind: 'adjust', note: 'starting coins' }]);

  assert.equal((await post('/api/signup', { username: username.toUpperCase(), password: PASSWORD })).status, 409);
  const login = await post('/api/login', { username: username.toUpperCase(), password: PASSWORD });
  assert.deepEqual([login.status, login.body.balance], [200, 500]);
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
    for (const path of ['/api/me', '/api/online', '/api/leaderboard', '/api/admin/report', '/api/admin/player']) assert.equal((await call('GET', path, undefined, { token })).status, 401);
    for (const path of ['/api/shot', '/api/logout', '/api/daily', '/api/shop/buy', '/api/shop/wear', '/api/admin/adjust']) assert.equal((await post(path, {}, { token, key: 'k' })).status, 401);
  }
});

test('shot requires a valid bet and a key', async () => {
  const p = await newPlayer();
  assert.equal((await post('/api/shot', { bet: 1, ...MISS }, { token: p.token })).status, 400);
  assert.equal((await shoot(p, 1, 'x'.repeat(201))).status, 400);
  for (const bet of [0, -5, 1.5, 3, 4, 21, 100, '10', [10], true, null, undefined, 1e300]) assert.equal((await shoot(p, bet)).status, 400);
  assert.equal((await post('/api/shot', '{bad', { token: p.token, key: 'k' })).status, 400);
  assert.equal(await count('shots', p.id), 0);
});

test('a miss debits the bet at every step', async () => {
  const p = await newPlayer();
  let expected = 500;
  for (const bet of BET_STEPS) {
    const r = await shoot(p, bet);
    expected -= bet;
    assert.deepEqual([r.status, r.body.win, r.body.balance], [200, 0, expected]);
  }
  assert.equal(await count('shots', p.id), BET_STEPS.length);
});

test('demo: a marked account with a random name and the usual coins, that nobody can log back in to', async () => {
  const made = await post('/api/demo', {});
  assert.deepEqual([made.status, made.body.balance], [201, STARTING_COINS]);
  const signup = await post('/api/signup', { username: newName(), password: PASSWORD });
  assert.deepEqual(Object.keys(made.body).sort(), Object.keys(signup.body).sort());
  assert.equal(made.body.daily_wait_ms, signup.body.daily_wait_ms);
  assert.match(made.body.username, /^[A-Za-z]+\d{5}$/);

  const again = await post('/api/demo', {});
  assert.notEqual(again.body.username, made.body.username);
  const marks = (await pool.query('SELECT is_demo, is_admin FROM players WHERE username = ANY($1) ORDER BY id', [[made.body.username, signup.body.username]])).rows;
  assert.deepEqual(marks, [{ is_demo: true, is_admin: false }, { is_demo: false, is_admin: false }]);

  const p = { token: made.body.token };
  assert.equal((await shoot(p, 5)).body.balance, STARTING_COINS - 5);
  assert.deepEqual([(await post('/api/daily', {}, p)).status, await balance(p)], [200, STARTING_COINS - 5 + DAILY.coins]);
  // In the report only when asked for by name.
  const players = async (name) => (await sessionReport(pool, name)).map((r) => r.player);
  await shoot({ token: signup.body.token }, 5);
  const everyone = await players();
  assert.deepEqual([everyone.includes(signup.body.username), everyone.includes(made.body.username)], [true, false]);
  assert.deepEqual(await players(made.body.username), [made.body.username]);
  assert.equal((await post('/api/login', { username: made.body.username, password: PASSWORD })).status, 401);
  await post('/api/logout', {}, p);
  assert.equal((await call('GET', '/api/me', undefined, p)).status, 401);
});

test('signup, login and me all serve the calibrated capture chances', async () => {
  const p = await newPlayer();
  const login = await post('/api/login', { username: p.username, password: PASSWORD });
  const me = await call('GET', '/api/me', undefined, { token: p.token });
  for (const r of [login, me]) assert.deepEqual([r.body.odds, r.body.chances], [ODDS, CHANCES]);
  assert.deepEqual([ODDS.length, ODDS[0]], [5, CHANCES]);
  // Every bot takes fish the player has shot at, so the odds must rise to make up for it.
  for (let n = 1; n < 5; n++) assert.ok(ODDS[n].every((step, i) => step.every((c, s) => c > ODDS[n - 1][i][s])), `${n} bots`);
  assert.deepEqual([CHANCES.length, ...CHANCES.map((c) => c.length)], [5, Object.keys(MULTIPLIERS).length, Object.keys(MULTIPLIERS).length, Object.keys(MULTIPLIERS).length, Object.keys(MULTIPLIERS).length, Object.keys(MULTIPLIERS).length]);
  assert.ok(ODDS.flat(2).every((c) => c > 0 && c <= 1));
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
  assert.equal((await shoot(p, 10, 'same', caught('dragon'))).status, 422); // no second try at the outcome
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

test('the server works out the win itself, once, and stores the outcome', async () => {
  const p = await newPlayer(1000);
  await shoot(p, 10);
  await shoot(p, 10, 'hit', { species: 'turtle', hit: true, captured: false });
  // A payout in the request changes nothing.
  const send = () => shoot(p, 10, 'catch', { ...caught('shark'), win: 99999, payout: 99999, delta: 99999 });
  const all = await Promise.all(Array.from({ length: 10 }, send));
  for (const r of all) assert.deepEqual([r.status, r.body.win, r.body.balance], [200, 500, 970 + 500]);
  assert.equal(await balance(p), 970 + 500);
  const { rows } = await pool.query('SELECT bet, species, hit, captured, win FROM shots WHERE player_id = $1 ORDER BY id', [p.id]);
  assert.deepEqual(rows, [
    { bet: 10, species: null, hit: false, captured: false, win: 0 },
    { bet: 10, species: 'turtle', hit: true, captured: false, win: 0 },
    { bet: 10, species: 'shark', hit: true, captured: true, win: 500 },
  ]);
  const ledger = await pool.query("SELECT kind, delta FROM ledger WHERE player_id = $1 AND kind <> 'adjust' ORDER BY id", [p.id]);
  assert.deepEqual(ledger.rows.map((r) => [r.kind, r.delta]), [['shot', -10], ['shot', -10], ['shot', -10], ['win', 500]]);
});

test('a win cannot pay for its own bet, and every species pays its multiplier', async () => {
  const poor = await newPlayer(19);
  assert.equal((await shoot(poor, 20, 'k', caught('dragon'))).status, 402);
  assert.equal(await balance(poor), 19);
  const p = await newPlayer(1000);
  for (const [species, m] of Object.entries(MULTIPLIERS)) assert.equal((await shoot(p, 5, species, caught(species))).body.win, 5 * m);
});

test('a capture pays for every hit on the fish, not for the last bet', async () => {
  const p = await newPlayer(5000);
  const on = (fish, species, captured = false) => ({ species, hit: true, captured, fish });
  const win = async (bet, fish, species) => (await shoot(p, bet, randomUUID(), on(fish, species, true))).body.win;
  const wearDown = async (bet, fish, species) => { for (let i = 0; i < HP[species]; i++) assert.equal((await shoot(p, bet, randomUUID(), on(fish, species))).status, 200); };

  // One bet all along: bet x multiplier, as ever, also with capture rolls that failed.
  await wearDown(5, 'a.1', 'turtle');
  await shoot(p, 5, randomUUID(), on('a.1', 'turtle'));
  assert.equal(await win(5, 'a.1', 'turtle'), 5 * MULTIPLIERS.turtle);
  // Worn down at 1, rolled at 10: more than at 1, less than at 10. A failed roll does not count as wear.
  await wearDown(1, 'a.2', 'turtle');
  await shoot(p, 10, randomUUID(), on('a.2', 'turtle'));
  const mixed = await win(10, 'a.2', 'turtle');
  assert.equal(mixed, prize('turtle', 10, HP.turtle));
  assert.ok(mixed > MULTIPLIERS.turtle && mixed < 10 * MULTIPLIERS.turtle);
  // Another player's hits and another fish's do not count; hits that never arrived count as the lowest bet.
  const other = await newPlayer(5000);
  await shoot(other, 10, randomUUID(), on('a.3', 'puffer'));
  assert.equal(await win(10, 'a.3', 'puffer'), prize('puffer', 10, HP.puffer));
  for (const fish of ['', 'x'.repeat(65), "a'b", 5]) assert.equal((await shoot(p, 1, randomUUID(), on(fish, 'turtle'))).body.error, 'invalid_fish');
  assert.equal((await shoot(p, 1, randomUUID(), { ...MISS, fish: 'a.4' })).body.error, 'invalid_fish');
});

test('no order of cheap and dear shots pays better than another', () => {
  const chances = CALIBRATION.map((s) => s.chances);
  for (const [i, species] of Object.keys(MULTIPLIERS).entries()) for (const [a, wearBet] of BET_STEPS.entries()) for (const [b, rollBet] of BET_STEPS.entries()) {
    const p = chances[b][i], hp = HP[species];
    const expected = prize(species, rollBet, wearBet * hp) / (wearBet * hp + rollBet / p);
    const steady = MULTIPLIERS[species] / (hp + 1 / p);
    assert.ok(expected <= steady + 1e-9, `${species}, ${wearBet} then ${rollBet}: ${expected} against ${steady}`);
    if (a === b) assert.ok(Math.abs(expected - steady) < 1e-9);
  }
});

test('impossible outcomes are refused', async () => {
  const p = await newPlayer();
  const ok = caught('minnow');
  for (const bad of [
    { ...ok, species: 'whale' }, { ...ok, species: 'toString' }, { ...ok, species: 0 }, { ...ok, species: ['minnow'] },
    { ...ok, species: null }, { ...ok, hit: false }, { ...ok, captured: 1 }, { ...ok, hit: undefined },
    { species: null, hit: false, captured: true }, { species: null, hit: true, captured: false },
  ]) assert.equal((await shoot(p, 1, 'k', bad)).status, 400, JSON.stringify(bad));
  assert.equal(await balance(p), 500);
});

test('raw concurrent ledger writes keep a consistent running balance', async () => {
  const p = await newPlayer();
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
  const fire = (p, key = randomUUID()) => post('/api/shot', { bet: 1, ...MISS }, { token: p.token, key, to });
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
  assert.equal((await post('/api/demo', {}, { to })).status, 429); // demos share that limit
  assert.deepEqual(calls, [409, 200, 409, 200, 409, 429]);
});

test('IPv6 addresses are limited per /64', () => {
  assert.equal(ipKey('::ffff:10.0.0.1'), '10.0.0.1');
  assert.equal(ipKey('2001:db8:1:2:aaaa::1'), ipKey('2001:0db8:1:2:bbbb:0:0:9'));
  assert.notEqual(ipKey('2001:db8:1:2::1'), ipKey('2001:db8:1:3::1'));
});

test('session report: hit rate, return and 3 sigma flags', async () => {
  const p = await newPlayer();
  /** Adds shots straight to the database: [count, bet, species, captured]. */
  const add = (session, ...groups) => Promise.all(groups.map(([n, bet, species, captured]) => pool.query(
    `INSERT INTO shots (player_id, session_id, bet, species, hit, captured, win)
     SELECT $1, $2, $3, $4, $5, $6, $7 FROM generate_series(1, $8)`,
    [p.id, session, bet, species, species !== null, captured, captured ? bet * MULTIPLIERS[species] : 0, n])));
  const [honest, high, low, few, fifty, misses] = [-1, -2, -3, -4, -5, -6].map((i) => i * 1000 - p.id);
  await add(honest, [980, 10, 'minnow', false], [10, 10, null, false], [10, 10, 'shark', true], [146, 10, 'minnow', true]);
  await add(high, [500, 20, 'shark', false], [500, 20, 'shark', true]);
  await add(low, [5000, 1, 'minnow', false]);
  await add(few, [49, 1, 'dragon', true]);
  await add(fifty, [50, 1, 'dragon', true]);
  await add(misses, [60, 1, null, false]);
  const by = Object.fromEntries((await sessionReport(pool, p.username)).map((r) => [r.session, r]));

  const h = by[honest];
  assert.equal(h.shots, 1146);
  assert.ok(Math.abs(h.hitRate - 1136 / 1146) < 1e-9);
  assert.ok(Math.abs(h.measuredReturn - (10 * 50 + 146 * 3) / 1146) < 1e-9);
  assert.ok(Math.abs(h.difference - (h.measuredReturn - 0.95)) < 1e-9);
  assert.deepEqual([honest, high, low, few, fifty, misses].map((k) => [by[k].flag, by[k].fewShots]),
    [[null, false], ['high', false], ['low', false], [null, true], ['high', true], [null, true]]);
});

test('only admins can read the report', async () => {
  const p = await newPlayer();
  await shoot(p, 1);
  const read = () => call('GET', '/api/admin/report', undefined, { token: p.token });
  assert.equal((await read()).status, 403);
  await pool.query('UPDATE players SET is_admin = true WHERE id = $1', [p.id]);
  const { status, body } = await read();
  assert.equal(status, 200);
  assert.ok(body.sessions.some((r) => r.player === p.username && r.shots === 1));
  assert.ok(!JSON.stringify(body).includes('token') && !JSON.stringify(body).includes('scrypt'));
});

test('health check needs no session, and fails without the database', async () => {
  assert.deepEqual(await call('GET', '/api/health'), { status: 200, body: { status: 'ok' } });
  const broken = createPool('postgres://nobody@127.0.0.1:1/none');
  const server = createApp(broken).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  servers.push(server);
  const to = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await call('GET', '/api/health', undefined, { to })).status, 503);
  await broken.end();
});

test('admin account from settings: created, unchanged, new password, taken name', async () => {
  const name = newName();
  const login = (password) => post('/api/login', { username: name, password });
  const report = (token) => call('GET', '/api/admin/report', undefined, { token });
  assert.equal(await ensureAdmin(pool, name, 'first password'), 'created');
  const first = await login('first password');
  assert.deepEqual([first.body.balance, (await report(first.body.token)).status], [500, 200]);

  assert.equal(await ensureAdmin(pool, name.toUpperCase(), 'first password'), 'unchanged');
  assert.equal((await report(first.body.token)).status, 200); // a restart logs nobody out

  assert.match(await ensureAdmin(pool, name, 'second password'), /updated/);
  assert.equal((await report(first.body.token)).status, 401);
  assert.equal((await login('first password')).status, 401);
  assert.equal((await report((await login('second password')).body.token)).status, 200);

  // A player who took the name first must not become the admin.
  const squatter = await newPlayer();
  assert.match(await ensureAdmin(pool, squatter.username, 'real password'), /updated/);
  assert.equal((await report(squatter.token)).status, 401);
  assert.equal((await post('/api/login', { username: squatter.username, password: PASSWORD })).status, 401);

  await assert.rejects(ensureAdmin(pool, name, 'short'), /ADMIN_PASSWORD/);
  const fresh = newName();
  await Promise.all([1, 2, 3].map(() => ensureAdmin(pool, fresh, PASSWORD))); // two deploys booting at once
  assert.equal((await post('/api/login', { username: fresh, password: PASSWORD })).status, 200);
});

test('CLIENT_IP_HEADER decides whose log-ins are counted', async () => {
  const to = await listen();
  const from = (ip) => fetch(`${to}/api/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Real-IP': ip }, body: '{}',
  }).then((r) => r.status);
  process.env.CLIENT_IP_HEADER = 'X-Real-IP';
  try {
    for (let i = 0; i < 5; i++) assert.equal(await from('203.0.113.1'), 400);
    assert.equal(await from('203.0.113.1'), 429);
    assert.equal(await from('203.0.113.2'), 400);
  } finally {
    delete process.env.CLIENT_IP_HEADER;
  }
});

test('SESSION_SECRET keys the stored token hash', async () => {
  const hash = async (secret) => {
    const script = "import('./db.js').then((m) => console.log(m.hashToken('t')))";
    const { stdout } = await promisify(execFile)(process.execPath, ['-e', script], { env: { ...process.env, SESSION_SECRET: secret } });
    return stdout.trim();
  };
  const [none, a, b] = await Promise.all(['', 'a', 'b'].map(hash));
  assert.equal(new Set([none, a, b]).size, 3);
});

test('backup settings are all or nothing', () => {
  assert.equal(backupConfig({}), null);
  assert.throws(() => backupConfig({ BACKUP_BUCKET: 'b' }), /BACKUP_ENDPOINT, BACKUP_ACCESS_KEY_ID/);
});

/** Just enough S3: HEAD and PUT of whole objects, kept in memory. */
async function fakeBucket() {
  const objects = new Map();
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const path = new URL(req.url, 'http://x').pathname;
    if (req.method === 'PUT') objects.set(path, Buffer.concat(chunks));
    res.writeHead(objects.has(path) ? 200 : 404).end();
  }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  servers.push(server);
  return {
    objects,
    config: backupConfig({ BACKUP_ENDPOINT: `http://127.0.0.1:${server.address().port}`, BACKUP_BUCKET: 'b', BACKUP_ACCESS_KEY_ID: 'k', BACKUP_SECRET_ACCESS_KEY: 's' }),
  };
}

test('backup: once a day, nothing stored on failure, and it restores', async () => {
  const { objects, config } = await fakeBucket();
  const url = process.env.TEST_DATABASE_URL;
  await assert.rejects(backupIfDue(config, 'postgres://nobody@127.0.0.1:1/none'), /pg_dump failed/);
  assert.equal(objects.size, 0);

  const p = await newPlayer(777);
  await shoot(p, 10);
  const now = new Date('2030-01-02T00:30:00Z');
  const stored = await backupIfDue(config, url, { now });
  assert.equal(stored.key, 'fish-cannon/2030-01-02.dump');
  assert.equal(await backupIfDue(config, url, { now }), null);
  assert.ok(await backupIfDue(config, url, { now: new Date('2030-01-03T00:30:00Z') }));
  assert.deepEqual([...objects.keys()], ['/b/fish-cannon/2030-01-02.dump', '/b/fish-cannon/2030-01-03.dump']);

  const name = `restore_${randomUUID().slice(0, 8)}`;
  const target = new URL(url);
  target.pathname = `/${name}`;
  const dir = await mkdtemp(join(tmpdir(), 'restore-'));
  await pool.query(`CREATE DATABASE ${name}`);
  const restored = createPool(target.href);
  try {
    const file = join(dir, 'db.dump');
    await writeFile(file, objects.get('/b/fish-cannon/2030-01-02.dump'));
    await promisify(execFile)('pg_restore', ['--no-owner', '--exit-on-error', `--dbname=${target.href}`, file]);
    await applySchema(restored); // what the server does on boot
    const { rows: [last] } = await restored.query('SELECT balance_after AS b FROM ledger WHERE player_id = $1 ORDER BY id DESC LIMIT 1', [p.id]);
    assert.equal(last.b, 767);
    assert.equal((await addToLedger(restored, p.id, 3, 'adjust', 'test')).balance, 770); // still playable
    await assert.rejects(restored.query('DELETE FROM ledger'), /append-only/);
  } finally {
    await restored.end();
    await pool.query(`DROP DATABASE ${name}`);
    await rm(dir, { recursive: true, force: true });
  }
});

test('admin credit and debit', async () => {
  const [admin, p] = [await newPlayer(), await newPlayer(100)];
  const adjust = (body, token = admin.token, key = randomUUID()) => post('/api/admin/adjust', body, { token, key });
  const look = (name, token = admin.token) => call('GET', `/api/admin/player?username=${encodeURIComponent(name)}`, undefined, { token });
  const good = { username: p.username, delta: 50, note: 'prize' };
  assert.deepEqual([(await adjust(good)).status, (await look(p.username)).status], [403, 403]);
  await pool.query('UPDATE players SET is_admin = true WHERE id = $1', [admin.id]);
  assert.equal((await adjust(good, p.token)).status, 403); // a player cannot pay themselves

  const credit = await adjust({ ...good, username: ` ${p.username.toUpperCase()} `, note: '  prize ' });
  assert.deepEqual([credit.status, credit.body.username, credit.body.balance], [200, p.username, 150]);
  assert.equal((await adjust({ ...good, delta: -30, note: 'mistake' })).body.balance, 120);
  assert.deepEqual([(await look(p.username)).body.balance, await balance(p)], [120, 120]);
  const { rows } = await pool.query('SELECT delta, kind, note, admin_id FROM ledger WHERE player_id = $1 AND admin_id IS NOT NULL ORDER BY id', [p.id]);
  assert.deepEqual(rows, [
    { delta: 50, kind: 'adjust', note: 'prize', admin_id: admin.id },
    { delta: -30, kind: 'adjust', note: 'mistake', admin_id: admin.id },
  ]);

  const before = await count('ledger', p.id);
  const over = await adjust({ ...good, delta: -121 });
  assert.deepEqual([over.status, over.body.error, over.body.balance], [402, 'insufficient_balance', 120]);
  for (const delta of [0, 1.5, '5', null, undefined, [5], 1e9 + 1, -1e300]) assert.equal((await adjust({ ...good, delta })).body.error, 'invalid_delta');
  for (const note of [undefined, null, '', '   ', 5, 'x'.repeat(201)]) assert.equal((await adjust({ ...good, note })).body.error, 'invalid_note');
  for (const username of ['nobody_here', '', undefined, 5, [p.username]]) assert.equal((await adjust({ ...good, username })).status, 404);
  assert.equal((await look('nobody_here')).status, 404);
  assert.equal(await count('ledger', p.id), before);

  // Debits and shots at the same moment cannot overspend.
  const all = await Promise.all([
    ...Array.from({ length: 10 }, () => adjust({ ...good, delta: -20 })),
    ...Array.from({ length: 10 }, () => shoot(p, 20)),
  ]);
  assert.equal(all.filter((r) => r.status === 200).length, 6);
  assert.equal(all.filter((r) => r.status === 500).length, 0);
  assert.equal(await balance(p), 0);
});

test('an adjustment counts once per Idempotency-Key', async () => {
  const [admin, other, p] = [await newPlayer(), await newPlayer(), await newPlayer(100)];
  await pool.query('UPDATE players SET is_admin = true WHERE id = ANY($1)', [[admin.id, other.id]]);
  const adjust = (key, change = {}, token = admin.token) =>
    post('/api/admin/adjust', { username: p.username, delta: 50, note: 'prize', ...change }, { token, key });
  const rows = await count('ledger', p.id);

  for (const key of [undefined, 'x'.repeat(201)]) assert.equal((await adjust(key)).body.error, 'invalid_idempotency_key');
  const all = await Promise.all(Array.from({ length: 10 }, () => adjust('same')));
  for (const r of all) assert.deepEqual(r, all[0]);
  assert.deepEqual([all[0].status, all[0].body.balance], [200, 150]);
  assert.deepEqual(await adjust('same'), all[0]); // later too
  assert.deepEqual([await count('ledger', p.id), await balance(p)], [rows + 1, 150]);
  for (const change of [{ delta: 51 }, { note: 'other' }, { username: other.username }]) assert.equal((await adjust('same', change)).status, 422);

  // A refused debit stays refused for its key, even once there are enough coins.
  assert.equal((await adjust('big', { delta: -160 })).status, 402);
  assert.equal((await adjust('more')).body.balance, 200);
  assert.equal((await adjust('big', { delta: -160 })).status, 402);
  assert.equal(await balance(p), 200);

  assert.equal((await adjust('same', {}, other.token)).body.balance, 250); // keys are per admin
  assert.equal((await shoot(admin, 1, 'same')).status, 200); // and apart from the admin's own shots

  // Two admins adjusting each other at once must not deadlock.
  const cross = await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2
    ? adjust(`c${i}`, { username: other.username }) : adjust(`c${i}`, { username: admin.username }, other.token))));
  assert.ok(cross.every((r) => r.status === 200));
});

const HOUR = 60 * 60 * 1000;
const daily = (p) => post('/api/daily', {}, { token: p.token });
/** A daily grant made `hours` ago. The ledger is append-only, so it is written with its old date. */
const oldDaily = (p, hours) => pool.query(
  "INSERT INTO ledger (player_id, delta, kind, created_at) VALUES ($1, $2, 'daily', now() - $3 * interval '1 hour')", [p.id, DAILY.coins, hours]);

test('daily coins: 500 once, and a second call inside 20 hours is refused', async () => {
  assert.deepEqual(DAILY, { coins: 500, below: 2000, hours: 20 });
  const p = await newPlayer(100);
  const me = async () => (await call('GET', '/api/me', undefined, { token: p.token })).body;
  assert.deepEqual([(await me()).next_daily_at, (await me()).daily_wait_ms], [null, 0]);

  const first = await daily(p);
  assert.deepEqual([first.status, first.body.balance], [200, 600]);
  assert.ok(Math.abs(new Date(first.body.next_daily_at) - Date.now() - 20 * HOUR) < 60_000);
  assert.ok(Math.abs(first.body.daily_wait_ms - 20 * HOUR) < 60_000);

  const second = await daily(p);
  assert.deepEqual([second.status, second.body.error, second.body.balance, second.body.next_daily_at], [409, 'too_soon', 600, first.body.next_daily_at]);
  assert.equal((await me()).next_daily_at, first.body.next_daily_at);
  const login = await post('/api/login', { username: p.username, password: PASSWORD });
  assert.equal(login.body.next_daily_at, first.body.next_daily_at);
  const { rows } = await pool.query("SELECT delta, balance_after FROM ledger WHERE player_id = $1 AND kind = 'daily'", [p.id]);
  assert.deepEqual(rows, [{ delta: 500, balance_after: 600 }]);
});

test('daily coins can be claimed at signup, which makes 1,000 in all', async () => {
  const p = await newPlayer();
  assert.deepEqual([await balance(p), (await daily(p)).body.balance], [500, 1000]);
  assert.equal((await daily(p)).body.error, 'too_soon');
});

test('daily coins: the 20 hours, the 2,000 limit and calls at once', async () => {
  const early = await newPlayer(100);
  await oldDaily(early, 19.99);
  assert.equal((await daily(early)).body.error, 'too_soon');
  const due = await newPlayer(100);
  await oldDaily(due, 20.01);
  assert.deepEqual([(await daily(due)).status, (await daily(due)).status], [200, 409]);

  const rich = await newPlayer(2000);
  const refused = await daily(rich);
  assert.deepEqual([refused.status, refused.body.error, refused.body.balance, refused.body.next_daily_at], [409, 'balance_too_high', 2000, null]);
  await shoot(rich, 1);
  assert.equal((await daily(rich)).body.balance, 2499); // 1,999 is under, and a refusal starts no wait

  const p = await newPlayer(100);
  const all = await Promise.all(Array.from({ length: 10 }, () => daily(p)));
  assert.equal(all.filter((r) => r.status === 200).length, 1);
  assert.equal(await balance(p), 600);
});

test('a database from before daily coins is upgraded once, on boot', async () => {
  const kinds = async () => (await pool.query("SELECT oid, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'ledger_kind_check' AND conrelid = 'ledger'::regclass")).rows;
  await pool.query('ALTER TABLE ledger DROP CONSTRAINT ledger_kind_check');
  await pool.query("ALTER TABLE ledger ADD CONSTRAINT ledger_kind_check CHECK (kind IN ('shot', 'win', 'adjust')) NOT VALID");
  const p = await newPlayer(100);
  assert.equal((await daily(p)).status, 500);
  await applySchema(pool);
  const [upgraded] = await kinds();
  assert.match(upgraded.def, /daily/);
  assert.equal((await daily(p)).body.balance, 600);
  await assert.rejects(addToLedger(pool, p.id, 1, 'gift'), { constraint: 'ledger_kind_check' });
  await applySchema(pool);
  assert.deepEqual(await kinds(), [upgraded]); // left alone the second time
});

test('a database from before cosmetics is upgraded too, and keeps its rows', async () => {
  const p = await newPlayer(1000);
  await pool.query('ALTER TABLE ledger DROP CONSTRAINT ledger_kind_check');
  await pool.query("ALTER TABLE ledger ADD CONSTRAINT ledger_kind_check CHECK (kind IN ('shot', 'win', 'adjust', 'daily')) NOT VALID");
  assert.equal((await buyItem(p, 'name-mint', 'k')).status, 500);
  assert.equal(await balance(p), 1000);
  await applySchema(pool);
  assert.equal((await buyItem(p, 'name-mint', 'k')).body.balance, 500);
});

test('the online count is of players seen in the last 90 seconds, each once', async () => {
  const [a, b] = [await newPlayer(100), await newPlayer(100)];
  await pool.query("UPDATE sessions SET last_seen = now() - interval '10 minutes'");
  const online = async (p) => (await call('GET', '/api/online', undefined, { token: p.token })).body.online;
  assert.equal(await online(a), 1); // asking is what counts a player as here
  assert.equal(await online(b), 2);
  await post('/api/login', { username: a.username, password: PASSWORD });
  assert.equal(await online(b), 2); // a second device is still one player
  await pool.query("UPDATE sessions SET last_seen = now() - interval '91 seconds' WHERE player_id = $1", [a.id]);
  assert.equal(await online(b), 1);
});

const DAY = 24 * 60 * 60 * 1000;
/** Noon on a Monday far ahead that no other test or run uses, so the board starts empty. */
function emptyWeek() {
  const day = Date.UTC(2200, 0, 6) + Math.floor(Math.random() * 40_000) * 7 * DAY; // 2200-01-06 is a Monday
  return day + DAY / 2;
}
/** Stores shots directly: each entry is a species, or null for a miss. */
async function store(p, at, shots, bet = 1) {
  await pool.query(
    `INSERT INTO shots (player_id, session_id, bet, species, hit, captured, win, created_at)
     SELECT $1, 1, $2, s, s IS NOT NULL, s IS NOT NULL, 0, $3 FROM unnest($4::text[]) WITH ORDINALITY AS t (s, n) ORDER BY n`,
    [p.id, bet, new Date(at), shots]);
}
const misses = (n) => Array(n).fill(null);

test('leaderboard: the best 50 shots in a row, the same at any bet', async () => {
  const now = emptyWeek();
  const [a, b, c] = [await newPlayer(), await newPlayer(), await newPlayer()];
  // 20 + 20 are 50 shots apart at most, the third turtle is one shot too far.
  await store(a, now, ['turtle', ...misses(48), 'turtle', 'turtle']);
  await store(b, now, ['turtle', ...misses(49), 'turtle'], 20);
  await store(c, now, misses(60));
  const { daily } = await leaderboards(pool, now);
  const scores = Object.fromEntries(daily.rows.map((r) => [r.name, r.score]));
  assert.deepEqual([scores[a.username], scores[b.username], scores[c.username]], [40, 20, undefined]);
  // A fish that was hit but got away earns nothing.
  await pool.query("INSERT INTO shots (player_id, session_id, bet, species, hit, captured, created_at) VALUES ($1, 1, 1, 'dragon', true, false, $2)", [c.id, new Date(now)]);
  assert.ok(!(await leaderboards(pool, now)).daily.rows.some((r) => r.name === c.username));
});

test('leaderboard: days split at midnight UTC, weeks add up the best 5 days', async () => {
  const monday = emptyWeek();
  const p = await newPlayer();
  await store(p, monday - DAY, ['shark']); // last week
  const days = ['puffer', 'turtle', 'minnow', 'puffer', 'clownfish', 'turtle', 'puffer'];
  for (const [i, fish] of days.entries()) await store(p, monday + i * DAY, [fish]);
  const at = async (now) => {
    const boards = boardsFor(await leaderboards(pool, now), p.id, now);
    return [boards.daily.you.score, boards.weekly.you.score];
  };
  // The same with finished days remembered, which are not asked for again.
  const finished = new Map();
  for (const i of [5, 6]) assert.deepEqual((await leaderboards(pool, monday + i * DAY, finished)).weekly.rows, (await leaderboards(pool, monday + i * DAY)).weekly.rows);
  assert.equal(finished.size, 6);
  await leaderboards(pool, monday + 7 * DAY, finished);
  assert.equal(finished.size, 0);
  assert.deepEqual(await at(monday), [10, 10]);
  assert.deepEqual(await at(monday + 2 * DAY), [3, 33]);
  assert.deepEqual(await at(monday + 6 * DAY), [10, 70]); // without the 3 and the 5
  assert.equal(boardsFor(await leaderboards(pool, monday + 7 * DAY), p.id).weekly.you, null);
  const { daily, weekly } = boardsFor(await leaderboards(pool, monday), p.id, monday);
  assert.deepEqual([daily.ends_in_ms, weekly.ends_in_ms], [DAY / 2, 6.5 * DAY]);
});

test('leaderboard: bots never take the first three places, and their scores ignore the players', async () => {
  const now = emptyWeek();
  const empty = (await leaderboards(pool, now)).daily.rows;
  assert.deepEqual(empty.slice(0, 3), [1, 2, 3].map((place) => ({ place, open: true })));
  const p = await newPlayer();
  await store(p, now, ['shark', 'shark']); // 100, more than any bot
  const after = (await leaderboards(pool, now)).daily.rows;
  assert.deepEqual([after[0].name, after[0].place, after[1].open, after[2].open], [p.username, 1, true, true]);
  const bots = (rows) => rows.filter((r) => r.bot).map((r) => [r.name, r.score]);
  assert.deepEqual(bots(after), bots(empty));

  for (let d = 0; d < 7 * 52; d++) {
    const at = now + d * DAY;
    const today = new Date(at).toISOString().slice(0, 10);
    const week = botDays(at);
    const playing = week.flatMap((b) => b.days).filter((x) => x.day === today);
    assert.ok(playing.length >= 3 && playing.length <= 4);
    assert.ok(week.every((b) => b.days.length <= 3 && b.days.every((x) => x.score >= 30 && x.score <= 80)));
    assert.equal(new Set(week.map((b) => b.name)).size, week.length);
  }
});

test('leaderboard: ties, distance to the next place, and no bots among 10 players', () => {
  const people = (...scores) => scores.map((score, id) => ({ id, name: `p${id}`, score }));
  const bots = [80, 60, 50, 40].map((score, i) => ({ name: `b${i}`, bot: true, score }));
  const rows = rank(people(90, 70, 70, 60), bots);
  assert.deepEqual(rows.map((r) => [r.place, r.name ?? 'open']), [[1, 'p0'], [2, 'open'], [3, 'open'], [4, 'b0'], [5, 'p1'], [5, 'p2'], [7, 'p3'], [8, 'b1'], [9, 'b2'], [10, 'b3']]);
  const board = { ends: 0, rows, held: new Set() };
  const you = (id) => boardsFor({ daily: board, weekly: board }, id).daily.you;
  assert.deepEqual([0, 1, 2, 3].map((id) => you(id).to_next), [0, 10, 10, 11]);
  const full = rank(people(...Array(ENOUGH_PLAYERS).fill(5)), bots);
  assert.ok(full.every((r) => !r.bot && !r.open && r.place === 1));
});

test('leaderboard: a day that is too lucky is held back, a lucky one is not', async () => {
  const now = emptyWeek();
  const [cheat, lucky] = [await newPlayer(), await newPlayer()];
  await store(cheat, now, [...Array(20).fill('dragon'), ...misses(20)]);
  await store(cheat, now + DAY, ['minnow']);
  await store(lucky, now, ['dragon', 'shark', ...misses(3)]);
  const first = await leaderboards(pool, now);
  assert.deepEqual([boardsFor(first, cheat.id).daily.you, boardsFor(first, cheat.id).daily.held], [null, true]);
  assert.deepEqual([boardsFor(first, lucky.id).daily.you.score, boardsFor(first, lucky.id).daily.held], [125, false]);
  // Only that day is lost.
  assert.equal(boardsFor(await leaderboards(pool, now + DAY), cheat.id).weekly.you.score, 3);
});

test('leaderboard: a Kraken day counts, made-up Krakens do not', async () => {
  const now = emptyWeek() + 60_000;
  const fight = (p, at, hits) => pool.query(
    "INSERT INTO shots (player_id, session_id, bet, species, hit, captured, win, created_at) SELECT $1, 1, 1, 'kraken', true, false, 0, $2 FROM generate_series(1, $3)", [p.id, new Date(at), hits]);
  const [first, late, claimed, many] = [await newPlayer(), await newPlayer(), await newPlayer(), await newPlayer()];
  // The quickest catch there can be, after a good start.
  await store(first, now, ['shark', 'turtle']);
  await fight(first, now, HP.kraken);
  await store(first, now, ['kraken']);
  // A fight that began before midnight.
  await fight(late, now - 2 * 60_000, HP.kraken);
  await store(late, now, ['kraken']);
  // Caught without the hits, and one after another.
  await store(claimed, now, ['kraken']);
  await fight(many, now, HP.kraken);
  await store(many, now, Array(4).fill('kraken'));
  const boards = await leaderboards(pool, now);
  const day = (p) => { const { you, held } = boardsFor(boards, p.id).daily; return [you?.score ?? null, held]; };
  assert.deepEqual([first, late, claimed, many].map(day), [[200, false], [200, false], [null, true], [null, true]]);
});

test('leaderboard over the API: counts stored shots, ignores claims, shows no ids', async () => {
  const to = await listen({ shot: NONE, login: NONE }); // a server of its own, as boards are kept for a few seconds
  const p = await newPlayer();
  for (const key of ['a', 'a', 'b']) await post('/api/shot', { bet: 20, ...caught('puffer'), score: 9999, points: 9999 }, { token: p.token, key });
  const { status, body } = await call('GET', '/api/leaderboard', undefined, { token: p.token, to });
  assert.equal(status, 200);
  assert.deepEqual([body.daily.you.score, body.weekly.you.score], [20, 20]); // the repeat of a counts once
  for (const { rows } of [body.daily, body.weekly]) assert.ok(rows.length <= 10 && rows.every((r) => !('id' in r)));
});

test('leaderboard: admins and test players are on no board', async () => {
  const now = emptyWeek();
  const [player, admin] = [await newPlayer(), await newPlayer()];
  const username = `Claude_Test${randomUUID().slice(0, 8)}`;
  const tester = { username, token: (await post('/api/signup', { username, password: PASSWORD })).body.token };
  tester.id = (await pool.query('SELECT id FROM players WHERE username = $1', [username])).rows[0].id;
  await pool.query('UPDATE players SET is_admin = true WHERE id = $1', [admin.id]);
  const made = (await post('/api/demo', {})).body;
  const demo = { ...made, id: (await pool.query('SELECT id FROM players WHERE username = $1', [made.username])).rows[0].id };
  for (const p of [player, admin, tester]) await store(p, now, ['turtle']);
  await store(demo, now, ['turtle', 'turtle']); // would be first
  const boards = await leaderboards(pool, now);
  for (const { rows } of [boards.daily, boards.weekly]) assert.deepEqual(rows.filter((r) => r.id).map((r) => r.name), [player.username]);
  const off = async (p) => (await call('GET', '/api/leaderboard', undefined, { token: p.token })).body.off;
  assert.deepEqual([await off(player), await off(admin), await off(tester), await off(demo)], [false, true, true, true]);
});

test('the ledger knows only the kinds of a coins-only game', async () => {
  const { rows: [{ def }] } = await pool.query("SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = 'ledger'::regclass AND conname = 'ledger_kind_check'");
  assert.deepEqual(def.match(/'\w+'/g).sort(), ["'adjust'", "'cosmetic'", "'daily'", "'shot'", "'win'"]);
});

const buyItem = (p, item, key = randomUUID(), price = COSMETICS.find((c) => c.id === item)?.price) => post('/api/shop/buy', { item, price }, { token: p.token, key });
const wearItem = (p, kind, item) => post('/api/shop/wear', { kind, item }, { token: p.token });

test('every species has a size of catch effect, and the kraken alone has the biggest', () => {
  const tiers = Object.fromEntries(Object.entries(MULTIPLIERS).map(([species, m]) => [species, tierOf(m)]));
  assert.deepEqual(tiers, { minnow: 'small', clownfish: 'small', puffer: 'medium', turtle: 'medium', shark: 'large', dragon: 'dragon', kraken: 'kraken' });
});

test('shop: buying debits the price once, hands the item over and puts it on', async () => {
  const p = await newPlayer(3000);
  const first = await buyItem(p, 'name-mint', 'one');
  assert.deepEqual([first.status, first.body.balance, first.body.cosmetics], [200, 2500, { owned: ['name-mint'], worn: { name: 'name-mint' } }]);
  assert.deepEqual(await buyItem(p, 'name-mint', 'one'), first); // a repeat gets the same answer
  const again = await buyItem(p, 'name-mint', 'two');
  assert.deepEqual([again.status, again.body.error, again.body.balance], [409, 'already_owned', 2500]);
  assert.equal((await buyItem(p, 'name-coral', 'one')).status, 422); // the key belongs to another purchase
  const { rows } = await pool.query("SELECT delta, note FROM ledger WHERE player_id = $1 AND kind = 'cosmetic'", [p.id]);
  assert.deepEqual(rows, [{ delta: -500, note: 'name-mint' }]);
  const { body } = await call('GET', '/api/me', undefined, { token: p.token });
  assert.deepEqual([body.balance, body.cosmetics], [2500, first.body.cosmetics]);
});

test('shop: not enough coins, unknown items and old prices are refused', async () => {
  const p = await newPlayer(400);
  const poor = await buyItem(p, 'name-mint', 'k');
  assert.deepEqual([poor.status, poor.body.error, poor.body.balance], [402, 'insufficient_balance', 400]);
  await addToLedger(pool, p.id, 1000, 'adjust', 'test');
  assert.equal((await buyItem(p, 'name-mint', 'k')).status, 402); // refused for good under that key
  for (const price of [1, 0, -500, '500', undefined]) assert.equal((await post('/api/shop/buy', { item: 'name-mint', price }, { token: p.token, key: randomUUID() })).status, 409);
  assert.equal((await buyItem(p, 'nope')).status, 404);
  assert.equal((await post('/api/shop/buy', { item: 'name-mint', price: 500 }, { token: p.token })).status, 400);
  assert.deepEqual([await balance(p), await count('cosmetics', p.id)], [1400, 0]);
});

test('shop: purchases at once cannot overspend or charge twice', async () => {
  const p = await newPlayer(1200);
  const same = await Promise.all(Array.from({ length: 5 }, () => buyItem(p, 'name-mint')));
  assert.deepEqual(same.map((r) => r.status).sort(), [200, 409, 409, 409, 409]);
  const q = await newPlayer(1200);
  const both = await Promise.all([buyItem(q, 'name-coral'), buyItem(q, 'trail-lagoon')]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 402]);
  assert.deepEqual([await balance(p), await balance(q)], [700, 200]);
});

test('shop: wear, switch and take off, only what is owned', async () => {
  const p = await newPlayer(5000);
  for (const item of ['name-mint', 'name-coral', 'trail-lagoon']) await buyItem(p, item);
  const worn = async (...args) => (await wearItem(p, ...args)).body.cosmetics.worn;
  assert.deepEqual(await worn('name', 'name-mint'), { name: 'name-mint', trail: 'trail-lagoon' });
  assert.deepEqual(await worn('name', null), { trail: 'trail-lagoon' });
  assert.equal((await wearItem(p, 'skin', 'skin-rose')).status, 403);
  for (const [kind, item] of [['name', 'trail-lagoon'], ['hat', null], ['name', undefined], ['name', 'nope']]) assert.equal((await wearItem(p, kind, item)).status, 400);
});

test('shop: every item has a fixed price in coins and changes only a look', () => {
  assert.deepEqual(Object.fromEntries(['name', 'trail', 'skin'].map((k) => [k, COSMETICS.filter((c) => c.kind === k).length])), { name: 3, trail: 5, skin: 5 });
  assert.equal(new Set(COSMETICS.map((c) => c.id)).size, COSMETICS.length);
  for (const c of COSMETICS) {
    assert.deepEqual(Object.keys(c), ['id', 'kind', 'label', 'price', 'colour', ...(c.finish ? ['finish'] : [])]);
    assert.ok(Number.isInteger(c.price) && c.price >= 500 && c.price <= 12_000 && /^#[0-9a-f]{6}$/.test(c.colour));
  }
  // The holograms cost more than everything else.
  const [holo, rest] = [true, false].map((h) => COSMETICS.filter((c) => (c.finish === 'holo') === h).map((c) => c.price));
  assert.ok(holo.length === 2 && Math.min(...holo) > Math.max(...rest));
});
