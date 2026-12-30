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
Target 0.95 ±1% (0.9405 to 0.9595). 1,280,000 shots per bet step.

| Bet | Shots/sec | RTP per shot fired | Std. error | RTP per hit | Hit rate | Shots per capture | Paid out by the rolls | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 8 | **0.9515** | 0.0011 | 1.0154 | 93.7% | 7.4 | 0.958 ± 0.004 | PASS |
| 2 | 9 | **0.9497** | 0.0009 | 1.0247 | 92.7% | 7.6 | 0.953 ± 0.004 | PASS |
| 5 | 10 | **0.9522** | 0.0007 | 0.9916 | 96.0% | 7.8 | 0.949 ± 0.004 | PASS |
| 10 | 11 | **0.9476** | 0.0011 | 0.9967 | 95.1% | 8.0 | 0.944 ± 0.004 | PASS |
| 20 | 12 | **0.9492** | 0.0009 | 0.9816 | 96.7% | 8.2 | 0.949 ± 0.004 | PASS |

No way of playing may return more than 1.00 per shot fired. Lock styles also have a floor (hit rate in brackets):

| Style | Bet 1 | Bet 2 | Bet 5 | Bet 10 | Bet 20 | Floor | Result |
| --- | --- | --- | --- | --- | --- | --- | --- |
| auto-fire + target lock | 0.952 (94%) | 0.950 (93%) | 0.952 (96%) | 0.948 (95%) | 0.949 (97%) | 0.93 | PASS |
| lock, minnows only | 0.928 (93%) | 0.930 (92%) | 0.932 (96%) | 0.934 (95%) | 0.944 (98%) | 0.92 | PASS |
| lock, biggest fish only | 0.978 (97%) | 0.984 (96%) | 0.961 (98%) | 0.959 (97%) | 0.953 (97%) | 0.93 | PASS |
| auto-fire, no lock | 0.814 (83%) | 0.806 (82%) | 0.877 (91%) | 0.869 (89%) | 0.906 (93%) | none | PASS |
| aiming by hand | 0.909 (93%) | 0.919 (92%) | 0.936 (96%) | 0.939 (95%) | 0.940 (97%) | none | PASS |
| minnows only, clear shots only | 0.781 (81%) | 0.769 (80%) | 0.830 (92%) | 0.832 (92%) | 0.857 (97%) | 0.75 (report only) | PASS |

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
| 1 | 80.94% | 34.05% | 15.76% | 7.37% | 2.32% | 1.44% |
| 2 | 80.41% | 33.89% | 15.68% | 7.33% | 2.31% | 1.43% |
| 5 | 73.65% | 31.72% | 14.70% | 6.88% | 2.17% | 1.35% |
| 10 | 73.46% | 31.66% | 14.67% | 6.87% | 2.17% | 1.34% |
| 20 | 70.32% | 30.62% | 14.20% | 6.65% | 2.10% | 1.30% |

Average hits to capture a fish fought to the end (HP + 1 / chance):

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x75 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 2.2 | 3.9 | 8.3 | 17.6 | 52.2 | 89.4 |
| 2 | 2.2 | 4.0 | 8.4 | 17.6 | 52.4 | 89.7 |
| 5 | 2.4 | 4.2 | 8.8 | 18.5 | 55.0 | 94.3 |
| 10 | 2.4 | 4.2 | 8.8 | 18.6 | 55.1 | 94.5 |
| 20 | 2.4 | 4.3 | 9.0 | 19.0 | 56.5 | 96.9 |

Shots spent per capture, counting misses and fish that got away:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x75 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 2.5 | 4.4 | 9.4 | 20.9 | 78.1 | 141.3 |
| 2 | 2.5 | 4.4 | 9.5 | 20.8 | 75.1 | 137.4 |
| 5 | 2.5 | 4.4 | 9.6 | 21.1 | 72.9 | 130.3 |
| 10 | 2.5 | 4.5 | 9.5 | 20.8 | 72.8 | 127.4 |
| 20 | 2.5 | 4.5 | 9.6 | 20.4 | 69.5 | 123.5 |

Escape rate: of the fish that took at least one hit, how many left the screen uncaptured:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x75 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 7.3% | 12.8% | 21.8% | 37.9% | 75.0% | 72.5% |
| 2 | 6.1% | 11.0% | 19.3% | 32.1% | 70.2% | 68.1% |
| 5 | 5.5% | 9.7% | 16.5% | 28.4% | 66.3% | 63.6% |
| 10 | 4.3% | 7.7% | 13.2% | 24.1% | 62.5% | 57.9% |
| 20 | 3.6% | 6.5% | 10.7% | 18.8% | 56.7% | 52.6% |
<!-- sim:end -->
