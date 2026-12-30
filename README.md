# Coral Kaboom

A coins-only arcade game. Every player starts with 500 free coins, and can claim 500 daily coins right away. Coins have no cash value: they can't be bought, sold or cashed out.

**The model.** Coins are free: players get them at signup and daily, and no purchase is ever needed. The game is framed as a sweepstakes-style promotion, not a casino, and payouts are discretionary until further notice. We hold no gambling or sweepstakes licence. Geofencing is deferred: nothing checks a player's location or age yet, so the footer and `/terms` leave local law to the player. Text players see says "coins", "prizes" and "cost per shot", never "bet" or "casino"; the one exception is `/terms`, which says this is not a licensed casino. The footer's wording is in `src/footer.html`.

It needs Node 22+ and an empty Postgres (14+) database:

    export DATABASE_URL=postgres://user:password@localhost:5432/fish_cannon
    npm run dev     # installs packages, then runs the API and the game

`npm run build` type-checks, runs the RTP check below and fails if any bet step is out of range. After it, `npm start` in `server/` serves the game and the API together.

## Capture model

Each species has fixed HP and a fixed multiplier:

| | minnow | clownfish | puffer | turtle | shark | dragon |
| --- | --- | --- | --- | --- | --- | --- |
| HP | 1 | 1 | 2 | 4 | 9 | 20 |
| Multiplier | x3 | x5 | x10 | x20 | x50 | x75 |

Every shot that lands takes exactly 1 HP, at every bet. The bet only scales the win. Once a fish is at zero HP, each further hit is one capture roll:

    p = RTP × rtpBias × norm / (multiplier − RTP × rtpBias × norm × HP), at most 1

- A failed roll leaves the fish at zero HP, so the next hit rolls again. That is what the formula assumes: a capture takes HP + 1/p hits on average, so a fish fought to the end returns RTP × rtpBias × norm per hit.
- `norm` is one number per bet step, found by the simulator. It makes up for shots that earn nothing: misses, and hits on fish that then swim away. The return over all shots fired then comes out at RTP.
- Because of `norm`, the chance per roll differs a little between bets. HP never does.
- **HP does not change how long a fight is.** Capturing a fish takes multiplier / (RTP × rtpBias × norm) hits on average, and HP is not in that. HP only decides how many of those hits are guaranteed wear and how many are rolls. To make a fight shorter, lower the multiplier or raise `rtpBias`; cutting HP will not do it. (HP has one side effect: it changes how much damage is lost on fish that escape, so recalibrating moves `norm` a little.)
- `norm` lives in `src/calibration.json`. After changing fish, cannon, spawn or multiplier settings, run `npm run calibrate`.

The game shows the hits left on the locked fish, or else the one nearest the crosshair. Fish redden as they lose HP, and pulse gold at zero.

`npm run calibrate` stops without saving if any hit rate moved 0.005 or more between its last two rounds.

The simulator runs the same rules code as the game, collisions included (`World.update()` in `src/core.ts`). Its reference player uses auto-fire with target lock.

### Seats and bots

The table has 5 seats. The player gets one at random and bots always fill the other 4. Bots are for show as far as coins go: their balances are made up in the browser and never reach the server or the ledger. The game says so beside the seats panel and on `/terms`, and the online count is of real players only.

Bots do change the odds, which is why the simulator plays with them (`src/seats/bots.ts` is the same code in both). They fire at the same fish, wear them down, roll from the same chances and take the fish when they capture it. `norm` is calibrated on the player's seat at a table with exactly 4 bots. So the number of bots and their skill (0.5 to 0.85) are fixed; changing either, or how bots aim, fire or pick targets, needs `npm run calibrate`. Each of the 4 goes for something different: the nearest fish, the biggest, the best value or a random one, never what the player is hitting. A bot that leaves is replaced at once. The RTP check lists the return with 0, 2, 4 and 6 bots.

**Known problem:** HP is shared, so bots do free work for a player who fires only clear shots at fish that are already worn out. That returns more than 1.00 per shot, and the RTP check fails on it on purpose.

`?room=` labels the table. Nothing is networked yet.

### Live hit rate

The game logs its real hit rate per bet step to the console every 60 seconds, and warns when a step with at least 500 finished shots is more than 2 points away from `src/calibration.json`. Open the game with `?debug` or `#debug` to see it on screen. Styles that miss more often, such as auto-fire without lock at bet 20, can set off the warning too.

"RTP per shot fired" values each simulated roll at its capture chance × multiplier. "Paid out by the rolls" adds up the actual random wins; it has the same average but is much noisier because of the rare x75.

## Server

`server/` is an Express + Postgres API. It needs the `src/` folder beside it, because both read `bet-steps.json`, `multipliers.json` and `calibration.json` there.

    cd server && npm install
    npm run seed                 # test player with 100000 coins; prints a password and a token
    npm start
    npm run make-admin -- name   # lets a player open /admin
    npm run report               # the admin report in the terminal; add -- name for one player
    TEST_DATABASE_URL=postgres://.../throwaway npm test

- The server owns the balance. The browser stores only the login token, asks for the balance when it loads, and shows results at once while the server catches up. If the two disagree, or the server refuses a shot, the server's balance is taken and the number flashes red.
- `POST /api/signup` and `/api/login` take `{"username", "password"}`. 5 requests a minute per IP, both together. Passwords are stored as salted scrypt hashes. There is no password reset.
- `POST /api/shot` stores one finished shot, sent the moment it hits a fish or uses its last bounce: `{"bet", "species", "hit", "captured"}`, with `species` null for a miss. It needs a bearer token and an `Idempotency-Key` header. 40 requests a second per player. The server works out the win as bet × multiplier, and stores the debit, the win and the shot in one transaction. Any payout in the request is ignored.
- Signing up, logging in and `GET /api/me` also return the capture chances from `src/calibration.json`. The game rolls from those.
- `POST /api/daily` gives 500 coins (ledger kind `daily`) if the balance is under 2,000 and the player's last daily coins were more than 20 hours ago, or never. It returns the balance and `next_daily_at`, or 409 `too_soon` or `balance_too_high` with the same fields. `next_daily_at` is null when there is no wait. The figures are in `src/daily.json`. The game shows a "Get coins" button when a player can have them.
- `GET /api/online` returns how many players were seen in the last 90 seconds. The game asks once a minute while it is on screen.
- `POST /api/logout` ends the session.
- Sessions expire after 30 days without use. A daily job deletes them, and idempotency records older than 30 days. Shots and the ledger are kept.
- Behind a reverse proxy, set `CLIENT_IP_HEADER` to the header it puts the player's IP in, if it always overwrites that header, or else `TRUST_PROXY` to the number of proxies. With neither, all players share one IP limit. Rate limits are counted per server process. Use HTTPS in public, as passwords are sent to the server.

### Admin report

Open `/admin` and log in with an admin account. `ADMIN_PASSWORD` makes one (see Deployment). To make another, create a player in the game, then run `npm run make-admin -- username` in `server/` (add `--remove` to undo).

It shows one card per login: shots, hit rate against the calibrated one, measured return, the difference from 0.95, and that difference in sigmas (how far ordinary luck moves a return over that many shots). A session of 50 shots or more whose return is outside 3 sigma is flagged, high or low. The hit rate never flags one. Under 500 shots a single lucky dragon can do that, so those flags say so. Players who never use lock really do return less, so a long session of theirs can be flagged low.

Captures are decided in the browser, and the server believes what it is told. The report can show a cheat afterwards; it cannot stop one. A shot that is never reported, for example because the page closed while it was in the air, costs nothing.

To give or take coins, enter a player, an amount and a reason. The form shows the player's balance. `POST /api/admin/adjust` with `{"username", "delta", "note"}` and an `Idempotency-Key` header does the same, once per key: `delta` is a whole number, negative to take, up to 1,000,000,000 either way. A debit that would go below zero is refused. Each one is a ledger row of kind `adjust` with the reason and, in `admin_id`, who did it. It does not count toward the return in the report. A player with the game open sees the new balance after their next shot or a reload.

## Deployment

One container runs everything: Express serves the API and the built game from `dist/`, so there is one domain and no CORS. The `Dockerfile` builds it, and a failing `npm run sim` fails the build. The schema is applied on every boot.

`.railway/railway.ts` describes the Railway project: this service, Postgres and a bucket for backups. `railway config plan` shows what would change, `railway config apply` does it. A push to `main` redeploys the service, but does not apply changes to that file.

| Variable | |
| --- | --- |
| `DATABASE_URL` | Required. |
| `SESSION_SECRET` | Required in production, at least 32 characters. Keys the stored hash of each login token. Changing it logs everyone out. |
| `ADMIN_PASSWORD` | Makes the account `ADMIN_USERNAME` (default `admin`) an admin with this password on every boot. Changing it ends that account's sessions. If a player already has the name, they lose the account. Unsetting it, or changing the name, does not remove the old admin: use `make-admin -- name --remove`. |
| `CLIENT_IP_HEADER` | `X-Real-IP` on Railway. Used for the log-in limit. |
| `BACKUP_ENDPOINT`, `BACKUP_BUCKET`, `BACKUP_ACCESS_KEY_ID`, `BACKUP_SECRET_ACCESS_KEY` | Any S3-compatible bucket. All or none; with none there are no backups, and the log says so. `BACKUP_REGION` defaults to `auto`. |
| `HOST`, `PORT` | The Dockerfile sets `HOST`, Railway sets `PORT`. |

`GET /api/health` answers 200 when the server can reach the database, otherwise 503.

### Backups

The server checks the bucket on boot and every hour, and stores `fish-cannon/YYYY-MM-DD.dump` (UTC) if today's is missing. So a restart neither skips nor repeats a day, and a failure (`BACKUP FAILED` in the log) is retried an hour later. Railway deletes backups after 30 days; for another bucket, set such a rule there. `pg_dump` in the Dockerfile must be at least the database's major version.

To restore, download a dump and load it into a new, **empty** database, then point `DATABASE_URL` at that:

    pg_restore --no-owner --exit-on-error --dbname="$NEW_DATABASE_URL" 2030-01-02.dump

## Names

The game was called Fish Cannon. Internal names keep the old one on purpose: renaming `fish-cannon.token` would log everyone out, and renaming `fish-cannon/` in the bucket would split the backups.

## RTP check

This section is written by `npm run sim`.

<!-- sim:start -->
Measured on the human seat, at a table with 4 bots. Target 0.95 ±1% (0.9405 to 0.9595). 1,280,000 shots per bet step.

| Bet | Shots/sec | RTP per shot fired | Std. error | RTP per hit | Hit rate | Shots per capture | Paid out by the rolls | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 8 | **0.9490** | 0.0011 | 1.0264 | 92.5% | 9.2 | 0.952 ± 0.004 | PASS |
| 2 | 9 | **0.9476** | 0.0010 | 1.0348 | 91.6% | 9.4 | 0.949 ± 0.004 | PASS |
| 5 | 10 | **0.9500** | 0.0009 | 0.9901 | 96.0% | 9.4 | 0.950 ± 0.004 | PASS |
| 10 | 11 | **0.9519** | 0.0010 | 0.9951 | 95.7% | 9.5 | 0.949 ± 0.004 | PASS |
| 20 | 12 | **0.9494** | 0.0010 | 0.9668 | 98.2% | 9.6 | 0.949 ± 0.004 | PASS |

No way of playing may return more than 1.00 per shot fired. Lock styles also have a floor (hit rate in brackets):

| Style | Bet 1 | Bet 2 | Bet 5 | Bet 10 | Bet 20 | Floor | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| auto-fire + target lock | 0.949 (92%) | 0.948 (92%) | 0.950 (96%) | 0.952 (96%) | 0.949 (98%) | 0.93 | PASS |
| lock, minnows only | 0.932 (91%) | 0.930 (91%) | 0.944 (96%) | 0.944 (96%) | 0.944 (98%) | 0.92 | PASS |
| lock, biggest fish only | 0.963 (95%) | 0.966 (95%) | 0.953 (98%) | 0.953 (97%) | 0.943 (99%) | 0.93 | PASS |
| auto-fire, no lock | 0.796 (81%) | 0.790 (79%) | 0.863 (90%) | 0.861 (89%) | 0.898 (95%) | none | PASS |
| aiming by hand | 0.902 (91%) | 0.908 (91%) | 0.924 (96%) | 0.932 (96%) | 0.931 (98%) | none | PASS |
| lock, worn-out fish only | 0.993 (94%) | 0.994 (93%) | 0.985 (97%) | 0.983 (97%) | 0.974 (99%) | none | PASS |
| worn-out fish only, clear shots only | **1.015** (89%) | **1.010** (88%) | **1.019** (95%) | **1.017** (95%) | **1.014** (98%) | none | **FAIL** |
| minnows only, clear shots only | 0.805 (77%) | 0.800 (76%) | 0.883 (90%) | 0.886 (89%) | 0.927 (96%) | 0.75 (report only) | PASS |

The reference player's return with other numbers of bots, on the same odds. Not a pass or fail: the game always seats 4.

| Bots | Bet 1 | Bet 2 | Bet 5 | Bet 10 | Bet 20 |
| --- | --- | --- | --- | --- | --- |
| 0 | 0.867 (94%) | 0.875 (93%) | 0.885 (97%) | 0.893 (97%) | 0.893 (99%) |
| 2 | 0.923 (94%) | 0.925 (93%) | 0.930 (97%) | 0.930 (97%) | 0.928 (99%) |
| **4** (calibrated) | 0.949 (92%) | 0.948 (92%) | 0.950 (96%) | 0.952 (96%) | 0.949 (98%) |
| 6 | 0.944 (91%) | 0.945 (90%) | 0.946 (95%) | 0.947 (95%) | 0.948 (98%) |

Hits to bring a fish to zero HP, measured on every fish that got there:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x75 |
| --- | --- | --- | --- | --- | --- | --- |
| HP | 1 | 1 | 2 | 4 | 9 | 20 |
| 1 | 1.00 | 1.00 | 2.00 | 4.00 | 9.00 | 20.00 |
| 2 | 1.00 | 1.00 | 2.00 | 4.00 | 9.00 | 20.00 |
| 5 | 1.00 | 1.00 | 2.00 | 4.00 | 9.00 | 20.00 |
| 10 | 1.00 | 1.00 | 2.00 | 4.00 | 9.00 | 20.00 |
| 20 | 1.00 | 1.00 | 2.00 | 4.00 | 9.00 | 20.00 |

Capture chance per roll, once at zero HP:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x75 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 67.92% | 29.82% | 13.83% | 6.48% | 2.05% | 1.27% |
| 2 | 68.30% | 29.95% | 13.89% | 6.51% | 2.06% | 1.27% |
| 5 | 64.10% | 28.51% | 13.23% | 6.20% | 1.97% | 1.21% |
| 10 | 64.29% | 28.57% | 13.26% | 6.22% | 1.98% | 1.22% |
| 20 | 61.77% | 27.68% | 12.86% | 6.03% | 1.92% | 1.18% |

Average hits to capture a fish fought to the end (HP + 1 / chance):

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x75 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 2.5 | 4.4 | 9.2 | 19.4 | 57.7 | 98.9 |
| 2 | 2.5 | 4.3 | 9.2 | 19.4 | 57.5 | 98.6 |
| 5 | 2.6 | 4.5 | 9.6 | 20.1 | 59.7 | 102.4 |
| 10 | 2.6 | 4.5 | 9.5 | 20.1 | 59.6 | 102.2 |
| 20 | 2.6 | 4.6 | 9.8 | 20.6 | 61.1 | 104.8 |

Shots spent per capture, counting misses and fish that got away:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x75 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 2.5 | 4.5 | 9.4 | 19.9 | 65.5 | 112.6 |
| 2 | 2.5 | 4.5 | 9.4 | 20.0 | 66.4 | 111.8 |
| 5 | 2.5 | 4.5 | 9.4 | 20.0 | 66.1 | 110.1 |
| 10 | 2.5 | 4.5 | 9.4 | 20.0 | 66.1 | 108.5 |
| 20 | 2.5 | 4.5 | 9.5 | 20.0 | 65.2 | 105.5 |

Escape rate: of the fish that took at least one hit, how many left the screen uncaptured:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x75 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 0.9% | 3.3% | 5.1% | 10.0% | 46.7% | 37.2% |
| 2 | 0.8% | 2.6% | 4.0% | 8.4% | 44.0% | 34.2% |
| 5 | 0.7% | 2.5% | 3.7% | 7.4% | 41.5% | 32.9% |
| 10 | 0.6% | 2.0% | 3.0% | 6.5% | 38.5% | 29.8% |
| 20 | 0.5% | 1.7% | 2.7% | 5.5% | 36.2% | 26.5% |

Taken by a bot: of the fish the player hit at least once, how many a bot caught:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x75 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 15.9% | 19.8% | 30.2% | 38.4% | 25.1% | 33.2% |
| 2 | 14.8% | 18.3% | 28.7% | 36.5% | 25.1% | 32.7% |
| 5 | 15.5% | 18.6% | 28.5% | 35.8% | 25.4% | 31.4% |
| 10 | 14.4% | 17.7% | 26.9% | 34.1% | 25.1% | 31.7% |
| 20 | 15.1% | 18.2% | 26.8% | 33.8% | 25.0% | 30.8% |
<!-- sim:end -->
