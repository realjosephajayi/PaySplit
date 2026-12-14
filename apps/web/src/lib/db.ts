import "server-only";
import { createDb } from "@paysplit/db";
import { MissingEnvError } from "@/lib/env";

let db: ReturnType<typeof createDb> | undefined;

/**
 * Server-only Drizzle client on the Supabase session pooler. It connects
 * as the database owner and bypasses row-level security, so every query must
 * be scoped to the signed-in user by the caller.
 */
export function getDb() {
  if (!db) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new MissingEnvError("DATABASE_URL");
    db = createDb(url, { max: 3 });
  }
  return db;
}
