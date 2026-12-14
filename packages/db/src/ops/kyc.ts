/**
 * Identity verification (FR-04, FR-05, FR-06), Nigeria path: BVN or NIN,
 * then liveness with a selfie. KYC is Approved only after both pass (§9.5).
 * Provider errors never change a status and never count as a pass.
 */
import type { KycIdType, SecretBox, VerificationProvider } from "@paysplit/core";
import { eq } from "drizzle-orm";
import type { Db } from "../client";
import { kycVerifications, profiles } from "../schema";
import { audit, OpError } from "./common";

/** After this many failed selfie checks the case goes to manual review. */
export const MAX_LIVENESS_ATTEMPTS = 5;

export async function getKycState(db: Db, userId: string) {
  const [profile] = await db.select({ kycStatus: profiles.kycStatus, country: profiles.country }).from(profiles).where(eq(profiles.id, userId));
  const [record] = await db.select().from(kycVerifications).where(eq(kycVerifications.userId, userId));
  return {
    status: profile?.kycStatus ?? "not_started",
    country: profile?.country ?? null,
    idType: record?.idType ?? null,
    /** Masked, for display only (FR-05). */
    idMasked: record ? `•••••••${record.idLast4}` : null,
    identityStatus: record?.identityStatus ?? "not_started",
    livenessStatus: record?.livenessStatus ?? "not_started",
    livenessAttemptsLeft: Math.max(0, MAX_LIVENESS_ATTEMPTS - (record?.livenessAttempts ?? 0)),
    message: record?.lastMessage ?? null,
  };
}

/** Step 1: checks the BVN or NIN with the provider and stores it sealed. */
export async function submitIdentity(
  db: Db,
  verifier: VerificationProvider,
  box: SecretBox,
  input: { userId: string; idType: KycIdType; idNumber: string },
) {
  const [profile] = await db.select().from(profiles).where(eq(profiles.id, input.userId));
  if (!profile) throw new OpError("not_found", "Your profile was not found.");
  if (!profile.profileCompletedAt) throw new OpError("validation", "Add your country and phone number first.");
  if (profile.country !== "NG") throw new OpError("validation", "Identity verification is available for Nigeria only in this version.");
  if (profile.kycStatus === "approved") throw new OpError("conflict", "Your identity is already verified.");
  if (profile.kycStatus === "pending_review") throw new OpError("conflict", "Your verification is with our team for review.");

  const result = await verifier.startKyc({ idType: input.idType, idNumber: input.idNumber });
  if (result.outcome === "error") {
    await audit(db, { type: "user", id: input.userId }, "kyc.identity_error", { type: "profile", id: input.userId }, { idType: input.idType });
    throw new OpError("provider_error", result.message);
  }
  const passed = result.outcome === "found";
  const message = passed ? null : result.message;
  const values = {
    provider: verifier.name,
    idType: input.idType,
    idLast4: input.idNumber.slice(-4),
    idSealed: box.seal(input.idNumber),
    identityStatus: passed ? ("passed" as const) : ("failed" as const),
    identityReference: passed ? result.providerReference : null,
    identityCheckedAt: new Date(),
    // A new identifier starts liveness again.
    livenessStatus: "not_started" as const,
    livenessAttempts: 0,
    matchConfidenceBps: null,
    livenessCheckedAt: null,
    lastMessage: message,
    approvedAt: null,
  };
  await db.transaction(async (tx) => {
    await tx
      .insert(kycVerifications)
      .values({ userId: input.userId, ...values })
      .onConflictDoUpdate({ target: kycVerifications.userId, set: values });
    await tx
      .update(profiles)
      .set({ kycStatus: passed ? "in_progress" : "action_required" })
      .where(eq(profiles.id, input.userId));
    await audit(tx, { type: "user", id: input.userId }, passed ? "kyc.identity_passed" : "kyc.identity_failed", { type: "profile", id: input.userId }, {
      idType: input.idType,
      idLast4: values.idLast4,
    });
  });
  return getKycState(db, input.userId);
}

/** Step 2: liveness and face match against the stored identifier. Approves KYC when both pass. */
export async function submitLiveness(
  db: Db,
  verifier: VerificationProvider,
  box: SecretBox,
  input: { userId: string; selfieBase64: string },
) {
  const [profile] = await db.select().from(profiles).where(eq(profiles.id, input.userId));
  const [record] = await db.select().from(kycVerifications).where(eq(kycVerifications.userId, input.userId));
  if (!profile || !record || record.identityStatus !== "passed") {
    throw new OpError("validation", "Verify your BVN or NIN first.");
  }
  if (profile.kycStatus === "approved") throw new OpError("conflict", "Your identity is already verified.");
  if (record.livenessAttempts >= MAX_LIVENESS_ATTEMPTS || profile.kycStatus === "pending_review") {
    throw new OpError("conflict", "Too many attempts. Your verification is with our team for review.");
  }

  const result = await verifier.submitLiveness({ idType: record.idType, idNumber: box.open(record.idSealed), selfieBase64: input.selfieBase64 });
  if (result.outcome === "error") {
    await audit(db, { type: "user", id: input.userId }, "kyc.liveness_error", { type: "profile", id: input.userId });
    throw new OpError("provider_error", result.message);
  }
  const passed = result.outcome === "passed";
  const attempts = record.livenessAttempts + 1;
  const status = passed ? "approved" : attempts >= MAX_LIVENESS_ATTEMPTS ? "pending_review" : "action_required";
  await db.transaction(async (tx) => {
    await tx
      .update(kycVerifications)
      .set({
        livenessStatus: passed ? "passed" : "failed",
        livenessAttempts: attempts,
        matchConfidenceBps: result.matchConfidenceBps,
        livenessCheckedAt: new Date(),
        lastMessage: result.message,
        approvedAt: passed ? new Date() : null,
      })
      .where(eq(kycVerifications.id, record.id));
    await tx.update(profiles).set({ kycStatus: status }).where(eq(profiles.id, input.userId));
    await audit(tx, { type: "user", id: input.userId }, `kyc.${status}`, { type: "profile", id: input.userId }, {
      livenessPassed: result.livenessPassed,
      faceMatched: result.faceMatched,
      attempt: attempts,
    });
  });
  return getKycState(db, input.userId);
}
