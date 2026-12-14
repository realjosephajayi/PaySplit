/**
 * Shared pieces for the money operations: typed errors the API maps to HTTP
 * statuses, the audit writer, the KYC gate and small helpers.
 */
import { eq } from "drizzle-orm";
import type { Db } from "../client";
import { auditEvents, profiles } from "../schema";

export type OpErrorCode =
  | "unauthenticated"
  | "forbidden"
  | "kyc_required"
  | "not_found"
  | "conflict"
  | "validation"
  | "insufficient_funds"
  | "plan_changed"
  | "provider_error";

/** An expected failure with a message that is safe to show the user. */
export class OpError extends Error {
  override name = "OpError";
  constructor(
    readonly code: OpErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export type AuditActor = { type: "user" | "admin"; id: string } | { type: "system" | "provider"; id?: null };

export async function audit(
  db: Db,
  actor: AuditActor,
  action: string,
  subject: { type: string; id?: string | null },
  details: Record<string, unknown> = {},
): Promise<void> {
  await db.insert(auditEvents).values({
    actorType: actor.type,
    actorId: actor.id ?? null,
    action,
    subjectType: subject.type,
    subjectId: subject.id ?? null,
    details,
  });
}

/**
 * The KYC gate (FR-06). Every money action calls this on the server, inside
 * its transaction, with the profile row locked, so a direct API call cannot
 * skip it and two requests cannot race past it.
 */
export async function lockProfileRequiringKyc(db: Db, userId: string) {
  const [profile] = await db.select().from(profiles).where(eq(profiles.id, userId)).for("update");
  if (!profile) throw new OpError("not_found", "Your profile was not found.");
  if (profile.kycStatus !== "approved") {
    throw new OpError("kyc_required", "Verify your identity first. Money movement unlocks once your KYC is approved.", {
      kycStatus: profile.kycStatus,
    });
  }
  return profile;
}

/** Lagos is UTC+1 all year (no daylight saving), so the pay cycle is the Lagos calendar month. */
export function payCycleOf(date: Date): string {
  return new Date(date.getTime() + 60 * 60 * 1000).toISOString().slice(0, 7);
}

/** Paystack transfer references: lowercase letters, digits, - and _, 16 to 50 characters. */
export function newIdempotencyKey(): string {
  return `ps_tr_${crypto.randomUUID().replaceAll("-", "")}`;
}

/** Postgres unique-violation check through Drizzle's wrapped errors. */
export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  let current: unknown = error;
  while (current && typeof current === "object") {
    const code = (current as { code?: unknown }).code;
    if (code === "23505") {
      if (!constraint) return true;
      const text = `${(current as { constraint_name?: string; constraint?: string }).constraint_name ?? ""} ${(current as { constraint?: string }).constraint ?? ""} ${(current as Error).message ?? ""}`;
      return text.includes(constraint);
    }
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}
