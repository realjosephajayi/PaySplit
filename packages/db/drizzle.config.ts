import { defineConfig } from "drizzle-kit";

// `pnpm db:migrate` reads DATABASE_URL_DIRECT from the environment, or from
// apps/web/.env.local when run locally. Use Supabase's session pooler
// (port 5432): it works over IPv4, which GitHub Actions needs.
try {
  process.loadEnvFile("../../apps/web/.env.local");
} catch {
  // No local env file (CI or a fresh clone): rely on the real environment.
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema.ts",
  out: "./migrations",
  // Supabase owns the auth schema; we only reference auth.users.
  schemaFilter: ["public"],
  dbCredentials: { url: process.env.DATABASE_URL_DIRECT ?? "" },
  strict: true,
  verbose: true,
});
