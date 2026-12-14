import "server-only";
import { isAdmin, OpError, type OpErrorCode } from "@paysplit/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/lib/db";
import { MissingEnvError } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * Helpers for the /api/v1 route handlers: JSON with kobo as digit strings,
 * one error shape, the signed-in user from the Supabase session, and a
 * same-origin check on writes (cookie auth plus JSON-only bodies).
 */
const STATUS: Record<OpErrorCode, number> = {
  unauthenticated: 401,
  forbidden: 403,
  kyc_required: 403,
  not_found: 404,
  conflict: 409,
  validation: 422,
  insufficient_funds: 422,
  plan_changed: 409,
  provider_error: 502,
};

/** bigint → string, Date → ISO. Money stays exact in JSON. */
export function toJson(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value, (_key, v: unknown) => (typeof v === "bigint" ? v.toString() : v)));
}

export function ok(data: unknown, status = 200) {
  return NextResponse.json({ data: toJson(data) }, { status, headers: { "Cache-Control": "no-store" } });
}

export function fail(code: OpErrorCode | "bad_request" | "unavailable" | "internal", message: string, status: number, details?: unknown) {
  return NextResponse.json({ error: { code, message, ...(details ? { details: toJson(details) } : {}) } }, { status, headers: { "Cache-Control": "no-store" } });
}

/** Runs a handler and turns expected errors into the API's error shape. Logs no request data. */
export async function handle(route: string, fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof OpError) return fail(error.code, error.message, STATUS[error.code], error.details);
    if (error instanceof z.ZodError) {
      return fail("bad_request", error.issues[0]?.message ?? "The request is not valid.", 400, { issues: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    }
    if (error instanceof MissingEnvError) {
      console.error(`[api] ${route}: ${error.message}`);
      return fail("unavailable", "This feature is not configured yet.", 503);
    }
    console.error(`[api] ${route} failed`, error instanceof Error ? `${error.name}: ${error.message.slice(0, 200)}` : "unknown");
    return fail("internal", "Something went wrong on our side. Try again.", 500);
  }
}

export async function currentUser() {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) throw new OpError("unauthenticated", "Sign in to continue.");
  if (!data.user.email_confirmed_at) throw new OpError("forbidden", "Verify your email address first.");
  return data.user;
}

export async function currentAdmin() {
  const user = await currentUser();
  if (!(await isAdmin(getDb(), user.id))) throw new OpError("forbidden", "This account does not have admin access.");
  return user;
}

/**
 * Reads a JSON body for a write. Rejects other content types and other
 * origins, so a cross-site form post cannot ride on the session cookie.
 */
export async function readJson<T extends z.ZodType>(request: Request, schema: T): Promise<z.infer<T>> {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) throw new OpError("forbidden", "Cross-site request refused.");
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new OpError("validation", "Send the request body as application/json.");
  }
  const body: unknown = await request.json().catch(() => {
    throw new OpError("validation", "The request body is not valid JSON.");
  });
  return schema.parse(body);
}

export const uuidParam = z.uuid("Not a valid id.");
