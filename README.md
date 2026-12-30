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
- `norm` is one number per bet step and number of bots at the table, found by the simulator. It makes up for shots that earn nothing: misses, and hits on fish that then swim away or are caught by a bot. The return over all shots fired then comes out at RTP.
- Because of `norm`, the chance per roll differs a little between bets. HP never does.
- **HP does not change how long a fight is.** Capturing a fish takes multiplier / (RTP × rtpBias × norm) hits on average, and HP is not in that. HP only decides how many of those hits are guaranteed wear and how many are rolls. To make a fight shorter, lower the multiplier or raise `rtpBias`; cutting HP will not do it. (HP has one side effect: it changes how much damage is lost on fish that escape, so recalibrating moves `norm` a little.)
- `norm` lives in `src/calibration.json`. After changing fish, cannon, spawn or multiplier settings, run `npm run calibrate`.

The game shows the hits left on the locked fish, or else the one nearest the crosshair. Fish redden as they lose HP, and pulse gold at zero.

`npm run calibrate` stops without saving if any hit rate moved 0.005 or more between its last two rounds.

The simulator runs the same rules code as the game, collisions included (`World.update()` in `src/core.ts`). Its reference player uses auto-fire with target lock.

### Seats and bots

The table has 5 seats. The player gets one at random. Bots come and go in the others: usually 3, often 2 or 4, and now and then 0 or 1 for a minute or two. The player walks up to an empty table or a half-full one, and bots arrive 10 to 60 seconds apart. Empty seats show as empty.

As far as coins go bots are for show: their balances are made up in the browser and never reach the server or the ledger. The game says "Bots fill empty seats." beside the seats panel and on `/terms`. The count of real players comes from the server and covers every room, so it has nothing to do with how many seats are taken.

Bots do change the odds, which is why the simulator plays with them (`src/seats/bots.ts` is the same code in both). They fire at the same fish, roll from the same chances and take the fish when they capture it. Wear is counted per seat: a seat rolls only after landing the fish's HP itself, so nobody profits from fish that others wore down. Whoever captures the fish gets the whole prize.

Every extra bot takes more fish the player has already shot at, so each number of bots has its own `norm`, calibrated on the player's seat. That keeps the player's return at 0.95 whatever the table looks like. A roll uses the odds for the number of bots at the moment of the roll, even if the shot was fired before one came or went. The server sends the odds for 0 to 4 bots when a session starts. There is a set for 6 bots too, which only the simulator uses: its return is reported, not enforced. `npm run sim`, and so the build, fails if the game could ever seat more than 4 bots (`sim/bot-cap.ts`). Changing the bots' skill (0.5 to 0.85), or how they aim, fire or pick targets needs `npm run calibrate`. Each bot goes for the nearest fish, the biggest, the best value or a random one, never what the player is hitting.

`?room=` labels the table. Nothing is networked yet.

### Catch effects

`tierOf` in `src/celebrate.ts` sorts catches by prize multiplier, for both `src/fx.ts` and `src/sound.ts`. Most catches are small and stay quiet, so that the big ones stand out.

| Prize | On screen | Sound |
| --- | --- | --- |
| 3x, 5x | Small pop | Pop, one clink |
| 10x, 20x | Bigger burst, 2 or 3 coins, small shake | Pop, 2 or 3 clinks |
| 50x | Large burst, 18 coins, real shake | Boom and pouring coins |
| 75x | Screen flash, 44 coins, strongest shake | Fanfare |

- `MOST` in `src/fx.ts` caps what is alive at once at 190 sparks, bubbles and coins, however much is caught.
- Bots' catches never shake, flash, throw coins or make a sound.
- With "reduce motion" on in the player's device there is no shake, and the flash is a quarter as strong.

### Sound

Everything is made in the browser by code; there are no audio files. `AUDIO.md` records where it comes from. Nothing is created before the first shot, because phones block sound until the player touches the screen.

- `src/sound.ts`: the player's own catches, by size of prize (above). Catches within 2 seconds of each other are a streak, and each one plays the next note up. Bots make no sound.
- `src/music.ts`: a quiet 48 second loop, rendered once in the background.
- Sound pauses while the page is out of view and comes back with it. If a phone leaves it silent, the next tap starts it afresh.
- The two buttons at the top switch effects and music. The choice stays in the browser.

### Live hit rate

The game logs its real hit rate per bet step to the console every 60 seconds, and warns when a step with at least 500 finished shots is more than 2 points away from `src/calibration.json`. Open the game with `?debug` or `#debug` to see it on screen. Styles that miss more often, such as auto-fire without lock at bet 20, can set off the warning too.

"RTP per shot fired" values each simulated roll at its capture chance × multiplier. "Paid out by the rolls" adds up the actual random wins; it has the same average but is much noisier because of the rare x75.

## Server

`server/` is an Express + Postgres API. It needs the `src/` folder beside it, because both read `bet-steps.json`, `multipliers.json`, `calibration.json`, `daily.json` and `cosmetics.json` there.

    cd server && npm install
    npm run seed                 # test player with 100000 coins; prints a password and a token
    npm start
    npm run make-admin -- name   # lets a player open /admin
    npm run report               # the admin report in the terminal; add -- name for one player
    TEST_DATABASE_URL=postgres://.../throwaway npm test

- The server owns the balance. The browser stores only the login token, asks for the balance when it loads, and shows results at once while the server catches up. If the two disagree, or the server refuses a shot, the server's balance is taken and the number flashes red.
- `POST /api/signup` and `/api/login` take `{"username", "password"}`. 5 requests a minute per IP, both together. Passwords are stored as salted scrypt hashes. There is no password reset.
- `POST /api/shot` stores one finished shot, sent the moment it hits a fish or uses its last bounce: `{"bet", "species", "hit", "captured"}`, with `species` null for a miss. It needs a bearer token and an `Idempotency-Key` header. 40 requests a second per player. The server works out the win as bet × multiplier, and stores the debit, the win and the shot in one transaction. Any payout in the request is ignored.
- Signing up, logging in and `GET /api/me` also return `odds`, the capture chances for 0 to 4 bots from `src/calibration.json`. The game rolls from those. `chances` repeats the ones for no bots, for pages opened before there were bots. The session report compares with the usual table of 3 bots, because the number of bots at each shot is not stored.
- `POST /api/daily` gives 500 coins (ledger kind `daily`) if the balance is under 2,000 and the player's last daily coins were more than 20 hours ago, or never. It returns the balance and `next_daily_at`, or 409 `too_soon` or `balance_too_high` with the same fields. `next_daily_at` is null when there is no wait. The figures are in `src/daily.json`. The game shows a "Get coins" button when a player can have them.
- `GET /api/online` returns how many players were seen in the last 90 seconds. The game asks once a minute while it is on screen.
- `GET /api/leaderboard` returns both leaderboards as this player sees them. See below.
- `POST /api/logout` ends the session.
- Sessions expire after 30 days without use. A daily job deletes them, and idempotency records older than 30 days. Shots and the ledger are kept.
- Behind a reverse proxy, set `CLIENT_IP_HEADER` to the header it puts the player's IP in, if it always overwrites that header, or else `TRUST_PROXY` to the number of proxies. With neither, all players share one IP limit. Rate limits are counted per server process. Use HTTPS in public, as passwords are sent to the server.

### Shop

`src/cosmetics.json` lists 11 colours for the cannon, shots and name, with fixed prices in coins. They are looks only: nothing in `src/core.ts` or the odds knows about them. There is no other way to pay, and no gifting, trading or resale.

- `POST /api/shop/buy` with `{"item", "price"}` and an `Idempotency-Key` debits the price (ledger kind `cosmetic`), adds the item and puts it on, in one transaction. `price` is what the player was shown; if it is not the current one the answer is 409 `price_changed`.
- `POST /api/shop/wear` with `{"kind", "item"}` puts an owned item on; `item` null takes that kind off.
- Signing up, logging in and `GET /api/me` return `cosmetics`: what the player owns and wears.
- An item can be repriced or removed in the file. A removed one disappears from its owners, so give the coins back with an adjustment.

### Leaderboards

`server/leaderboard.js` works both boards out from the `shots` table. The game sends no scores.

- **Points** are the fish's multiplier, whatever the shot cost. A day's score is the most points in 50 stored shots in a row. A week's score adds up a player's best 5 days. Days are UTC and weeks start on Monday. There are no prizes.
- **Bots** are marked BOT. At most 4 are on a board, never in the first three places, which show as open until real players take them. Their scores depend on the date alone, from 30 to 80 a day, and each plays 3 days a week. Half of ordinary players beat 80 within about 200 shots. With 10 real players on a board its bots are gone.
- **Days that are too lucky** are kept off, and the player is told so. The server has only the browser's word for a catch, so a day more than 5 sigma above the expected return does not count. Days under 60 shots are judged as if they had 60, so that two big catches early on are no problem. Of 19,000 simulated honest days one was held back, and only until more shots came in. The 3 sigma flag of the admin report would also hide honest players on a lucky day. A cheat who stays below the limit is still not caught.
- **Admins and test players** (names starting with `claude_test`) are on no board, which also keeps the names of admin accounts private.
- The boards are refreshed at most every 5 seconds. Finished days are kept in memory, so only today's shots are read each time.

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
The player's own return, target 0.95 ±1% (0.9405 to 0.9595) with 0 to 4 bots. 640,000 shots per bet step and table, half that for the other styles.

The return with the reference style, by number of bots at the table:

| Bots | Bet 1 | Bet 2 | Bet 5 | Bet 10 | Bet 20 |
| --- | --- | --- | --- | --- | --- |
| 0 | 0.950 | 0.952 | 0.954 | 0.952 | 0.953 |
| 1 | 0.953 | 0.952 | 0.948 | 0.952 | 0.950 |
| 2 | 0.950 | 0.950 | 0.949 | 0.947 | 0.951 |
| 3 | 0.954 | 0.949 | 0.949 | 0.953 | 0.950 |
| 4 | 0.950 | 0.949 | 0.950 | 0.949 | 0.950 |
| 6 | 0.947 | 0.948 | 0.947 | 0.953 | 0.951 |
| coming and going, as in the game | 0.945 | 0.945 | 0.945 | 0.949 | 0.950 |
| 2 minus 4 | -0.000 | 0.001 | -0.001 | -0.002 | 0.001 |

Bots at the table in the game, by share of the time (average 2.93):

| 0 | 1 | 2 | 3 | 4 |
| --- | --- | --- | --- | --- |
| 1% | 5% | 19% | 49% | 26% |

Every style at every table. None may return more than 1.00 per shot fired; lock styles also have a floor (hit rate in brackets). Enforced with 0 to 4 bots, the most the game can seat; more than that is only reported:

| Style | Bots | Bet 1 | Bet 2 | Bet 5 | Bet 10 | Bet 20 | Floor | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| auto-fire + target lock | 0 | 0.950 (94%) | 0.952 (93%) | 0.954 (97%) | 0.952 (97%) | 0.953 (99%) | 0.93 | PASS |
| auto-fire + target lock | 1 | 0.953 (94%) | 0.952 (93%) | 0.948 (97%) | 0.952 (97%) | 0.950 (99%) | 0.93 | PASS |
| auto-fire + target lock | 2 | 0.950 (94%) | 0.950 (93%) | 0.949 (97%) | 0.947 (97%) | 0.951 (99%) | 0.93 | PASS |
| auto-fire + target lock | 3 | 0.954 (94%) | 0.949 (93%) | 0.949 (97%) | 0.953 (96%) | 0.950 (99%) | 0.93 | PASS |
| auto-fire + target lock | 4 | 0.950 (93%) | 0.949 (92%) | 0.950 (96%) | 0.949 (96%) | 0.950 (99%) | 0.93 | PASS |
| auto-fire + target lock | 6 | 0.947 (93%) | 0.948 (92%) | 0.947 (96%) | 0.953 (96%) | 0.951 (98%) | 0.93 | PASS |
| auto-fire + target lock | as in the game | 0.945 (93%) | 0.945 (93%) | 0.945 (97%) | 0.949 (97%) | 0.950 (99%) | 0.93 | PASS |
| lock, minnows only | 0 | 0.929 (93%) | 0.929 (93%) | 0.936 (97%) | 0.938 (97%) | 0.941 (99%) | 0.91 | PASS |
| lock, minnows only | 1 | 0.926 (93%) | 0.924 (93%) | 0.932 (97%) | 0.938 (97%) | 0.940 (99%) | 0.91 | PASS |
| lock, minnows only | 2 | 0.921 (93%) | 0.917 (93%) | 0.935 (97%) | 0.936 (97%) | 0.937 (99%) | 0.91 | PASS |
| lock, minnows only | 3 | 0.920 (92%) | 0.922 (92%) | 0.931 (97%) | 0.937 (97%) | 0.937 (99%) | 0.91 | PASS |
| lock, minnows only | 4 | 0.917 (92%) | 0.921 (91%) | 0.935 (96%) | 0.938 (96%) | 0.935 (99%) | 0.91 | PASS |
| lock, minnows only | 6 | **0.906** (91%) | **0.905** (91%) | 0.928 (96%) | 0.932 (95%) | 0.931 (98%) | 0.91 | **OUTSIDE** (report only) |
| lock, minnows only | as in the game | 0.918 (92%) | 0.913 (92%) | 0.932 (97%) | 0.935 (96%) | 0.939 (99%) | 0.91 | PASS |
| lock, biggest fish only | 0 | 0.983 (97%) | 0.982 (96%) | 0.961 (99%) | 0.962 (98%) | 0.953 (99%) | 0.93 | PASS |
| lock, biggest fish only | 1 | 0.982 (97%) | 0.981 (96%) | 0.957 (99%) | 0.965 (98%) | 0.954 (99%) | 0.93 | PASS |
| lock, biggest fish only | 2 | 0.976 (97%) | 0.978 (97%) | 0.965 (99%) | 0.959 (98%) | 0.952 (99%) | 0.93 | PASS |
| lock, biggest fish only | 3 | 0.984 (97%) | 0.980 (96%) | 0.963 (98%) | 0.961 (98%) | 0.956 (99%) | 0.93 | PASS |
| lock, biggest fish only | 4 | 0.991 (96%) | 0.989 (96%) | 0.971 (98%) | 0.964 (98%) | 0.951 (99%) | 0.93 | PASS |
| lock, biggest fish only | 6 | 0.996 (96%) | 0.997 (96%) | 0.969 (98%) | 0.976 (98%) | 0.958 (99%) | 0.93 | PASS |
| lock, biggest fish only | as in the game | 0.978 (97%) | 0.980 (96%) | 0.963 (98%) | 0.966 (98%) | 0.954 (99%) | 0.93 | PASS |
| auto-fire, no lock | 0 | 0.798 (81%) | 0.793 (80%) | 0.871 (91%) | 0.871 (90%) | 0.912 (96%) | none | PASS |
| auto-fire, no lock | 1 | 0.798 (82%) | 0.798 (81%) | 0.870 (91%) | 0.874 (90%) | 0.910 (96%) | none | PASS |
| auto-fire, no lock | 2 | 0.799 (82%) | 0.791 (81%) | 0.875 (91%) | 0.874 (91%) | 0.919 (96%) | none | PASS |
| auto-fire, no lock | 3 | 0.804 (82%) | 0.799 (81%) | 0.872 (91%) | 0.875 (91%) | 0.912 (96%) | none | PASS |
| auto-fire, no lock | 4 | 0.806 (82%) | 0.796 (80%) | 0.879 (91%) | 0.877 (90%) | 0.916 (96%) | none | PASS |
| auto-fire, no lock | 6 | 0.796 (81%) | 0.796 (80%) | 0.878 (90%) | 0.875 (89%) | 0.915 (95%) | none | PASS |
| auto-fire, no lock | as in the game | 0.799 (82%) | 0.794 (80%) | 0.873 (91%) | 0.867 (90%) | 0.908 (95%) | none | PASS |
| aiming by hand | 0 | 0.907 (92%) | 0.916 (92%) | 0.936 (97%) | 0.940 (97%) | 0.939 (99%) | none | PASS |
| aiming by hand | 1 | 0.907 (93%) | 0.918 (92%) | 0.934 (97%) | 0.940 (97%) | 0.942 (99%) | none | PASS |
| aiming by hand | 2 | 0.901 (93%) | 0.913 (93%) | 0.930 (97%) | 0.932 (97%) | 0.943 (99%) | none | PASS |
| aiming by hand | 3 | 0.904 (93%) | 0.916 (92%) | 0.925 (97%) | 0.934 (97%) | 0.935 (99%) | none | PASS |
| aiming by hand | 4 | 0.894 (92%) | 0.904 (92%) | 0.927 (97%) | 0.929 (97%) | 0.935 (99%) | none | PASS |
| aiming by hand | 6 | 0.886 (92%) | 0.904 (92%) | 0.922 (96%) | 0.930 (96%) | 0.933 (98%) | none | PASS |
| aiming by hand | as in the game | 0.898 (92%) | 0.907 (92%) | 0.926 (97%) | 0.932 (97%) | 0.937 (99%) | none | PASS |
| minnows only, clear shots only | 0 | 0.775 (80%) | 0.758 (79%) | 0.828 (91%) | 0.826 (91%) | 0.850 (97%) | 0.75 (report only) | PASS |
| minnows only, clear shots only | 1 | 0.764 (79%) | 0.752 (78%) | 0.820 (91%) | 0.814 (91%) | 0.847 (97%) | 0.75 (report only) | PASS |
| minnows only, clear shots only | 2 | 0.751 (79%) | **0.742** (78%) | 0.808 (91%) | 0.810 (91%) | 0.838 (97%) | 0.75 (report only) | **LOW** |
| minnows only, clear shots only | 3 | 0.756 (78%) | **0.737** (77%) | 0.808 (91%) | 0.805 (90%) | 0.837 (97%) | 0.75 (report only) | **LOW** |
| minnows only, clear shots only | 4 | 0.752 (77%) | **0.736** (76%) | 0.801 (90%) | 0.800 (90%) | 0.831 (97%) | 0.75 (report only) | **LOW** |
| minnows only, clear shots only | 6 | **0.720** (76%) | **0.713** (75%) | 0.792 (89%) | 0.785 (88%) | 0.815 (96%) | 0.75 (report only) | **LOW** |
| minnows only, clear shots only | as in the game | 0.757 (78%) | **0.743** (77%) | 0.809 (91%) | 0.810 (90%) | 0.836 (97%) | 0.75 (report only) | **LOW** |

Capture chance per roll, once at zero HP:

| Bots | Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x75 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 1 | 80.44% | 33.90% | 15.69% | 7.34% | 2.31% | 1.43% |
| 0 | 2 | 79.65% | 33.65% | 15.58% | 7.28% | 2.29% | 1.42% |
| 0 | 5 | 72.58% | 31.37% | 14.54% | 6.81% | 2.15% | 1.33% |
| 0 | 10 | 71.97% | 31.17% | 14.45% | 6.77% | 2.14% | 1.32% |
| 0 | 20 | 68.39% | 29.98% | 13.90% | 6.51% | 2.06% | 1.27% |
| 1 | 1 | 83.67% | 34.89% | 16.14% | 7.55% | 2.37% | 1.47% |
| 1 | 2 | 82.51% | 34.54% | 15.98% | 7.47% | 2.35% | 1.46% |
| 1 | 5 | 75.22% | 32.23% | 14.93% | 6.99% | 2.20% | 1.37% |
| 1 | 10 | 74.21% | 31.91% | 14.78% | 6.92% | 2.18% | 1.35% |
| 1 | 20 | 70.64% | 30.73% | 14.25% | 6.67% | 2.11% | 1.31% |
| 2 | 1 | 86.80% | 35.84% | 16.57% | 7.74% | 2.43% | 1.51% |
| 2 | 2 | 85.38% | 35.42% | 16.38% | 7.65% | 2.40% | 1.50% |
| 2 | 5 | 78.00% | 33.13% | 15.34% | 7.18% | 2.26% | 1.40% |
| 2 | 10 | 76.80% | 32.75% | 15.16% | 7.10% | 2.24% | 1.39% |
| 2 | 20 | 72.96% | 31.50% | 14.60% | 6.83% | 2.16% | 1.34% |
| 3 | 1 | 93.19% | 37.73% | 17.42% | 8.13% | 2.54% | 1.59% |
| 3 | 2 | 90.57% | 36.96% | 17.08% | 7.98% | 2.49% | 1.56% |
| 3 | 5 | 81.68% | 34.28% | 15.86% | 7.42% | 2.33% | 1.45% |
| 3 | 10 | 80.59% | 33.94% | 15.71% | 7.35% | 2.31% | 1.44% |
| 3 | 20 | 76.07% | 32.51% | 15.06% | 7.05% | 2.22% | 1.38% |
| 4 | 1 | 99.10% | 39.40% | 18.18% | 8.48% | 2.64% | 1.66% |
| 4 | 2 | 96.08% | 38.55% | 17.80% | 8.31% | 2.59% | 1.62% |
| 4 | 5 | 85.95% | 35.59% | 16.46% | 7.69% | 2.41% | 1.50% |
| 4 | 10 | 84.24% | 35.07% | 16.22% | 7.58% | 2.38% | 1.48% |
| 4 | 20 | 78.81% | 33.38% | 15.45% | 7.23% | 2.28% | 1.41% |
| 6 | 1 | 100.00% | 42.57% | 19.61% | 9.13% | 2.83% | 1.78% |
| 6 | 2 | 100.00% | 41.33% | 19.05% | 8.88% | 2.75% | 1.73% |
| 6 | 5 | 92.93% | 37.65% | 17.39% | 8.12% | 2.54% | 1.59% |
| 6 | 10 | 90.98% | 37.08% | 17.13% | 8.00% | 2.50% | 1.56% |
| 6 | 20 | 84.07% | 35.02% | 16.20% | 7.57% | 2.38% | 1.48% |

**The rest is with 3 bots and the reference style.**

| Bet | Shots/sec | RTP per shot fired | Std. error | RTP per hit | Hit rate | Shots per capture | Paid out by the rolls |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 8 | 0.9535 | 0.0018 | 1.0189 | 93.6% | 8.7 | 0.955 ± 0.006 |
| 2 | 9 | 0.9487 | 0.0021 | 1.0212 | 92.9% | 8.8 | 0.956 ± 0.006 |
| 5 | 10 | 0.9489 | 0.0018 | 0.9804 | 96.8% | 9.0 | 0.951 ± 0.006 |
| 10 | 11 | 0.9529 | 0.0015 | 0.9879 | 96.5% | 9.1 | 0.952 ± 0.006 |
| 20 | 12 | 0.9499 | 0.0024 | 0.9623 | 98.7% | 9.3 | 0.957 ± 0.006 |

Hits to bring a fish to zero HP, measured on every fish that got there:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x75 |
| --- | --- | --- | --- | --- | --- | --- |
| HP | 1 | 1 | 2 | 4 | 9 | 20 |
| 1 | 1.00 | 1.00 | 2.00 | 4.00 | 9.00 | 20.00 |
| 2 | 1.00 | 1.00 | 2.00 | 4.00 | 9.00 | 20.00 |
| 5 | 1.00 | 1.00 | 2.00 | 4.00 | 9.00 | 20.00 |
| 10 | 1.00 | 1.00 | 2.00 | 4.00 | 9.00 | 20.00 |
| 20 | 1.00 | 1.00 | 2.00 | 4.00 | 9.00 | 20.00 |

Average hits to capture a fish fought to the end (HP + 1 / chance):

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x75 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 2.1 | 3.7 | 7.7 | 16.3 | 48.4 | 82.9 |
| 2 | 2.1 | 3.7 | 7.9 | 16.5 | 49.1 | 84.2 |
| 5 | 2.2 | 3.9 | 8.3 | 17.5 | 51.9 | 89.0 |
| 10 | 2.2 | 3.9 | 8.4 | 17.6 | 52.3 | 89.6 |
| 20 | 2.3 | 4.1 | 8.6 | 18.2 | 54.0 | 92.6 |

Shots spent per capture, counting misses and fish that got away:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x75 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 2.4 | 4.2 | 9.1 | 20.1 | 73.8 | 125.0 |
| 2 | 2.4 | 4.2 | 9.2 | 20.0 | 70.9 | 122.0 |
| 5 | 2.4 | 4.2 | 9.3 | 20.6 | 66.3 | 124.5 |
| 10 | 2.4 | 4.3 | 9.2 | 20.2 | 66.8 | 123.6 |
| 20 | 2.5 | 4.3 | 9.3 | 19.8 | 66.0 | 114.4 |

Escape rate: of the fish that took at least one hit, how many left the screen uncaptured:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x75 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 1.7% | 4.6% | 7.7% | 15.5% | 62.6% | 59.8% |
| 2 | 1.5% | 3.9% | 6.6% | 13.9% | 58.8% | 55.0% |
| 5 | 1.4% | 3.8% | 5.7% | 13.2% | 55.2% | 52.9% |
| 10 | 1.2% | 3.0% | 5.2% | 10.9% | 52.9% | 48.4% |
| 20 | 1.0% | 2.8% | 4.2% | 9.7% | 49.2% | 44.9% |

Taken by a bot: of the fish the player hit at least once, how many a bot caught:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x75 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 10.4% | 13.5% | 21.5% | 27.9% | 11.1% | 9.9% |
| 2 | 8.7% | 12.3% | 20.4% | 25.3% | 10.8% | 9.5% |
| 5 | 10.2% | 12.3% | 20.3% | 25.4% | 10.1% | 9.7% |
| 10 | 9.2% | 11.4% | 18.8% | 23.9% | 9.3% | 11.1% |
| 20 | 9.3% | 11.8% | 18.5% | 22.4% | 9.8% | 9.6% |
<!-- sim:end -->
