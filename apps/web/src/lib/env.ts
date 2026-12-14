/**
 * Environment access. Public values (NEXT_PUBLIC_*) are inlined into the
 * browser bundle at build time, so they must be read with literal
 * `process.env.NEXT_PUBLIC_…` expressions. Secrets are read in server-only
 * modules (see lib/db.ts) and never prefixed NEXT_PUBLIC_.
 */
export class MissingEnvError extends Error {
  override name = "MissingEnvError";
  constructor(name: string) {
    super(`${name} is not set. Add it to apps/web/.env.local, or to Vercel → Settings → Environment Variables.`);
  }
}

function required(name: string, value: string | undefined): string {
  if (!value) throw new MissingEnvError(name);
  return value;
}

export function supabasePublicEnv() {
  return {
    url: required("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL),
    publishableKey: required("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY),
  };
}

/** The app's public origin, used in email links. Falls back to the request origin in local dev. */
export function appUrl(requestOrigin?: string): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL;
  if (configured) return configured.replace(/\/+$/, "");
  if (requestOrigin) return requestOrigin;
  throw new MissingEnvError("NEXT_PUBLIC_APP_URL");
}
