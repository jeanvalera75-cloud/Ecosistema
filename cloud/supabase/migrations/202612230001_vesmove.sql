-- Ejecutar como propietario de las tablas desde el SQL Editor de Supabase.
-- La API usa el mismo propietario. El cliente web y Android solo acceden a FastAPI.
BEGIN;
CREATE SCHEMA IF NOT EXISTS vesmove;
REVOKE ALL ON SCHEMA vesmove FROM PUBLIC;
CREATE TABLE IF NOT EXISTS vesmove.accounts (
  id text PRIMARY KEY, email text NOT NULL UNIQUE, password_hash text NOT NULL
);
CREATE TABLE IF NOT EXISTS vesmove.sessions (
  digest text PRIMARY KEY, user_id text NOT NULL REFERENCES vesmove.accounts(id) ON DELETE CASCADE,
  expires bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS session_expiry ON vesmove.sessions(expires);
CREATE INDEX IF NOT EXISTS session_owner ON vesmove.sessions(user_id);
CREATE TABLE IF NOT EXISTS vesmove.auth_attempts (address text NOT NULL, ts bigint NOT NULL);
CREATE INDEX IF NOT EXISTS recent_auth ON vesmove.auth_attempts(ts);
CREATE TABLE IF NOT EXISTS vesmove.schedules (
  user_id text PRIMARY KEY REFERENCES vesmove.accounts(id) ON DELETE CASCADE,
  activo integer NOT NULL CHECK (activo IN (0,1)),
  dia text NOT NULL CHECK (dia IN ('laboral','sabado','domingo')),
  hora integer NOT NULL CHECK (hora BETWEEN 0 AND 23)
);
CREATE TABLE IF NOT EXISTS vesmove.trips (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id text NOT NULL REFERENCES vesmove.accounts(id) ON DELETE CASCADE,
  client_id text NOT NULL, kind text NOT NULL CHECK (kind IN ('real','simulated')),
  created bigint NOT NULL, payload text NOT NULL, UNIQUE(user_id,client_id)
);
CREATE INDEX IF NOT EXISTS trip_panel ON vesmove.trips(user_id,kind,id DESC);
ALTER TABLE vesmove.accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE vesmove.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE vesmove.auth_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE vesmove.schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE vesmove.trips ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ALL TABLES IN SCHEMA vesmove FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA vesmove FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
  FOR r IN SELECT rolname FROM pg_roles WHERE rolname IN ('anon','authenticated') LOOP
    EXECUTE format('REVOKE ALL ON SCHEMA vesmove FROM %I', r);
    EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA vesmove FROM %I', r);
    EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA vesmove FROM %I', r);
  END LOOP;
END $$;
COMMIT;
