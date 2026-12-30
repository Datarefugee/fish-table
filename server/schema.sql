-- All money is integer cents. Safe to run repeatedly. Needs Postgres 14+.

CREATE TABLE IF NOT EXISTS players (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  username   text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  rail       text,
  handle     text
);
CREATE UNIQUE INDEX IF NOT EXISTS players_username_key ON players (lower(username));

CREATE TABLE IF NOT EXISTS sessions (
  token      text PRIMARY KEY, -- SHA-256 of the token; the raw value is never stored
  player_id  bigint NOT NULL REFERENCES players (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen  timestamptz NOT NULL DEFAULT now()
);

-- A player's balance is balance_after_cents on their newest ledger row (0 if none).
CREATE SEQUENCE IF NOT EXISTS ledger_id_seq;
CREATE TABLE IF NOT EXISTS ledger (
  id                  bigint PRIMARY KEY, -- assigned by ledger_before_insert
  player_id           bigint NOT NULL REFERENCES players (id),
  delta_cents         bigint NOT NULL CHECK (delta_cents <> 0),
  balance_after_cents bigint NOT NULL CONSTRAINT ledger_balance_not_negative CHECK (balance_after_cents >= 0),
  kind                text NOT NULL,
  note                text,
  admin_id            bigint,
  created_at          timestamptz NOT NULL DEFAULT now()
);
-- Added separately so databases created before this rule get it too. Ledger rows
-- can't be edited, so any older row with another kind is left alone (NOT VALID).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ledger_kind_check' AND conrelid = 'ledger'::regclass) THEN
    ALTER TABLE ledger ADD CONSTRAINT ledger_kind_check
      CHECK (kind IN ('shot', 'win', 'deposit', 'payout', 'adjust', 'reserve', 'release')) NOT VALID;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS ledger_player_newest ON ledger (player_id, id DESC);

-- The database computes balance_after_cents itself, so the CHECK above holds
-- for every writer, whatever value they supply.
CREATE OR REPLACE FUNCTION ledger_before_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  -- Higher levels could read a stale balance after waiting for the lock.
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'ledger inserts require READ COMMITTED isolation';
  END IF;
  PERFORM 1 FROM players WHERE id = NEW.player_id FOR UPDATE;
  -- Taken after the lock, so id order always matches balance order per player.
  NEW.id := nextval('ledger_id_seq');
  NEW.balance_after_cents := NEW.delta_cents + coalesce(
    (SELECT balance_after_cents FROM ledger WHERE player_id = NEW.player_id ORDER BY id DESC LIMIT 1), 0);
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

CREATE TABLE IF NOT EXISTS shots (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  player_id  bigint NOT NULL REFERENCES players (id),
  bet_cents  bigint NOT NULL CHECK (bet_cents > 0),
  -- Outcome. Unknown when the shot is paid for; NULL while capture is client-side.
  species    text,
  hit        boolean,
  captured   boolean,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS shots_player ON shots (player_id, id DESC);

-- The answer given to each Idempotency-Key, replayed for duplicates.
CREATE TABLE IF NOT EXISTS shot_requests (
  player_id  bigint NOT NULL REFERENCES players (id),
  key        text NOT NULL,
  bet_cents  bigint NOT NULL,
  status     integer NOT NULL,
  response   json NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (player_id, key)
);
CREATE INDEX IF NOT EXISTS shot_requests_created ON shot_requests (created_at);
