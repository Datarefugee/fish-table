# Fish Cannon

A coins-only arcade game. Every player starts with 1,000 free coins. Coins have no cash value: they can't be bought, sold or cashed out.

It needs Node 22+ and an empty Postgres (14+) database:

    export DATABASE_URL=postgres://user:password@localhost:5432/fish_cannon
    npm run dev     # installs packages, then runs the API and the game

`npm run build` type-checks, runs the RTP check below and fails if any bet step is out of range. After it, `npm start` in `server/` serves the game and the API together.

## Capture model

Each species has fixed HP: minnow 1, clownfish 1, puffer 2, turtle 4, shark 9, dragon 20. Every shot that lands takes exactly 1 HP, at every bet. The bet only scales the win. Once a fish is at zero HP, each further hit is one capture roll:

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
Target 0.95 ±1% (0.9405 to 0.9595). 1,280,000 shots per bet step.

| Bet | Shots/sec | RTP per shot fired | Std. error | RTP per hit | Hit rate | Shots per capture | Paid out by the rolls | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 8 | **0.9491** | 0.0012 | 1.0122 | 93.8% | 7.5 | 0.951 ± 0.004 | PASS |
| 2 | 9 | **0.9510** | 0.0011 | 1.0251 | 92.8% | 7.7 | 0.952 ± 0.004 | PASS |
| 5 | 10 | **0.9506** | 0.0010 | 0.9910 | 95.9% | 7.8 | 0.953 ± 0.004 | PASS |
| 10 | 11 | **0.9500** | 0.0010 | 0.9999 | 95.0% | 8.0 | 0.956 ± 0.004 | PASS |
| 20 | 12 | **0.9510** | 0.0010 | 0.9846 | 96.6% | 8.3 | 0.946 ± 0.004 | PASS |

No way of playing may return more than 1.00 per shot fired. Lock styles also have a floor (hit rate in brackets):

| Style | Bet 1 | Bet 2 | Bet 5 | Bet 10 | Bet 20 | Floor | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| auto-fire + target lock | 0.949 (94%) | 0.951 (93%) | 0.951 (96%) | 0.950 (95%) | 0.951 (97%) | 0.93 | PASS |
| lock, minnows only | **0.927** (93%) | **0.929** (92%) | 0.935 (96%) | 0.936 (95%) | 0.941 (98%) | 0.93 | **FAIL** |
| lock, biggest fish only | 0.972 (97%) | 0.978 (96%) | 0.959 (98%) | 0.960 (97%) | 0.951 (97%) | 0.93 | PASS |
| auto-fire, no lock | 0.810 (83%) | 0.809 (82%) | 0.874 (90%) | 0.869 (89%) | 0.906 (93%) | none | PASS |
| aiming by hand | 0.909 (93%) | 0.918 (92%) | 0.939 (96%) | 0.944 (95%) | 0.943 (97%) | none | PASS |
| minnows only, clear shots only | 0.784 (81%) | 0.768 (80%) | 0.836 (92%) | 0.838 (91%) | 0.864 (97%) | 0.75 (report only) | PASS |

Hits to bring a fish to zero HP, measured on every fish that got there:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x150 |
| --- | --- | --- | --- | --- | --- | --- |
| HP | 1 | 1 | 2 | 4 | 9 | 20 |
| 1 | 1.00 | 1.00 | 2.00 | 4.00 | 9.00 | 20.00 |
| 2 | 1.00 | 1.00 | 2.00 | 4.00 | 9.00 | 20.00 |
| 5 | 1.00 | 1.00 | 2.00 | 4.00 | 9.00 | 20.00 |
| 10 | 1.00 | 1.00 | 2.00 | 4.00 | 9.00 | 20.00 |
| 20 | 1.00 | 1.00 | 2.00 | 4.00 | 9.00 | 20.00 |

Capture chance per roll, once at zero HP:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x150 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 81.56% | 34.25% | 15.85% | 7.41% | 2.33% | 0.63% |
| 2 | 81.20% | 34.13% | 15.80% | 7.39% | 2.32% | 0.63% |
| 5 | 74.64% | 32.05% | 14.85% | 6.95% | 2.19% | 0.60% |
| 10 | 74.60% | 32.03% | 14.84% | 6.95% | 2.19% | 0.60% |
| 20 | 71.55% | 31.03% | 14.39% | 6.74% | 2.13% | 0.58% |

Average hits to capture a fish fought to the end (HP + 1 / chance):

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x150 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 2.2 | 3.9 | 8.3 | 17.5 | 51.9 | 178.1 |
| 2 | 2.2 | 3.9 | 8.3 | 17.5 | 52.1 | 178.5 |
| 5 | 2.3 | 4.1 | 8.7 | 18.4 | 54.6 | 187.2 |
| 10 | 2.3 | 4.1 | 8.7 | 18.4 | 54.6 | 187.2 |
| 20 | 2.4 | 4.2 | 9.0 | 18.8 | 55.9 | 191.8 |

Shots spent per capture, counting misses and fish that got away:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x150 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 2.5 | 4.3 | 9.4 | 20.9 | 79.5 | 296.3 |
| 2 | 2.5 | 4.4 | 9.4 | 20.6 | 74.8 | 289.8 |
| 5 | 2.5 | 4.4 | 9.5 | 20.5 | 73.3 | 263.2 |
| 10 | 2.5 | 4.4 | 9.5 | 20.3 | 70.2 | 240.8 |
| 20 | 2.5 | 4.5 | 9.6 | 20.4 | 69.7 | 247.4 |

Escape rate: of the fish that took at least one hit, how many left the screen uncaptured:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x150 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 7.0% | 13.0% | 22.5% | 37.5% | 75.2% | 85.7% |
| 2 | 5.8% | 11.0% | 18.5% | 31.6% | 69.9% | 83.1% |
| 5 | 5.4% | 9.7% | 16.2% | 27.9% | 66.4% | 78.8% |
| 10 | 4.4% | 7.8% | 12.9% | 23.3% | 61.0% | 74.6% |
| 20 | 3.7% | 6.3% | 11.0% | 19.1% | 56.3% | 71.4% |
<!-- sim:end -->
