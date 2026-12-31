-- A coins-only game: coins are free, whole numbers, and have no cash value.
-- Safe to run repeatedly. Needs Postgres 14+.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = current_schema() AND table_name = 'ledger' AND column_name = 'delta_cents') THEN
    RAISE EXCEPTION 'This database uses the old schema. Create a new, empty database for this version.';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS players (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username      text NOT NULL,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE players ADD COLUMN IF NOT EXISTS is_admin boolean NOT NULL DEFAULT false;
-- Made by the "Play demo" button. Nobody knows the password, so it lasts as long as its session.
ALTER TABLE players ADD COLUMN IF NOT EXISTS is_demo boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS players_username_key ON players (lower(username));

CREATE TABLE IF NOT EXISTS sessions (
  id         bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  token      text PRIMARY KEY, -- SHA-256 of the token, keyed with SESSION_SECRET if set; the raw value is never stored
  player_id  bigint NOT NULL REFERENCES players (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen  timestamptz NOT NULL DEFAULT now()
);

-- A player's balance is balance_after on their newest ledger row (0 if none).
CREATE SEQUENCE IF NOT EXISTS ledger_id_seq;
CREATE TABLE IF NOT EXISTS ledger (
  id            bigint PRIMARY KEY, -- assigned by ledger_before_insert
  player_id     bigint NOT NULL REFERENCES players (id),
  delta         bigint NOT NULL CHECK (delta <> 0),
  balance_after bigint NOT NULL CONSTRAINT ledger_balance_not_negative CHECK (balance_after >= 0),
  kind          text NOT NULL CONSTRAINT ledger_kind_check CHECK (kind IN ('shot', 'win', 'adjust', 'daily', 'cosmetic')),
  note          text,
  admin_id      bigint,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ledger_player_newest ON ledger (player_id, id DESC);
-- Older databases have a shorter list of kinds. Replaced once, not on every boot.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'ledger'::regclass AND conname = 'ledger_kind_check'
                 AND pg_get_constraintdef(oid) LIKE '%''cosmetic''%') THEN
    ALTER TABLE ledger DROP CONSTRAINT IF EXISTS ledger_kind_check;
    ALTER TABLE ledger ADD CONSTRAINT ledger_kind_check CHECK (kind IN ('shot', 'win', 'adjust', 'daily', 'cosmetic'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS ledger_daily ON ledger (player_id, id DESC) WHERE kind = 'daily';

-- The database computes balance_after itself, so the CHECK above holds for
-- every writer, whatever value they supply.
CREATE OR REPLACE FUNCTION ledger_before_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Higher levels could read a stale balance after waiting for the lock.
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'ledger inserts require READ COMMITTED isolation';
  END IF;
  PERFORM 1 FROM players WHERE id = NEW.player_id FOR UPDATE;
  -- Taken after the lock, so id order always matches balance order per player.
  NEW.id := nextval('ledger_id_seq');
  NEW.balance_after := NEW.delta + coalesce(
    (SELECT balance_after FROM ledger WHERE player_id = NEW.player_id ORDER BY id DESC LIMIT 1), 0);
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER ledger_before_insert BEFORE INSERT ON ledger
  FOR EACH ROW EXECUTE FUNCTION ledger_before_insert();

CREATE OR REPLACE FUNCTION ledger_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ledger is append-only (% refused)', TG_OP;
END $$;
CREATE OR REPLACE TRIGGER ledger_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON ledger
  FOR EACH STATEMENT EXECUTE FUNCTION ledger_append_only();

-- Looks a player has bought. Prices and names are in src/cosmetics.json.
CREATE TABLE IF NOT EXISTS cosmetics (
  player_id  bigint NOT NULL REFERENCES players (id),
  item       text NOT NULL,
  ledger_id  bigint NOT NULL UNIQUE, -- the ledger row that paid for it
  worn       boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (player_id, item)
);

CREATE TABLE IF NOT EXISTS shots (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  player_id  bigint NOT NULL REFERENCES players (id),
  session_id bigint NOT NULL, -- sessions.id; not a foreign key, as sessions are deleted when they expire
  bet        bigint NOT NULL CHECK (bet > 0),
  -- Outcome, as reported by the game. species is NULL for a miss.
  species    text,
  hit        boolean NOT NULL,
  captured   boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shots_outcome_check CHECK (
    (NOT hit AND species IS NULL AND NOT captured) OR (hit AND species IS NOT NULL))
);
-- Coins won, worked out by the server when the shot was stored.
ALTER TABLE shots ADD COLUMN IF NOT EXISTS win bigint NOT NULL DEFAULT 0 CHECK (win >= 0);
-- Which fish was hit, as the player's page calls it. Adds up what the player spent on it.
ALTER TABLE shots ADD COLUMN IF NOT EXISTS fish text;
CREATE INDEX IF NOT EXISTS shots_fish ON shots (player_id, fish) WHERE fish IS NOT NULL;
CREATE INDEX IF NOT EXISTS shots_player ON shots (player_id, id DESC);
CREATE INDEX IF NOT EXISTS shots_session ON shots (session_id);
CREATE INDEX IF NOT EXISTS shots_created ON shots (created_at);

-- The answer given to each Idempotency-Key, replayed for duplicates.
CREATE TABLE IF NOT EXISTS shot_requests (
  player_id  bigint NOT NULL REFERENCES players (id),
  key        text NOT NULL,
  bet        bigint NOT NULL,
  status     integer NOT NULL,
  response   json NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (player_id, key)
);
-- What was asked, so a key cannot be reused for a different shot.
ALTER TABLE shot_requests ADD COLUMN IF NOT EXISTS outcome text NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS shot_requests_created ON shot_requests (created_at);
