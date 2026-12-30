# Coral Kaboom

A coins-only arcade game. Every player starts with 500 free coins, and can claim 500 daily coins right away. Coins have no cash value: they can't be bought, sold or cashed out.

**The model.** Coins are free: players get them at signup and daily, and no purchase is ever needed. The game is framed as a sweepstakes-style promotion, not a casino. There are no payouts. We hold no gambling or sweepstakes licence. Geofencing is deferred: nothing checks a player's location or age yet, so the footer and `/terms` leave local law to the player. Text players see says "coins", "prizes" and "cost per shot", never "bet" or "casino"; the one exception is `/terms`, which says this is not a licensed casino. The footer's wording is in `src/footer.html`.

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

The table has 5 seats. The player gets one at random. Bots come and go in the others: usually 3, often 2 or 4, and now and then 0 or 1 for a minute or two. The player walks up to an empty table or a half-full one, and bots arrive 10 to 60 seconds apart. Empty seats show as empty.

As far as coins go bots are for show: their balances are made up in the browser and never reach the server or the ledger. The game says "Bots fill empty seats." beside the seats panel and on `/terms`. The count of real players comes from the server and covers every room, so it has nothing to do with how many seats are taken.

Bots do change the odds, which is why the simulator plays with them (`src/seats/bots.ts` is the same code in both). They fire at the same fish, roll from the same chances and take the fish when they capture it. Wear is counted per seat: a seat rolls only after landing the fish's HP itself, so nobody profits from fish that others wore down. Whoever captures the fish gets the whole prize. `norm` is calibrated on the player's seat with 3 bots. Changing how many bots there are, their skill (0.5 to 0.85), or how they aim, fire or pick targets needs `npm run calibrate`. Each bot goes for the nearest fish, the biggest, the best value or a random one, never what the player is hitting.

**Known problem:** the return falls by about 2 points for every bot that sits down, and is over 1.00 at an empty table. The RTP check fails on this on purpose.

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
Measured on the human seat, at a table with 3 bots. Target 0.95 ±1% (0.9405 to 0.9595). 1,280,000 shots per bet step.

| Bet | Shots/sec | RTP per shot fired | Std. error | RTP per hit | Hit rate | Shots per capture | Paid out by the rolls | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 8 | **0.9517** | 0.0013 | 1.0170 | 93.6% | 8.6 | 0.954 ± 0.004 | PASS |
| 2 | 9 | **0.9466** | 0.0015 | 1.0186 | 92.9% | 8.9 | 0.950 ± 0.004 | PASS |
| 5 | 10 | **0.9503** | 0.0014 | 0.9819 | 96.8% | 9.1 | 0.949 ± 0.004 | PASS |
| 10 | 11 | **0.9493** | 0.0014 | 0.9830 | 96.6% | 9.2 | 0.953 ± 0.004 | PASS |
| 20 | 12 | **0.9495** | 0.0010 | 0.9619 | 98.7% | 9.3 | 0.952 ± 0.004 | PASS |

No way of playing may return more than 1.00 per shot fired. Lock styles also have a floor (hit rate in brackets):

| Style | Bet 1 | Bet 2 | Bet 5 | Bet 10 | Bet 20 | Floor | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| auto-fire + target lock | 0.952 (94%) | 0.947 (93%) | 0.950 (97%) | 0.949 (97%) | 0.950 (99%) | 0.93 | PASS |
| lock, minnows only | **0.918** (92%) | **0.917** (92%) | 0.930 (97%) | 0.937 (97%) | 0.937 (99%) | 0.92 | **FAIL** |
| lock, biggest fish only | 0.984 (97%) | 0.980 (96%) | 0.967 (98%) | 0.964 (98%) | 0.953 (99%) | 0.93 | PASS |
| auto-fire, no lock | 0.799 (82%) | 0.793 (81%) | 0.875 (91%) | 0.875 (90%) | 0.914 (96%) | none | PASS |
| aiming by hand | 0.899 (93%) | 0.908 (92%) | 0.932 (97%) | 0.935 (97%) | 0.936 (99%) | none | PASS |
| minnows only, clear shots only | 0.752 (78%) | **0.741** (77%) | 0.810 (91%) | 0.807 (91%) | 0.835 (97%) | 0.75 (report only) | **LOW** |

The reference player's return by number of bots, on the same odds. 2 and 4 bots must be within 2 points, and a table the game can have (0 to 4) may not return more than 1.00:

| Bots | Bet 1 | Bet 2 | Bet 5 | Bet 10 | Bet 20 |
| --- | --- | --- | --- | --- | --- |
| 0 | **1.021** | **1.014** | **1.015** | **1.011** | **1.004** |
| 1 | 0.995 | 0.989 | 0.994 | 0.990 | 0.986 |
| 2 | 0.979 | 0.976 | 0.975 | 0.972 | 0.971 |
| **3** (calibrated) | 0.952 | 0.947 | 0.950 | 0.949 | 0.950 |
| 4 | 0.927 | 0.923 | 0.925 | 0.928 | 0.933 |
| 6 | 0.880 | 0.890 | 0.896 | 0.902 | 0.900 |
| as in the game | 0.944 | 0.949 | 0.949 | 0.951 | 0.952 |
| 2 minus 4 | **0.053** | **0.054** | **0.051** | **0.044** | **0.038** |

Bots at the table in the game, by share of the time (average 2.91):

| 0 | 1 | 2 | 3 | 4 |
| --- | --- | --- | --- | --- |
| 2% | 5% | 19% | 49% | 25% |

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
| 1 | 92.57% | 37.55% | 17.34% | 8.10% | 2.53% | 1.58% |
| 2 | 90.34% | 36.90% | 17.05% | 7.96% | 2.49% | 1.56% |
| 5 | 81.94% | 34.36% | 15.90% | 7.43% | 2.34% | 1.45% |
| 10 | 80.42% | 33.89% | 15.69% | 7.34% | 2.31% | 1.43% |
| 20 | 75.82% | 32.43% | 15.02% | 7.03% | 2.22% | 1.37% |

Average hits to capture a fish fought to the end (HP + 1 / chance):

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x75 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 2.1 | 3.7 | 7.8 | 16.4 | 48.5 | 83.2 |
| 2 | 2.1 | 3.7 | 7.9 | 16.6 | 49.2 | 84.3 |
| 5 | 2.2 | 3.9 | 8.3 | 17.5 | 51.8 | 88.8 |
| 10 | 2.2 | 4.0 | 8.4 | 17.6 | 52.3 | 89.7 |
| 20 | 2.3 | 4.1 | 8.7 | 18.2 | 54.1 | 92.8 |

Shots spent per capture, counting misses and fish that got away:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x75 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 2.4 | 4.1 | 9.1 | 20.1 | 74.1 | 134.4 |
| 2 | 2.4 | 4.2 | 9.2 | 20.4 | 69.4 | 127.0 |
| 5 | 2.4 | 4.2 | 9.2 | 20.3 | 70.0 | 120.5 |
| 10 | 2.4 | 4.2 | 9.2 | 20.2 | 67.2 | 119.4 |
| 20 | 2.5 | 4.3 | 9.3 | 20.2 | 65.8 | 117.2 |

Escape rate: of the fish that took at least one hit, how many left the screen uncaptured:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x75 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 1.6% | 4.4% | 7.8% | 15.5% | 63.4% | 61.8% |
| 2 | 1.4% | 3.9% | 6.4% | 13.8% | 57.4% | 55.7% |
| 5 | 1.3% | 3.6% | 5.9% | 13.0% | 56.8% | 52.8% |
| 10 | 1.2% | 3.1% | 5.2% | 11.3% | 52.4% | 49.0% |
| 20 | 1.1% | 2.9% | 4.7% | 10.2% | 49.8% | 44.8% |

Taken by a bot: of the fish the player hit at least once, how many a bot caught:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x75 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 10.3% | 13.3% | 21.6% | 26.8% | 10.3% | 9.7% |
| 2 | 9.4% | 12.3% | 20.8% | 26.4% | 11.3% | 10.4% |
| 5 | 10.3% | 12.5% | 20.1% | 24.7% | 10.1% | 9.6% |
| 10 | 9.3% | 11.4% | 19.1% | 23.3% | 9.8% | 9.9% |
| 20 | 9.6% | 11.6% | 18.1% | 22.4% | 9.1% | 9.0% |
<!-- sim:end -->
