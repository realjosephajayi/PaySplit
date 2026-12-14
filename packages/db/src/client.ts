import { drizzle } from "drizzle-orm/postgres-js";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import postgres from "postgres";
import * as schema from "./schema";

/** Any Drizzle Postgres database or transaction using this schema (postgres.js in the app, PGlite in tests). */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

/**
 * Connects to Supabase Postgres through Supavisor in session mode (port 5432).
 *
 * Transaction mode (port 6543) is not used: with postgres.js it intermittently
 * stalls a query mid-protocol (pg_stat_activity shows it `active`, waiting on
 * `ClientRead`), and every later query queues behind it until the serverless
 * function times out. Session mode gives each client connection its own
 * backend, so it cannot stall that way. Connections are closed after 20 idle
 * seconds so serverless instances do not hold session slots.
 *
 * `prepare: false` stays, so a transaction-mode URL still works if one is set.
 * Server-only: the connection string is a secret and bypasses row-level security.
 */
export function createDb(connectionString: string, options: { max?: number } = {}) {
  if (!connectionString) throw new Error("DATABASE_URL is not set.");
  const client = postgres(connectionString, {
    prepare: false,
    max: options.max ?? 5,
    idle_timeout: 20,
    connect_timeout: 10,
    max_lifetime: 60 * 5,
  });
  return drizzle({ client, schema });
}

export { schema };
