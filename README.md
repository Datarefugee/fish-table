# Coral Kaboom

A coins-only arcade game. Every player starts with 500 free coins, and can claim 500 daily coins right away. Coins have no cash value: they can't be bought, sold or cashed out.

**The model.** Coins are free: players get them at signup and daily, and no purchase is ever needed. The game is framed as a sweepstakes-style promotion, not a casino. There are no payouts. We hold no gambling or sweepstakes licence. Geofencing is deferred: nothing checks a player's location or age yet, so the footer and `/terms` leave local law to the player. Text players see says "coins", "prizes" and "cost per shot", never "bet" or "casino"; the one exception is `/terms`, which says this is not a licensed casino. The footer's wording is in `src/footer.html`.

It needs Node 22+ and an empty Postgres (14+) database:

    export DATABASE_URL=postgres://user:password@localhost:5432/fish_cannon
    npm run dev     # installs packages, then runs the API and the game

`npm run build` type-checks, runs the RTP check below and fails if any bet step is out of range. After it, `npm start` in `server/` serves the game and the API together.

## Capture model

Each species has fixed HP and a fixed multiplier:

| | minnow | clownfish | puffer | turtle | shark | dragon | kraken |
| --- | --- | --- | --- | --- | --- | --- | --- |
| HP | 1 | 1 | 2 | 4 | 9 | 20 | 60 |
| Multiplier | x3 | x5 | x10 | x20 | x50 | x75 | x200 |

Every shot that lands takes exactly 1 HP, at every bet. The bet only scales the win. Once a fish is at zero HP, each further hit is one capture roll:

    p = RTP × rtpBias × norm / (multiplier − RTP × rtpBias × norm × HP), at most 1

- A failed roll leaves the fish at zero HP, so the next hit rolls again. That is what the formula assumes: a capture takes HP + 1/p hits on average, so a fish fought to the end returns RTP × rtpBias × norm per hit.
- `norm` is one number per bet step and number of bots at the table, found by the simulator. It makes up for shots that earn nothing: misses, and hits on fish that then swim away or are caught by a bot. The return over all shots fired then comes out at RTP.
- Because of `norm`, the chance per roll differs a little between bets. HP never does.
- **HP does not change how long a fight is.** Capturing a fish takes multiplier / (RTP × rtpBias × norm) hits on average, and HP is not in that. HP only decides how many of those hits are guaranteed wear and how many are rolls. To make a fight shorter, lower the multiplier or raise `rtpBias`; cutting HP will not do it. (HP has one side effect: it changes how much damage is lost on fish that escape, so recalibrating moves `norm` a little.)
- **Changing the bet during a fight does not pay.** A capture wins `prize` in `src/capture.ts`:

      wear  = HP / (HP + 1 / p), the wear's part of an average fight
      prize = multiplier × ((1 − wear) × bet of the roll that caught it + wear × average bet of the HP wear hits), rounded down

  At one bet throughout that is exactly bet × multiplier. Paying only by the last bet let a player wear fish down at 1 and roll at 20. The sum of all bets / HP is no answer either: a fight takes many more hits than HP, so it would pay several times the stake.
- `norm` lives in `src/calibration.json`. After changing fish, cannon, spawn or multiplier settings, run `npm run calibrate`.

The game shows the hits left on the locked fish, or else the one nearest the crosshair. Fish redden as they lose HP, and pulse gold at zero.

`npm run calibrate` stops without saving if any hit rate moved 0.005 or more between its last two rounds.

The simulator runs the same rules code as the game, collisions included (`World.update()` in `src/core.ts`). Its reference player uses auto-fire with target lock.

### Kraken

The biggest prize. It crosses at 8 to 9.2 px/s, so its centre is on screen, where lock can hold it, for at least 60 seconds. Only one swims at a time (`alone` in `src/config.ts`). Because it stays so long, it is seen more than its spawn weight suggests: at weight 0.05 about 4 an hour, on the table 12% of the time. At 0.3 it was 40%.

Its art in `src/art.ts` is grey-blue. The WebGL shader in `src/holo.ts` lays the hologram over it: a drifting spectrum, scanlines, additive glow and colour fringe. Without WebGL it is drawn plain. A banner (`src/banner.ts`) and a sound announce it as it comes into view.

### Seats and bots

The table has 5 seats. The player gets one at random. Bots come and go in the others: usually 3, often 2 or 4, and now and then 0 or 1 for a minute or two. The player walks up to an empty table or a half-full one, and bots arrive 10 to 60 seconds apart. Empty seats show as empty.

As far as coins go bots are for show: their balances are made up in the browser and never reach the server or the ledger. The game says "Bots fill empty seats." beside the seats panel and on `/terms`. The count of real players comes from the server and covers every room, so it has nothing to do with how many seats are taken.

Bots do change the odds, which is why the simulator plays with them (`src/seats/bots.ts` is the same code in both). They fire at the same fish, roll from the same chances and take the fish when they capture it. Wear is counted per seat: a seat rolls only after landing the fish's HP itself, so nobody profits from fish that others wore down. Whoever captures the fish gets the whole prize.

Every extra bot takes more fish the player has already shot at, so each number of bots has its own `norm`, calibrated on the player's seat. That keeps the player's return at 0.95 whatever the table looks like. A roll uses the odds for the number of bots at the moment of the roll, even if the shot was fired before one came or went. The server sends the odds for 0 to 4 bots when a session starts. There is a set for 6 bots too, which only the simulator uses: its return is reported, not enforced. `npm run sim`, and so the build, fails if the game could ever seat more than 4 bots (`sim/bot-cap.ts`). Changing the bots' skill (0.5 to 0.85), or how they aim, fire or pick targets needs `npm run calibrate`. Each bot goes for the nearest fish, the biggest, the best value or a random one, never what the player is hitting. Every 4 to 10 minutes of wearing something from the shop, a bot remarks on it (`src/seats/remarks.ts`, which the simulator does not load).

`?room=` labels the table. Nothing is networked yet.

### Shot looks

| Tier (bet) | Shot |
| --- | --- |
| 1 (1) | Plain round shot |
| 2 (2) | Green laser |
| 3 (5) | Twin blue laser |
| 4 (10) | Lightning |
| 5 (20) | Plasma |

The look follows from the tier alone, for bots too, in their seat's colour. A shot trail from the shop replaces it while it is worn. A shot hits one fish, so nothing here may suggest more: no blasts, no arcs to other fish. The looks are in `src/art.ts` and `src/projectile.ts`, which the simulator does not load.

### Catch effects

`tierOf` in `src/celebrate.ts` sorts catches by prize multiplier, for both `src/fx.ts` and `src/sound.ts`. Most catches are small and stay quiet, so that the big ones stand out.

| Prize | On screen | Sound |
| --- | --- | --- |
| 3x, 5x | Small pop | Pop, one clink |
| 10x, 20x | Bigger burst, 2 or 3 coins, small shake | Pop, 2 or 3 clinks |
| 50x | Large burst, 18 coins, real shake | Boom and pouring coins |
| 75x | Screen flash, 44 coins, strong shake | Fanfare |
| 200x | Longer flash, rings in six colours, four waves of up to 60 coins, longest and strongest shake | Boom, long fanfare, pouring coins |

- `MOST` in `src/fx.ts` caps what is alive at once at 190 sparks, bubbles and coins, however much is caught.
- Bots' catches never shake, flash, throw coins or make a sound. What they win shows only in the feed, by the seat's name, as a number over the fish would read as the player's win. A bot that takes the kraken gets a banner.
- With "reduce motion" on in the player's device there is no shake, and the flash is a quarter as strong.

### Water

The water drifts from blue through green to violet and back in 60 seconds (`src/background.ts`, colours in `src/textures.ts`). The three are equally bright, so nothing flashes. With "reduce motion" on it keeps its colour.

### Sound

The effects are made in the browser by code. The music is a file, also made by code, because iPhones buzzed when they had to mix it while drawing the game. `AUDIO.md` records where it comes from. Nothing plays before the first finished tap, because phones block sound until then.

- `src/sound.ts`: the player's own catches, by size of prize (above). Catches within 2 seconds of each other are a streak, and each one plays the next note up. Bots make no sound.
- `src/music.ts`: makes the quiet 48 second loop in `public/music.wav`. After a change here, render the file again.
- Sound pauses while the page is out of view and comes back with it. If a phone leaves it silent, the next tap starts it afresh.
- The two buttons at the top switch effects and music. The choice stays in the browser.

### Live hit rate

The game logs its real hit rate per bet step to the console every 60 seconds, and warns when a step with at least 500 finished shots is more than 2 points away from `src/calibration.json`. Open the game with `?debug` or `#debug` to see it on screen. Styles that miss more often, such as auto-fire without lock at bet 20, can set off the warning too.

"RTP per shot fired" values each simulated roll at its capture chance × prize. "Paid out by the rolls" adds up the actual random wins; it has the same average but is much noisier because of the rare big prizes.

## Server

`server/` is an Express + Postgres API. It needs the `src/` folder beside it, because both read `bet-steps.json`, `multipliers.json`, `hp.json`, `calibration.json`, `daily.json` and `cosmetics.json` there.

    cd server && npm install
    npm run seed                 # test player with 100000 coins; prints a password and a token
    npm start
    npm run make-admin -- name   # lets a player open /admin
    npm run report               # the admin report in the terminal; add -- name for one player
    TEST_DATABASE_URL=postgres://.../throwaway npm test

- The server owns the balance. The browser stores only the login token, asks for the balance when it loads, and shows results at once while the server catches up. If the two disagree, or the server refuses a shot, the server's balance is taken and the number flashes red.
- `POST /api/signup` and `/api/login` take `{"username", "password"}`. 5 requests a minute per IP, together with demos. Passwords are stored as salted scrypt hashes. There is no password reset.
- `POST /api/demo` makes a throwaway account with a random name and logs it in: the "Play demo" button. It gets the same coins as any other, and is marked `players.is_demo`. Its password is random and shown to nobody, so logging out ends it. Demos are on no leaderboard and not in the admin report, and they are never deleted: the ledger is append-only.
- `POST /api/shot` stores one finished shot, sent the moment it hits a fish or uses its last bounce: `{"bet", "species", "hit", "captured", "fish"}`, with `species` null for a miss. `fish` is the page's own name for that one fish, so that the server can add up the player's earlier hits on it. It needs a bearer token and an `Idempotency-Key` header. 40 requests a second per player. The server works out the win from the bets it has stored for that fish (see the capture model), and stores the debit, the win and the shot in one transaction. Any payout in the request is ignored.
- Signing up, logging in and `GET /api/me` also return `odds`, the capture chances for 0 to 4 bots from `src/calibration.json`. The game rolls from those. `chances` repeats the ones for no bots, for pages opened before there were bots. The session report compares with the usual table of 3 bots, because the number of bots at each shot is not stored.
- `POST /api/daily` gives 500 coins (ledger kind `daily`) if the balance is under 2,000 and the player's last daily coins were more than 20 hours ago, or never. It returns the balance and `next_daily_at`, or 409 `too_soon` or `balance_too_high` with the same fields. `next_daily_at` is null when there is no wait. The figures are in `src/daily.json`. The game shows a "Get coins" button when a player can have them.
- `GET /api/online` returns how many players were seen in the last 90 seconds. The game asks once a minute while it is on screen.
- `GET /api/leaderboard` returns both leaderboards as this player sees them. See below.
- `POST /api/logout` ends the session.
- Sessions expire after 30 days without use. A daily job deletes them, and idempotency records older than 30 days. Shots and the ledger are kept.
- Behind a reverse proxy, set `CLIENT_IP_HEADER` to the header it puts the player's IP in, if it always overwrites that header, or else `TRUST_PROXY` to the number of proxies. With neither, all players share one IP limit. Rate limits are counted per server process. Use HTTPS in public, as passwords are sent to the server.

### Shop

`src/cosmetics.json` lists 13 looks for the cannon, shots and name, with fixed prices in coins. The two dearest, `"finish": "holo"`, put the kraken's hologram (`src/holo.ts`) on the cannon and the shots; `colour` is what is shown without WebGL. They are looks only: nothing in `src/core.ts` or the odds knows about them. There is no other way to pay, and no gifting, trading or resale.

- `POST /api/shop/buy` with `{"item", "price"}` and an `Idempotency-Key` debits the price (ledger kind `cosmetic`), adds the item and puts it on, in one transaction. `price` is what the player was shown; if it is not the current one the answer is 409 `price_changed`.
- `POST /api/shop/wear` with `{"kind", "item"}` puts an owned item on; `item` null takes that kind off.
- Signing up, logging in and `GET /api/me` return `cosmetics`: what the player owns and wears.
- An item can be repriced or removed in the file. A removed one disappears from its owners, so give the coins back with an adjustment.

### Leaderboards

`server/leaderboard.js` works both boards out from the `shots` table. The game sends no scores.

- **Points** are the fish's multiplier, whatever the shot cost. A day's score is the most points in 50 stored shots in a row. A week's score adds up a player's best 5 days. Days are UTC and weeks start on Monday. There are no prizes.
- **Bots** are marked BOT. At most 4 are on a board, never in the first three places, which show as open until real players take them. Their scores depend on the date alone, from 30 to 80 a day, and each plays 3 days a week. Half of ordinary players beat 80 within about 200 shots. With 10 real players on a board its bots are gone.
- **Days that are too lucky** are kept off, and the player is told so. The server has only the browser's word for a catch, so a day more than 5 sigma above the expected return does not count. Days under 60 shots are judged as if they had 60, so that two big catches early on are no problem. The day's first Kraken is left out of the test if the server has the 61 hits it takes, so the best catch in the game always counts; further ones that day are tested. Of 19,000 simulated honest days one was held back, and only until more shots came in. The 3 sigma flag of the admin report would also hide honest players on a lucky day. A cheat who stays below the limit is still not caught.
- **Admins, demos and test players** (names starting with `claude_test`) are on no board, which also keeps the names of admin accounts private.
- The boards are refreshed at most every 5 seconds. Finished days are kept in memory, so only today's shots are read each time.

### Admin report

Open `/admin` and log in with an admin account. `ADMIN_PASSWORD` makes one (see Deployment). To make another, create a player in the game, then run `npm run make-admin -- username` in `server/` (add `--remove` to undo).

It leaves demos out, though `npm run report -- name` still shows one by name. It shows one card per login: shots, hit rate against the calibrated one, measured return, the difference from 0.95, and that difference in sigmas (how far ordinary luck moves a return over that many shots). A session of 50 shots or more whose return is outside 3 sigma is flagged, high or low. The hit rate never flags one. Under 500 shots a single lucky dragon can do that, so those flags say so. Players who never use lock really do return less, so a long session of theirs can be flagged low.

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
| 0 | 0.949 | 0.948 | 0.954 | 0.951 | 0.951 |
| 1 | 0.953 | 0.948 | 0.950 | 0.951 | 0.950 |
| 2 | 0.957 | 0.950 | 0.950 | 0.952 | 0.950 |
| 3 | 0.952 | 0.951 | 0.949 | 0.952 | 0.951 |
| 4 | 0.952 | 0.949 | 0.953 | 0.945 | 0.949 |
| 6 | 0.954 | 0.947 | 0.948 | 0.947 | 0.954 |
| coming and going, as in the game | 0.946 | 0.949 | 0.944 | 0.946 | 0.948 |
| 2 minus 4 | 0.005 | 0.001 | -0.003 | 0.008 | 0.001 |

Bots at the table in the game, by share of the time (average 2.93):

| 0 | 1 | 2 | 3 | 4 |
| --- | --- | --- | --- | --- |
| 2% | 4% | 19% | 49% | 26% |

Every style at every table. None may return more than 1.00 per shot fired; lock styles also have a floor (hit rate in brackets). Enforced with 0 to 4 bots, the most the game can seat; more than that is only reported:

| Style | Bots | Bet 1 | Bet 2 | Bet 5 | Bet 10 | Bet 20 | Floor | Result |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| auto-fire + target lock | 0 | 0.949 (94%) | 0.948 (93%) | 0.954 (97%) | 0.951 (97%) | 0.951 (99%) | 0.93 | PASS |
| auto-fire + target lock | 1 | 0.953 (94%) | 0.948 (93%) | 0.950 (97%) | 0.951 (97%) | 0.950 (99%) | 0.93 | PASS |
| auto-fire + target lock | 2 | 0.957 (94%) | 0.950 (93%) | 0.950 (97%) | 0.952 (97%) | 0.950 (99%) | 0.93 | PASS |
| auto-fire + target lock | 3 | 0.952 (94%) | 0.951 (93%) | 0.949 (97%) | 0.952 (97%) | 0.951 (99%) | 0.93 | PASS |
| auto-fire + target lock | 4 | 0.952 (93%) | 0.949 (93%) | 0.953 (97%) | 0.945 (96%) | 0.949 (99%) | 0.93 | PASS |
| auto-fire + target lock | 6 | 0.954 (93%) | 0.947 (92%) | 0.948 (96%) | 0.947 (96%) | 0.954 (98%) | 0.93 | PASS |
| auto-fire + target lock | as in the game | 0.946 (93%) | 0.949 (93%) | 0.944 (97%) | 0.946 (97%) | 0.948 (99%) | 0.93 | PASS |
| lock, minnows only | 0 | 0.931 (93%) | 0.928 (93%) | 0.938 (97%) | 0.940 (97%) | 0.938 (99%) | 0.91 | PASS |
| lock, minnows only | 1 | 0.926 (93%) | 0.923 (93%) | 0.938 (97%) | 0.932 (97%) | 0.932 (99%) | 0.91 | PASS |
| lock, minnows only | 2 | 0.917 (93%) | 0.921 (93%) | 0.928 (97%) | 0.938 (97%) | 0.943 (99%) | 0.91 | PASS |
| lock, minnows only | 3 | 0.917 (93%) | 0.921 (92%) | 0.927 (97%) | 0.936 (97%) | 0.936 (99%) | 0.91 | PASS |
| lock, minnows only | 4 | 0.910 (92%) | 0.913 (92%) | 0.931 (97%) | 0.929 (96%) | 0.937 (99%) | 0.91 | PASS |
| lock, minnows only | 6 | **0.906** (92%) | 0.911 (91%) | 0.932 (96%) | 0.930 (96%) | 0.942 (98%) | 0.91 | **OUTSIDE** (report only) |
| lock, minnows only | as in the game | 0.919 (93%) | 0.914 (92%) | 0.926 (97%) | 0.934 (97%) | 0.938 (99%) | 0.91 | PASS |
| lock, biggest fish only | 0 | 0.979 (97%) | 0.979 (96%) | 0.968 (99%) | 0.967 (98%) | 0.953 (99%) | 0.93 | PASS |
| lock, biggest fish only | 1 | 0.983 (97%) | 0.979 (96%) | 0.954 (99%) | 0.967 (98%) | 0.953 (99%) | 0.93 | PASS |
| lock, biggest fish only | 2 | 0.975 (97%) | 0.983 (97%) | 0.967 (99%) | 0.960 (98%) | 0.955 (99%) | 0.93 | PASS |
| lock, biggest fish only | 3 | 0.986 (97%) | 0.984 (96%) | 0.958 (98%) | 0.962 (98%) | 0.958 (99%) | 0.93 | PASS |
| lock, biggest fish only | 4 | 0.986 (96%) | 0.983 (96%) | 0.967 (98%) | 0.961 (98%) | 0.951 (99%) | 0.93 | PASS |
| lock, biggest fish only | 6 | 0.995 (96%) | 0.992 (96%) | 0.972 (98%) | 0.972 (98%) | 0.959 (99%) | 0.93 | PASS |
| lock, biggest fish only | as in the game | 0.975 (97%) | 0.984 (96%) | 0.959 (98%) | 0.959 (98%) | 0.947 (99%) | 0.93 | PASS |
| auto-fire, no lock | 0 | 0.794 (81%) | 0.794 (80%) | 0.874 (91%) | 0.870 (90%) | 0.915 (96%) | none | PASS |
| auto-fire, no lock | 1 | 0.799 (82%) | 0.794 (81%) | 0.873 (91%) | 0.873 (91%) | 0.919 (96%) | none | PASS |
| auto-fire, no lock | 2 | 0.805 (83%) | 0.796 (82%) | 0.874 (91%) | 0.874 (91%) | 0.911 (96%) | none | PASS |
| auto-fire, no lock | 3 | 0.802 (82%) | 0.801 (81%) | 0.872 (91%) | 0.874 (90%) | 0.914 (96%) | none | PASS |
| auto-fire, no lock | 4 | 0.801 (82%) | 0.801 (81%) | 0.879 (91%) | 0.874 (90%) | 0.914 (95%) | none | PASS |
| auto-fire, no lock | 6 | 0.802 (81%) | 0.795 (80%) | 0.872 (90%) | 0.872 (90%) | 0.911 (95%) | none | PASS |
| auto-fire, no lock | as in the game | 0.797 (81%) | 0.800 (81%) | 0.874 (91%) | 0.871 (90%) | 0.907 (96%) | none | PASS |
| aiming by hand | 0 | 0.910 (93%) | 0.916 (92%) | 0.943 (97%) | 0.947 (97%) | 0.945 (99%) | none | PASS |
| aiming by hand | 1 | 0.911 (93%) | 0.912 (93%) | 0.934 (97%) | 0.943 (97%) | 0.939 (99%) | none | PASS |
| aiming by hand | 2 | 0.904 (93%) | 0.913 (93%) | 0.930 (97%) | 0.931 (97%) | 0.940 (99%) | none | PASS |
| aiming by hand | 3 | 0.905 (93%) | 0.915 (92%) | 0.928 (97%) | 0.941 (97%) | 0.936 (99%) | none | PASS |
| aiming by hand | 4 | 0.898 (93%) | 0.904 (92%) | 0.922 (97%) | 0.932 (97%) | 0.934 (99%) | none | PASS |
| aiming by hand | 6 | 0.891 (92%) | 0.901 (92%) | 0.922 (96%) | 0.927 (96%) | 0.935 (98%) | none | PASS |
| aiming by hand | as in the game | 0.900 (93%) | 0.905 (92%) | 0.924 (97%) | 0.930 (97%) | 0.934 (99%) | none | PASS |
| minnows only, clear shots only | 0 | 0.774 (80%) | 0.758 (79%) | 0.831 (92%) | 0.828 (91%) | 0.852 (97%) | 0.75 (report only) | PASS |
| minnows only, clear shots only | 1 | 0.770 (79%) | 0.751 (78%) | 0.823 (92%) | 0.823 (91%) | 0.842 (97%) | 0.75 (report only) | PASS |
| minnows only, clear shots only | 2 | 0.761 (79%) | **0.741** (78%) | 0.806 (91%) | 0.805 (91%) | 0.840 (97%) | 0.75 (report only) | **LOW** |
| minnows only, clear shots only | 3 | 0.760 (78%) | **0.740** (77%) | 0.808 (91%) | 0.805 (90%) | 0.832 (97%) | 0.75 (report only) | **LOW** |
| minnows only, clear shots only | 4 | 0.750 (77%) | **0.740** (76%) | 0.803 (90%) | 0.803 (90%) | 0.833 (97%) | 0.75 (report only) | **LOW** |
| minnows only, clear shots only | 6 | **0.730** (76%) | **0.720** (75%) | 0.797 (89%) | 0.793 (89%) | 0.820 (96%) | 0.75 (report only) | **LOW** |
| minnows only, clear shots only | as in the game | 0.756 (78%) | **0.746** (77%) | 0.810 (91%) | 0.810 (90%) | 0.837 (97%) | 0.75 (report only) | **LOW** |
| lock, worn down at the lowest bet | 0 | 0.949 (94%) | 0.929 (93%) | 0.939 (96%) | 0.947 (96%) | 0.944 (97%) | none | PASS |
| lock, worn down at the lowest bet | 1 | 0.951 (94%) | 0.935 (94%) | 0.946 (96%) | 0.944 (96%) | 0.947 (97%) | none | PASS |
| lock, worn down at the lowest bet | 2 | 0.953 (94%) | 0.940 (94%) | 0.944 (96%) | 0.944 (96%) | 0.951 (97%) | none | PASS |
| lock, worn down at the lowest bet | 3 | 0.953 (94%) | 0.943 (93%) | 0.948 (95%) | 0.951 (95%) | 0.951 (96%) | none | PASS |
| lock, worn down at the lowest bet | 4 | 0.948 (93%) | 0.942 (93%) | 0.955 (95%) | 0.954 (95%) | 0.949 (96%) | none | PASS |
| lock, worn down at the lowest bet | 6 | 0.951 (93%) | 0.947 (93%) | 0.963 (94%) | 0.963 (94%) | 0.965 (95%) | none | PASS |
| lock, worn down at the lowest bet | as in the game | 0.942 (94%) | 0.938 (93%) | 0.946 (95%) | 0.946 (95%) | 0.943 (96%) | none | PASS |

Capture chance per roll, once at zero HP:

| Bots | Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x75 | kraken x200 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | 1 | 81.47% | 34.22% | 15.83% | 7.40% | 2.33% | 1.45% | 0.41% |
| 0 | 2 | 80.48% | 33.91% | 15.69% | 7.34% | 2.31% | 1.43% | 0.41% |
| 0 | 5 | 73.64% | 31.72% | 14.70% | 6.88% | 2.17% | 1.35% | 0.38% |
| 0 | 10 | 73.16% | 31.56% | 14.63% | 6.85% | 2.16% | 1.34% | 0.38% |
| 0 | 20 | 69.34% | 30.30% | 14.05% | 6.58% | 2.08% | 1.29% | 0.37% |
| 1 | 1 | 84.90% | 35.27% | 16.31% | 7.62% | 2.39% | 1.49% | 0.42% |
| 1 | 2 | 83.53% | 34.85% | 16.12% | 7.54% | 2.37% | 1.47% | 0.42% |
| 1 | 5 | 76.27% | 32.58% | 15.09% | 7.06% | 2.23% | 1.38% | 0.39% |
| 1 | 10 | 75.36% | 32.28% | 14.95% | 7.00% | 2.21% | 1.37% | 0.39% |
| 1 | 20 | 71.66% | 31.07% | 14.40% | 6.74% | 2.13% | 1.32% | 0.38% |
| 2 | 1 | 88.35% | 36.31% | 16.78% | 7.84% | 2.45% | 1.53% | 0.44% |
| 2 | 2 | 86.78% | 35.84% | 16.57% | 7.74% | 2.43% | 1.51% | 0.43% |
| 2 | 5 | 78.94% | 33.42% | 15.47% | 7.24% | 2.28% | 1.41% | 0.40% |
| 2 | 10 | 77.69% | 33.03% | 15.29% | 7.15% | 2.25% | 1.40% | 0.40% |
| 2 | 20 | 73.92% | 31.81% | 14.74% | 6.90% | 2.18% | 1.35% | 0.39% |
| 3 | 1 | 94.49% | 38.10% | 17.59% | 8.21% | 2.56% | 1.60% | 0.46% |
| 3 | 2 | 92.21% | 37.44% | 17.30% | 8.08% | 2.52% | 1.58% | 0.45% |
| 3 | 5 | 83.02% | 34.69% | 16.05% | 7.50% | 2.36% | 1.47% | 0.42% |
| 3 | 10 | 81.93% | 34.36% | 15.90% | 7.43% | 2.34% | 1.45% | 0.41% |
| 3 | 20 | 77.13% | 32.85% | 15.21% | 7.12% | 2.24% | 1.39% | 0.40% |
| 4 | 1 | 100.00% | 39.92% | 18.41% | 8.59% | 2.67% | 1.68% | 0.48% |
| 4 | 2 | 97.74% | 39.02% | 18.01% | 8.40% | 2.62% | 1.64% | 0.47% |
| 4 | 5 | 87.50% | 36.05% | 16.67% | 7.79% | 2.44% | 1.52% | 0.43% |
| 4 | 10 | 85.28% | 35.39% | 16.36% | 7.65% | 2.40% | 1.49% | 0.43% |
| 4 | 20 | 80.12% | 33.80% | 15.64% | 7.32% | 2.30% | 1.43% | 0.41% |
| 6 | 1 | 100.00% | 43.19% | 19.89% | 9.26% | 2.86% | 1.81% | 0.51% |
| 6 | 2 | 100.00% | 41.78% | 19.25% | 8.97% | 2.78% | 1.75% | 0.50% |
| 6 | 5 | 94.93% | 38.22% | 17.65% | 8.24% | 2.57% | 1.61% | 0.46% |
| 6 | 10 | 91.86% | 37.34% | 17.25% | 8.05% | 2.52% | 1.57% | 0.45% |
| 6 | 20 | 85.79% | 35.54% | 16.43% | 7.68% | 2.41% | 1.50% | 0.43% |

**The rest is with 3 bots and the reference style.**

| Bet | Shots/sec | RTP per shot fired | Std. error | RTP per hit | Hit rate | Shots per capture | Paid out by the rolls |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 8 | 0.9522 | 0.0022 | 1.0168 | 93.6% | 8.8 | 0.943 ± 0.006 |
| 2 | 9 | 0.9509 | 0.0016 | 1.0230 | 92.9% | 9.0 | 0.958 ± 0.006 |
| 5 | 10 | 0.9493 | 0.0019 | 0.9797 | 96.9% | 9.1 | 0.954 ± 0.006 |
| 10 | 11 | 0.9522 | 0.0025 | 0.9858 | 96.6% | 9.3 | 0.949 ± 0.006 |
| 20 | 12 | 0.9510 | 0.0024 | 0.9630 | 98.8% | 9.5 | 0.946 ± 0.006 |

Hits to bring a fish to zero HP, measured on every fish that got there:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x75 | kraken x200 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| HP | 1 | 1 | 2 | 4 | 9 | 20 | 60 |
| 1 | 1.00 | 1.00 | 2.00 | 4.00 | 9.00 | 20.00 | 60.00 |
| 2 | 1.00 | 1.00 | 2.00 | 4.00 | 9.00 | 20.00 | 60.00 |
| 5 | 1.00 | 1.00 | 2.00 | 4.00 | 9.00 | 20.00 | 60.00 |
| 10 | 1.00 | 1.00 | 2.00 | 4.00 | 9.00 | 20.00 | 60.00 |
| 20 | 1.00 | 1.00 | 2.00 | 4.00 | 9.00 | 20.00 | 60.00 |

Average hits to capture a fish fought to the end (HP + 1 / chance):

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x75 | kraken x200 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 2.1 | 3.6 | 7.7 | 16.2 | 48.0 | 82.3 | 279.4 |
| 2 | 2.1 | 3.7 | 7.8 | 16.4 | 48.6 | 83.4 | 283.0 |
| 5 | 2.2 | 3.9 | 8.2 | 17.3 | 51.4 | 88.2 | 299.3 |
| 10 | 2.2 | 3.9 | 8.3 | 17.5 | 51.8 | 88.8 | 301.5 |
| 20 | 2.3 | 4.0 | 8.6 | 18.1 | 53.6 | 91.9 | 311.8 |

Shots spent per capture, counting misses and fish that got away:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x75 | kraken x200 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 2.3 | 4.1 | 9.0 | 20.1 | 75.8 | 134.1 | 379.0 |
| 2 | 2.4 | 4.1 | 9.1 | 19.9 | 68.9 | 127.5 | 344.9 |
| 5 | 2.4 | 4.2 | 9.1 | 20.1 | 68.0 | 121.5 | 278.9 |
| 10 | 2.4 | 4.2 | 9.1 | 20.3 | 67.8 | 112.9 | 415.0 |
| 20 | 2.5 | 4.3 | 9.2 | 19.8 | 67.2 | 116.2 | 431.6 |

Escape rate: of the fish that took at least one hit, how many left the screen uncaptured:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x75 | kraken x200 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 1.7% | 4.3% | 7.4% | 16.2% | 63.5% | 60.5% | 25.9% |
| 2 | 1.3% | 3.8% | 6.4% | 13.9% | 58.7% | 59.1% | 18.3% |
| 5 | 1.4% | 3.5% | 6.0% | 12.9% | 56.0% | 53.1% | 10.7% |
| 10 | 1.1% | 2.9% | 5.3% | 10.7% | 52.5% | 47.1% | 19.7% |
| 20 | 1.1% | 2.9% | 4.7% | 10.0% | 50.2% | 46.1% | 12.3% |

Taken by a bot: of the fish the player hit at least once, how many a bot caught:

| Bet | minnow x3 | clownfish x5 | puffer x10 | turtle x20 | shark x50 | dragon x75 | kraken x200 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 10.5% | 13.1% | 21.1% | 27.3% | 10.3% | 11.2% | 32.9% |
| 2 | 9.3% | 11.9% | 20.3% | 24.5% | 10.0% | 8.7% | 29.6% |
| 5 | 9.7% | 12.1% | 20.4% | 24.3% | 10.3% | 9.1% | 23.2% |
| 10 | 9.4% | 12.0% | 18.5% | 24.2% | 10.5% | 10.3% | 32.8% |
| 20 | 9.5% | 11.3% | 18.2% | 21.8% | 9.4% | 8.7% | 29.8% |
<!-- sim:end -->
