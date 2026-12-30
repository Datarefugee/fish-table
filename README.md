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
- **HP does not change how long a fight is.** Capturing a fish takes multiplier / (RTP × rtpBias × norm) hits on average, and HP is not in that. HP only decides how many of those hits are guaranteed wear and how many are rolls. To make a fight shorter, lower the multiplier or raise `rtpBias`; cutting HP will not do it. (HP has one side effect: it changes how much damage is lost on fish that escape, so recalibrating moves `norm` a little.)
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
| 1 | 8 | **0.9503** | 0.0026 | 1.0157 | 93.6% | 7.3 | 0.959 ± 0.005 | PASS |
| 2 | 9 | **0.9454** | 0.0031 | 1.0206 | 92.6% | 7.5 | 0.954 ± 0.005 | PASS |
| 5 | 10 | **0.9592** | 0.0025 | 1.0000 | 95.9% | 7.6 | 0.958 ± 0.006 | PASS |
| 10 | 11 | **0.9523** | 0.0031 | 1.0048 | 94.8% | 7.9 | 0.959 ± 0.006 | PASS |
| 20 | 12 | **0.9546** | 0.0030 | 0.9885 | 96.6% | 8.1 | 0.958 ± 0.006 | PASS |

Every way of playing must return between 0.93 and 1.00 per shot fired (hit rate in brackets):

| Style | Bet 1 | Bet 2 | Bet 5 | Bet 10 | Bet 20 | Result |
| --- | --- | --- | --- | --- | --- | --- |
| auto-fire + target lock | 0.950 (94%) | 0.945 (93%) | 0.959 (96%) | 0.952 (95%) | 0.955 (97%) | PASS |
| auto-fire, no lock | **0.790** (83%) | **0.791** (82%) | **0.862** (90%) | **0.859** (89%) | **0.895** (93%) | **FAIL** |
| aiming by hand | **0.896** (93%) | **0.904** (92%) | **0.928** (96%) | 0.931 (95%) | 0.939 (96%) | **FAIL** |
| lock, minnows only | **0.913** (93%) | **0.917** (92%) | **0.925** (96%) | **0.925** (95%) | **0.925** (98%) | **FAIL** |
| lock, biggest fish only | 0.982 (97%) | 0.998 (96%) | 0.983 (98%) | 0.980 (97%) | 0.968 (97%) | PASS |
| minnows only, clear shots only | **0.763** (80%) | **0.743** (79%) | **0.793** (92%) | **0.787** (92%) | **0.804** (97%) | **FAIL** |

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
| 1 | 99.15% | 65.06% | 28.58% | 12.84% | 3.46% | 0.83% |
| 2 | 96.62% | 63.14% | 27.80% | 12.51% | 3.39% | 0.81% |
| 5 | 86.66% | 55.77% | 24.74% | 11.20% | 3.10% | 0.76% |
| 10 | 85.27% | 54.76% | 24.32% | 11.02% | 3.06% | 0.75% |
| 20 | 79.52% | 50.62% | 22.58% | 10.26% | 2.88% | 0.71% |

Average hits to capture a fish fought to the end (HP + 1 / chance):

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x150 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 2.0 | 3.5 | 7.5 | 15.8 | 46.9 | 160.7 |
| 2 | 2.0 | 3.6 | 7.6 | 16.0 | 47.5 | 162.8 |
| 5 | 2.2 | 3.8 | 8.0 | 16.9 | 50.3 | 172.3 |
| 10 | 2.2 | 3.8 | 8.1 | 17.1 | 50.7 | 173.8 |
| 20 | 2.3 | 4.0 | 8.4 | 17.7 | 52.7 | 180.6 |

Shots spent per capture, counting misses and fish that got away:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x150 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 2.2 | 4.0 | 8.8 | 20.0 | 96.3 | 436.6 |
| 2 | 2.3 | 4.0 | 8.9 | 19.7 | 90.4 | 386.2 |
| 5 | 2.3 | 4.1 | 8.9 | 19.9 | 81.9 | 359.4 |
| 10 | 2.3 | 4.2 | 9.0 | 19.8 | 79.5 | 289.8 |
| 20 | 2.4 | 4.2 | 9.2 | 19.7 | 72.2 | 281.6 |

Escape rate: of the fish that took at least one hit, how many left the screen uncaptured:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x150 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 5.7% | 11.9% | 20.7% | 34.9% | 78.0% | 89.6% |
| 2 | 5.0% | 9.7% | 17.1% | 29.7% | 73.9% | 86.3% |
| 5 | 4.6% | 8.8% | 14.7% | 26.1% | 68.0% | 83.7% |
| 10 | 3.6% | 7.0% | 12.1% | 21.1% | 63.3% | 77.1% |
| 20 | 3.3% | 5.9% | 10.6% | 17.4% | 55.3% | 74.6% |
<!-- sim:end -->
