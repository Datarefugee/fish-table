# Fish Cannon

A coins-only arcade game. Every player starts with 1,000 free coins. Coins have no cash value: they can't be bought, sold or cashed out.

It needs Node 22+ and an empty Postgres (14+) database:

    export DATABASE_URL=postgres://user:password@localhost:5432/fish_cannon
    npm run dev     # installs packages, then runs the API and the game

`npm run build` type-checks, runs the RTP check below and fails if any bet step is out of range. After it, `npm start` in `server/` serves the game and the API together.

## Capture model

Each species has fixed HP: minnow 1, clownfish 2, puffer 4, turtle 8, shark 18, dragon 40. Every shot that lands takes exactly 1 HP, at every bet. The bet only scales the win. Once a fish is at zero HP, each further hit is one capture roll:

    p = RTP × rtpBias × norm / (multiplier − RTP × rtpBias × norm × HP), at most 1

- A failed roll leaves the fish at zero HP, so the next hit rolls again. That is what the formula assumes: a capture takes HP + 1/p hits on average, so a fish fought to the end returns RTP × rtpBias × norm per hit.
- `norm` is one number per bet step, found by the simulator. It makes up for shots that earn nothing: misses, and hits on fish that then swim away. The return over all shots fired then comes out at RTP.
- Because of `norm`, the chance per roll differs a little between bets. HP never does.
- `norm` lives in `src/calibration.json`. After changing fish, cannon, spawn or multiplier settings, run `npm run calibrate`.

The game shows the hits left on the locked fish, or else the one nearest the crosshair. Fish redden as they lose HP, and pulse gold at zero.

`npm run calibrate` stops without saving if any hit rate moved 0.005 or more between its last two rounds.

The simulator runs the same rules code as the game, collisions included (`World.update()` in `src/core.ts`). Its reference player uses auto-fire with target lock.

### Live hit rate

The game logs its real hit rate per bet step to the console every 60 seconds, and warns when a step with at least 500 finished shots is more than 2 points away from `src/calibration.json`. Open the game with `?debug` or `#debug` to see it on screen. Styles that miss more often, such as auto-fire without lock at bet 20, can set off the warning too.

"RTP per shot fired" values each simulated roll at its capture chance × multiplier. "Paid out by the rolls" adds up the actual random wins; it has the same average but is much noisier because of the rare x150.

## Server

`server/` is an Express + Postgres API. It needs the `src/` folder beside it, because both read `src/bet-steps.json` and `src/multipliers.json`.

    cd server && npm install
    npm run seed                 # test player with 100000 coins; prints a password and a token
    npm start
    npm run report               # every player's newest sessions
    npm run report -- username   # one player's
    TEST_DATABASE_URL=postgres://.../throwaway npm test

- The server holds the balance. The browser stores only the login token.
- `POST /api/signup` and `/api/login` take `{"username", "password"}`. 5 requests a minute per IP, both together. Passwords are stored as salted scrypt hashes. There is no password reset.
- `POST /api/shot` debits one shot. It needs a bearer token, an `Idempotency-Key` header and `{"bet"}` matching a bet step. 40 requests a second per player.
- `POST /api/results` stores how shots ended: `{"results": [{"shot_id", "species", "captured"}]}`, with `species` null for a miss. The server works out the win. Each shot takes one result.
- `GET /api/me` and `POST /api/logout` do what they say.
- Sessions expire after 30 days without use. A daily job deletes them, and idempotency records older than 30 days. Shots and the ledger are kept.
- Behind a reverse proxy, set `TRUST_PROXY` to the number of proxies, or all players share one IP limit. Rate limits are counted per server process. Use HTTPS in public, as passwords are sent to the server.

### Session report

One row per login: shots, hit rate against the calibrated one, measured return against 0.95, and how far ordinary luck can move the return. A session is flagged when its return is more than 4 times that above 0.95, or its hit rate is more than 5 points above the calibrated one. Below 500 shots it only says "too few shots".

Captures are decided in the browser, and the server believes what it is told. The report can show a cheat afterwards; it cannot stop one.

## RTP check

This section is written by `npm run sim`.

<!-- sim:start -->
Target 0.95 ±1% (0.9405 to 0.9595). 640,000 shots per bet step.

| Bet | Shots/sec | RTP per shot fired | Std. error | RTP per hit | Hit rate | Shots per capture | Paid out by the rolls | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 8 | **0.9525** | 0.0022 | 1.0147 | 93.9% | 7.4 | 0.952 ± 0.005 | PASS |
| 2 | 9 | **0.9517** | 0.0026 | 1.0240 | 92.9% | 7.6 | 0.961 ± 0.006 | PASS |
| 5 | 10 | **0.9520** | 0.0019 | 0.9896 | 96.2% | 7.8 | 0.949 ± 0.006 | PASS |
| 10 | 11 | **0.9505** | 0.0016 | 0.9946 | 95.6% | 8.1 | 0.945 ± 0.006 | PASS |
| 20 | 12 | **0.9458** | 0.0026 | 0.9737 | 97.1% | 8.3 | 0.949 ± 0.006 | PASS |

"lock, minnows only" must return between 0.9405 and 0.98:

| Bet | RTP per shot fired | Std. error | Hit rate | Allowed | Paid out by the rolls | Result |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | **0.9112** | 0.0024 | 93.3% | 0.9405 to 0.98 | 0.911 ± 0.005 | **FAIL** |
| 2 | **0.9164** | 0.0028 | 92.4% | 0.9405 to 0.98 | 0.915 ± 0.006 | **FAIL** |
| 5 | **0.9260** | 0.0026 | 96.5% | 0.9405 to 0.98 | 0.924 ± 0.006 | **FAIL** |
| 10 | **0.9210** | 0.0021 | 95.9% | 0.9405 to 0.98 | 0.921 ± 0.006 | **FAIL** |
| 20 | **0.9268** | 0.0029 | 97.9% | 0.9405 to 0.98 | 0.923 ± 0.006 | **FAIL** |

Hits to bring a fish to zero HP, measured on every fish that got there:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x150 |
| --- | --- | --- | --- | --- | --- | --- |
| HP | 1 | 2 | 4 | 8 | 18 | 40 |
| 1 | 1.00 | 2.00 | 4.00 | 8.00 | 18.00 | 40.00 |
| 2 | 1.00 | 2.00 | 4.00 | 8.00 | 18.00 | 40.00 |
| 5 | 1.00 | 2.00 | 4.00 | 8.00 | 18.00 | 40.00 |
| 10 | 1.00 | 2.00 | 4.00 | 8.00 | 18.00 | 40.00 |
| 20 | 1.00 | 2.00 | 4.00 | 8.00 | 18.00 | 40.00 |

Capture chance per roll, once at zero HP:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x150 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 85.78% | 58.32% | 27.38% | 12.86% | 4.24% | 1.05% |
| 2 | 82.54% | 55.77% | 26.22% | 12.33% | 4.09% | 1.02% |
| 5 | 74.01% | 49.20% | 23.22% | 10.96% | 3.68% | 0.94% |
| 10 | 71.52% | 47.32% | 22.35% | 10.56% | 3.56% | 0.91% |
| 20 | 67.02% | 43.97% | 20.81% | 9.85% | 3.35% | 0.87% |

Average hits to capture a fish fought to the end (HP + 1 / chance):

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x150 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 2.2 | 3.7 | 7.7 | 15.8 | 41.6 | 135.0 |
| 2 | 2.2 | 3.8 | 7.8 | 16.1 | 42.5 | 137.9 |
| 5 | 2.4 | 4.0 | 8.3 | 17.1 | 45.1 | 146.6 |
| 10 | 2.4 | 4.1 | 8.5 | 17.5 | 46.1 | 149.5 |
| 20 | 2.5 | 4.3 | 8.8 | 18.2 | 47.9 | 155.4 |

Shots spent per capture, counting misses and fish that got away:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x150 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 2.4 | 4.2 | 9.0 | 20.1 | 87.6 | 373.8 |
| 2 | 2.5 | 4.3 | 9.1 | 20.1 | 76.4 | 299.9 |
| 5 | 2.5 | 4.4 | 9.3 | 20.0 | 74.4 | 302.3 |
| 10 | 2.6 | 4.5 | 9.4 | 20.1 | 71.3 | 276.1 |
| 20 | 2.6 | 4.6 | 9.4 | 20.3 | 66.6 | 250.4 |

RTP per shot fired for other ways of playing (hit rate in brackets; information only, not part of the check):

| Style | Bet 1 | Bet 2 | Bet 5 | Bet 10 | Bet 20 |
| --- | --- | --- | --- | --- | --- |
| auto-fire, no lock | 0.801 (84%) | 0.795 (82%) | 0.864 (91%) | 0.855 (90%) | 0.904 (94%) |
| aiming by hand | 0.892 (93%) | 0.896 (93%) | 0.930 (97%) | 0.922 (96%) | 0.923 (97%) |
| lock, biggest fish only | 1.031 (97%) | 1.030 (96%) | 0.996 (98%) | 1.004 (97%) | 0.971 (97%) |
| minnows only, clear shots only | 0.730 (82%) | 0.708 (80%) | 0.752 (92%) | 0.740 (92%) | 0.751 (97%) |
<!-- sim:end -->
