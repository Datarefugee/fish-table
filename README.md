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

"RTP per shot fired" values each simulated roll at its capture chance × multiplier. "Paid out by the rolls" adds up the actual random wins; it has the same average but is much noisier because of the rare x100.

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
| 1 | 8 | **0.9488** | 0.0010 | 1.0120 | 93.7% | 7.4 | 0.953 ± 0.004 | PASS |
| 2 | 9 | **0.9489** | 0.0012 | 1.0239 | 92.7% | 7.7 | 0.954 ± 0.004 | PASS |
| 5 | 10 | **0.9507** | 0.0010 | 0.9889 | 96.1% | 7.8 | 0.952 ± 0.004 | PASS |
| 10 | 11 | **0.9483** | 0.0013 | 0.9971 | 95.1% | 8.0 | 0.956 ± 0.004 | PASS |
| 20 | 12 | **0.9493** | 0.0011 | 0.9820 | 96.7% | 8.2 | 0.953 ± 0.004 | PASS |

No way of playing may return more than 1.00 per shot fired. Lock styles also have a floor (hit rate in brackets):

| Style | Bet 1 | Bet 2 | Bet 5 | Bet 10 | Bet 20 | Floor | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| auto-fire + target lock | 0.949 (94%) | 0.949 (93%) | 0.951 (96%) | 0.948 (95%) | 0.949 (97%) | 0.93 | PASS |
| lock, minnows only | 0.927 (93%) | 0.930 (92%) | 0.935 (96%) | 0.936 (95%) | 0.942 (98%) | 0.92 | PASS |
| lock, biggest fish only | 0.974 (97%) | 0.981 (96%) | 0.961 (98%) | 0.963 (97%) | 0.952 (97%) | 0.93 | PASS |
| auto-fire, no lock | 0.811 (83%) | 0.806 (81%) | 0.872 (90%) | 0.870 (89%) | 0.904 (93%) | none | PASS |
| aiming by hand | 0.911 (93%) | 0.919 (92%) | 0.936 (96%) | 0.945 (96%) | 0.942 (97%) | none | PASS |
| minnows only, clear shots only | 0.782 (81%) | 0.770 (80%) | 0.833 (92%) | 0.833 (92%) | 0.861 (97%) | 0.75 (report only) | PASS |

Hits to bring a fish to zero HP, measured on every fish that got there:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x100 |
| --- | --- | --- | --- | --- | --- | --- |
| HP | 1 | 1 | 2 | 4 | 9 | 20 |
| 1 | 1.00 | 1.00 | 2.00 | 4.00 | 9.00 | 20.00 |
| 2 | 1.00 | 1.00 | 2.00 | 4.00 | 9.00 | 20.00 |
| 5 | 1.00 | 1.00 | 2.00 | 4.00 | 9.00 | 20.00 |
| 10 | 1.00 | 1.00 | 2.00 | 4.00 | 9.00 | 20.00 |
| 20 | 1.00 | 1.00 | 2.00 | 4.00 | 9.00 | 20.00 |

Capture chance per roll, once at zero HP:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x100 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 81.13% | 34.11% | 15.79% | 7.38% | 2.32% | 1.01% |
| 2 | 80.93% | 34.05% | 15.76% | 7.37% | 2.32% | 1.01% |
| 5 | 74.02% | 31.85% | 14.76% | 6.91% | 2.18% | 0.95% |
| 10 | 74.09% | 31.87% | 14.77% | 6.91% | 2.18% | 0.95% |
| 20 | 70.91% | 30.82% | 14.29% | 6.69% | 2.12% | 0.92% |

Average hits to capture a fish fought to the end (HP + 1 / chance):

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x100 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 2.2 | 3.9 | 8.3 | 17.5 | 52.1 | 119.1 |
| 2 | 2.2 | 3.9 | 8.3 | 17.6 | 52.2 | 119.2 |
| 5 | 2.4 | 4.1 | 8.8 | 18.5 | 54.9 | 125.4 |
| 10 | 2.3 | 4.1 | 8.8 | 18.5 | 54.8 | 125.3 |
| 20 | 2.4 | 4.2 | 9.0 | 18.9 | 56.2 | 128.5 |

Shots spent per capture, counting misses and fish that got away:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x100 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 2.5 | 4.3 | 9.4 | 20.8 | 80.7 | 192.3 |
| 2 | 2.5 | 4.4 | 9.4 | 20.6 | 74.6 | 189.8 |
| 5 | 2.5 | 4.4 | 9.4 | 20.9 | 72.8 | 172.6 |
| 10 | 2.5 | 4.4 | 9.5 | 20.4 | 71.0 | 160.9 |
| 20 | 2.5 | 4.5 | 9.5 | 20.4 | 69.1 | 159.5 |

Escape rate: of the fish that took at least one hit, how many left the screen uncaptured:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x100 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 7.0% | 13.0% | 22.0% | 37.7% | 75.7% | 78.9% |
| 2 | 5.9% | 11.0% | 18.8% | 32.3% | 69.9% | 74.9% |
| 5 | 5.5% | 9.7% | 16.2% | 28.6% | 66.2% | 70.5% |
| 10 | 4.3% | 7.7% | 12.8% | 23.4% | 61.3% | 64.8% |
| 20 | 3.7% | 6.3% | 10.3% | 18.8% | 56.2% | 61.0% |
<!-- sim:end -->
