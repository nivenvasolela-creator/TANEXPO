import type { DbQueryable } from './db.js';

/**
 * Tables behind real-time sync and safe retries (see server/realtime.ts). Kept apart from
 * realtime.ts so db.ts can create them at start-up without an import cycle. Every change to the
 * watched tables is noted in change_log by a trigger, whoever made it (app, WhatsApp bot,
 * scheduler, payment callback, another server instance).
 */
export const WATCHED_TABLES = ['leads', 'bookings', 'transactions', 'listings', 'providers', 'reviews', 'saved_providers'];

export async function installRealtimeSchema(database: DbQueryable): Promise<void> {
  await database.exec(`
    CREATE TABLE IF NOT EXISTS change_log (
      id BIGSERIAL PRIMARY KEY,
      kind TEXT NOT NULL,
      provider_id INTEGER,
      user_id TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS idx_change_log_created ON change_log (created_at);

    -- Short-lived pass for the live connection (EventSource cannot send an Authorization header).
    -- Tied to the sign-in session: signing out or deleting the account ends it.
    CREATE TABLE IF NOT EXISTS event_tickets (
      ticket_hash TEXT PRIMARY KEY,
      session_hash TEXT NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL
    );

    -- First answer to each write that carried an Idempotency-Key, per user.
    CREATE TABLE IF NOT EXISTS idempotency_keys (
      user_id TEXT NOT NULL,
      key TEXT NOT NULL,
      method TEXT NOT NULL,
      path TEXT NOT NULL,
      status_code INTEGER,
      body JSONB,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, key)
    );

    CREATE OR REPLACE FUNCTION note_change() RETURNS trigger
    LANGUAGE plpgsql SET search_path FROM CURRENT AS $fn$
    DECLARE
      j jsonb;
      pid integer;
      uid text;
    BEGIN
      IF TG_OP = 'DELETE' THEN j := to_jsonb(OLD); ELSE j := to_jsonb(NEW); END IF;
      IF TG_TABLE_NAME = 'providers' THEN
        pid := (j->>'id')::integer;
      ELSIF TG_TABLE_NAME = 'saved_providers' THEN
        uid := j->>'user_id';
      ELSE
        pid := (j->>'provider_id')::integer;
        uid := j->>'tourist_user_id';
      END IF;
      IF TG_TABLE_NAME = 'transactions' THEN
        SELECT tourist_user_id INTO uid FROM bookings WHERE id = (j->>'booking_id')::integer;
      END IF;
      INSERT INTO change_log (kind, provider_id, user_id) VALUES (TG_TABLE_NAME, pid, uid);
      RETURN NULL;
    END
    $fn$;
  `);
  for (const table of WATCHED_TABLES) {
    // Created once (CREATE OR REPLACE TRIGGER needs Postgres 14+).
    await database.exec(`DO $do$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
          WHERE t.tgname = '${table}_note_change' AND c.relname = '${table}'
            AND c.relnamespace = to_regnamespace(current_schema())
        ) THEN
          CREATE TRIGGER ${table}_note_change AFTER INSERT OR UPDATE OR DELETE ON ${table}
          FOR EACH ROW EXECUTE FUNCTION note_change();
        END IF;
      END $do$;`);
  }
}

