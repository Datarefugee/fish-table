# Fish Cannon

A coins-only arcade game. Every player starts with 1,000 free coins. Coins have no cash value: they can't be bought, sold or cashed out.

It needs Node 22+ and an empty Postgres (14+) database:

    export DATABASE_URL=postgres://user:password@localhost:5432/fish_cannon
    npm run dev     # installs packages, then runs the API and the game

`npm run build` type-checks, runs the RTP check below and fails if any bet step is out of range. After it, `npm start` in `server/` serves the game and the API together.

## Capture model

Fish have no health. Every hit is one roll:

    p_capture = (RTP × rtpBias × norm) / (P_hit × multiplier), at most 1

- `P_hit` is the share of shots fired that hit any fish, measured by the simulator for each bet step.
- `norm` makes `rtpBias` average 1 across the fish that shots actually hit, so the total comes out at RTP.
- Both measurements live in `src/calibration.json`. After changing fish, cannon, spawn or multiplier settings, run `npm run calibrate`.

`npm run calibrate` stops without saving if any hit rate moved 0.005 or more between its last two rounds.

The simulator runs the same rules code as the game, collisions included (`World.update()` in `src/core.ts`). Its reference player uses auto-fire with target lock.

### Live hit rate

The game logs its real hit rate per bet step to the console every 60 seconds, and warns when a step with at least 500 finished shots is more than 2 points away from `src/calibration.json`. Open the game with `?debug` or `#debug` to see it on screen. Styles that miss more often, such as auto-fire without lock at bet 20, can set off the warning too.

"RTP per shot fired" values each simulated hit at its capture chance × multiplier. "Paid out by the rolls" adds up the actual random wins; it has the same average but is much noisier because of the rare x150.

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

One row per login: shots, hit rate against the calibrated one, measured return against 0.95, and how far ordinary luck can move the return. A session is flagged when its return is more than 4 times that above 0.95, or its hit rate is more than 5 points off. Below 500 shots it only says "too few shots".

Captures are decided in the browser, and the server believes what it is told. The report can show a cheat afterwards; it cannot stop one.

## RTP check

This section is written by `npm run sim`.

<!-- sim:start -->
Target 0.95 ±1% (0.9405 to 0.9595). 640,000 shots per bet step.

| Bet | Shots/sec | RTP per shot fired | Std. error | RTP per hit | Hit rate | Shots per capture | Paid out by the rolls | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 8 | **0.9503** | 0.0003 | 0.9539 | 99.6% | 7.7 | 0.954 ± 0.006 | PASS |
| 2 | 9 | **0.9494** | 0.0004 | 0.9551 | 99.4% | 7.9 | 0.947 ± 0.006 | PASS |
| 5 | 10 | **0.9487** | 0.0004 | 0.9576 | 99.1% | 8.1 | 0.966 ± 0.006 | PASS |
| 10 | 11 | **0.9499** | 0.0007 | 0.9622 | 98.7% | 8.3 | 0.957 ± 0.006 | PASS |
| 20 | 12 | **0.9513** | 0.0008 | 0.9700 | 98.1% | 8.4 | 0.954 ± 0.006 | PASS |

"lock, minnows only" must return between 0.9405 and 0.98:

| Bet | RTP per shot fired | Std. error | Hit rate | Allowed | Paid out by the rolls | Result |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | **0.9508** | 0.0004 | 99.6% | 0.9405 to 0.98 | 0.945 ± 0.006 | PASS |
| 2 | **0.9497** | 0.0004 | 99.4% | 0.9405 to 0.98 | 0.949 ± 0.006 | PASS |
| 5 | **0.9510** | 0.0004 | 99.2% | 0.9405 to 0.98 | 0.952 ± 0.006 | PASS |
| 10 | **0.9521** | 0.0005 | 98.9% | 0.9405 to 0.98 | 0.947 ± 0.006 | PASS |
| 20 | **0.9560** | 0.0005 | 98.5% | 0.9405 to 0.98 | 0.949 ± 0.006 | PASS |

Capture rate per hit:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x150 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 34.26% | 19.75% | 9.74% | 4.57% | 1.82% | 0.60% |
| 2 | 34.25% | 19.91% | 9.88% | 4.68% | 1.81% | 0.51% |
| 5 | 34.70% | 20.15% | 9.74% | 4.82% | 1.87% | 0.60% |
| 10 | 34.68% | 20.25% | 9.66% | 4.75% | 1.88% | 0.58% |
| 20 | 35.08% | 20.31% | 9.89% | 4.75% | 1.83% | 0.59% |

Mean shots to capture (misses included):

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x150 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 2.9 | 5.1 | 10.3 | 22.0 | 55.2 | 167.8 |
| 2 | 2.9 | 5.1 | 10.2 | 21.5 | 55.7 | 199.0 |
| 5 | 2.9 | 5.0 | 10.4 | 21.0 | 54.1 | 169.1 |
| 10 | 2.9 | 5.0 | 10.5 | 21.3 | 53.8 | 174.6 |
| 20 | 2.9 | 5.0 | 10.3 | 21.5 | 55.6 | 172.7 |

RTP per shot fired for other ways of playing (information only, not part of the check):

| Style | Bet 1 | Bet 2 | Bet 5 | Bet 10 | Bet 20 |
| --- | --- | --- | --- | --- | --- |
| auto-fire, no lock | 0.939 | 0.935 | 0.929 | 0.922 | 0.922 |
| aiming by hand | 0.950 | 0.949 | 0.950 | 0.949 | 0.951 |
| lock, biggest fish only | 0.935 | 0.938 | 0.940 | 0.941 | 0.944 |
<!-- sim:end -->
