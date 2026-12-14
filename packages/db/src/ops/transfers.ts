/**
 * Beneficiary transfers (FR-28): send, settle, fail, reverse, reconcile, retry.
 *
 * - Each attempt has its own idempotency key, sent as the provider reference.
 * - A request with an unknown outcome (timeout, 5xx) is marked `retrying` and
 *   is never re-sent blindly: `sendTransfer` first asks the provider for its
 *   record of that key, and only re-sends (with the SAME key) when the
 *   provider has none.
 * - A definite failure posts transfer_failed, so the money returns to the
 *   salary balance (no permanent wrong deduction). A retry after that is a new
 *   attempt with a new key, and only one live attempt per allocation is
 *   allowed by a partial unique index.
 * - Every status change is guarded by allowed transitions and a unique
 *   journal reference, so a webhook and an API answer arriving together, or a
 *   replayed webhook, cannot settle or refund twice.
 */
import {
  ledgerAccounts,
  transferFailedJournal,
  transferInitiatedJournal,
  transferReversedJournal,
  transferSettledJournal,
  type PaymentProvider,
  type ProviderTransferStatus,
} from "@paysplit/core";
import { and, eq, inArray, isNull, lt, max, or, sql } from "drizzle-orm";
import type { Db } from "../client";
import { getBalances, postJournal } from "../ledger-store";
import { beneficiaries, splitAllocations, transfers } from "../schema";
import { audit, lockProfileRequiringKyc, newIdempotencyKey, OpError, type AuditActor } from "./common";
import { refreshExecutionStatus } from "./split-run";

type TransferRow = typeof transfers.$inferSelect;
export type TransferOutcome =
  | { status: "success" | "failed" | "reversed"; transferCode?: string | null; reason?: string | null }
  | { status: "pending"; transferCode?: string | null; note?: string | null }
  | { status: "uncertain"; reason: string };

const ALLOWED: Record<string, readonly string[]> = {
  pending: ["success", "failed"],
  retrying: ["success", "failed"],
  success: ["reversed"],
  failed: [],
  reversed: [],
};

/**
 * Applies one provider answer to a transfer inside the caller's transaction.
 * Returns false when it changed nothing (a repeat or an out-of-order event).
 */
export async function applyTransferOutcomeInTx(tx: Db, transferId: string, outcome: TransferOutcome, actor: AuditActor): Promise<boolean> {
  const [row] = await tx.select().from(transfers).where(eq(transfers.id, transferId)).for("update");
  if (!row) return false;

  if (outcome.status === "pending" || outcome.status === "uncertain") {
    if (row.status !== "pending" && row.status !== "retrying") return false;
    await tx
      .update(transfers)
      .set({
        status: outcome.status === "uncertain" ? "retrying" : "pending",
        providerTransferCode: row.providerTransferCode ?? (outcome.status === "pending" ? (outcome.transferCode ?? null) : null),
        failureReason: outcome.status === "uncertain" ? `Outcome unknown, will reconcile: ${outcome.reason}` : (outcome.note ?? null),
      })
      .where(eq(transfers.id, row.id));
    return true;
  }

  if (!ALLOWED[row.status]?.includes(outcome.status)) return false;

  const base = { userId: row.userId, transferId: row.id, amountKobo: row.amountKobo, splitAllocationId: row.allocationId };
  if (outcome.status === "success") await postJournal(tx, transferSettledJournal({ ...base, provider: row.provider }));
  if (outcome.status === "failed") await postJournal(tx, transferFailedJournal(base));
  if (outcome.status === "reversed") await postJournal(tx, transferReversedJournal({ ...base, provider: row.provider }));

  await tx
    .update(transfers)
    .set({
      status: outcome.status,
      providerTransferCode: row.providerTransferCode ?? outcome.transferCode ?? null,
      failureReason: outcome.status === "success" ? null : (outcome.reason ?? `Transfer ${outcome.status}.`),
      settledAt: new Date(),
    })
    .where(eq(transfers.id, row.id));
  const [allocation] = await tx
    .update(splitAllocations)
    .set({ status: outcome.status === "success" ? "successful" : "failed" })
    .where(eq(splitAllocations.id, row.allocationId))
    .returning({ executionId: splitAllocations.executionId });
  if (allocation) await refreshExecutionStatus(tx, allocation.executionId);
  await audit(tx, actor, `transfer.${outcome.status}`, { type: "transfer", id: row.id }, {
    attempt: row.attempt,
    amountKobo: row.amountKobo.toString(),
    ...(outcome.status === "success" ? {} : { reason: outcome.reason ?? null }),
  });
  return true;
}

export function applyTransferOutcome(db: Db, transferId: string, outcome: TransferOutcome, actor: AuditActor) {
  return db.transaction((tx) => applyTransferOutcomeInTx(tx, transferId, outcome, actor));
}

function fromLookup(status: ProviderTransferStatus, transferCode: string | null, reason: string | null): TransferOutcome {
  if (status === "pending") return { status: "pending", transferCode };
  return { status, transferCode, reason };
}

/**
 * Claims a transfer for sending: counts the request before it goes out, so a
 * crash mid-request leaves a record that the outcome is unknown. A short
 * lease stops two workers sending the same attempt at the same moment.
 */
async function claim(db: Db, transferId: string, leaseSeconds: number): Promise<{ row: TransferRow; previousRequests: number } | null> {
  const [row] = await db
    .update(transfers)
    .set({ requestCount: sql`${transfers.requestCount} + 1`, lastRequestedAt: new Date() })
    .where(
      and(
        eq(transfers.id, transferId),
        inArray(transfers.status, ["pending", "retrying"]),
        or(isNull(transfers.lastRequestedAt), lt(transfers.lastRequestedAt, sql`now() - make_interval(secs => ${leaseSeconds})`)),
      ),
    )
    .returning();
  return row ? { row, previousRequests: row.requestCount - 1 } : null;
}

export type SendResult = "sent" | "reconciled" | "skipped";

/** Sends one transfer, reconciling first if it was ever requested before. Never throws for provider trouble. */
export async function sendTransfer(db: Db, payments: PaymentProvider, transferId: string, opts: { leaseSeconds?: number } = {}): Promise<SendResult> {
  const claimed = await claim(db, transferId, opts.leaseSeconds ?? 60);
  if (!claimed) return "skipped";
  const { row, previousRequests } = claimed;
  const actor: AuditActor = { type: "system" };

  if (previousRequests > 0) {
    // Reconcile before any resend (FR-28): the first request may have gone through.
    const lookup = await payments.getTransfer(row.idempotencyKey);
    if (lookup.found === true) {
      await applyTransferOutcome(db, row.id, fromLookup(lookup.status, lookup.transferCode, lookup.reason), actor);
      return "reconciled";
    }
    if (lookup.found === "unknown") {
      await applyTransferOutcome(db, row.id, { status: "uncertain", reason: lookup.reason }, actor);
      return "skipped";
    }
    // The provider has no record: re-sending with the same key is safe.
  }

  if (!row.recipientCode) {
    await applyTransferOutcome(db, row.id, { status: "failed", reason: "This beneficiary has no Paystack recipient." }, actor);
    return "sent";
  }
  const result = await payments.transfer({
    idempotencyKey: row.idempotencyKey,
    amountKobo: row.amountKobo,
    recipientCode: row.recipientCode,
    reason: "PaySplit salary split",
  });
  const outcome: TransferOutcome =
    result.outcome === "success"
      ? { status: "success", transferCode: result.transferCode }
      : result.outcome === "failed"
        ? { status: "failed", transferCode: result.transferCode, reason: result.reason }
        : result.outcome === "pending"
          ? { status: "pending", transferCode: result.transferCode, note: result.note }
          : { status: "uncertain", reason: result.reason };
  await applyTransferOutcome(db, row.id, outcome, actor);
  return "sent";
}

/** Sends a batch after a run commits. Errors are logged by the caller's sweep, never surfaced as payment failures. */
export async function dispatchTransfers(db: Db, payments: PaymentProvider, transferIds: readonly string[]) {
  const results: Record<string, SendResult | "error"> = {};
  for (const id of transferIds) {
    try {
      results[id] = await sendTransfer(db, payments, id);
    } catch (error) {
      if (process.env.PAYSPLIT_DEBUG) console.error(error);
      results[id] = "error";
    }
  }
  return results;
}

/**
 * The sweep (FR-28): every pending or uncertain transfer that has been quiet
 * for a while is reconciled with the provider, and re-sent with its own key
 * only if the provider never received it.
 */
export async function reconcileTransfers(db: Db, payments: PaymentProvider, opts: { quietSeconds?: number; limit?: number } = {}) {
  const quiet = opts.quietSeconds ?? 120;
  const due = await db
    .select({ id: transfers.id })
    .from(transfers)
    .where(
      and(
        inArray(transfers.status, ["pending", "retrying"]),
        or(isNull(transfers.lastRequestedAt), lt(transfers.lastRequestedAt, sql`now() - make_interval(secs => ${quiet})`)),
      ),
    )
    .orderBy(transfers.createdAt)
    .limit(opts.limit ?? 25);
  const results: Record<string, SendResult | "error"> = {};
  for (const { id } of due) {
    try {
      results[id] = await sendTransfer(db, payments, id, { leaseSeconds: quiet });
    } catch {
      results[id] = "error";
    }
  }
  return results;
}

/**
 * Retries a transfer whose last attempt definitely failed (or was reversed):
 * a new attempt with a new idempotency key, funded again from free salary
 * funds. Needs KYC, like any money movement.
 */
export async function retryTransfer(db: Db, userId: string, transferId: string): Promise<{ transferId: string }> {
  return db.transaction(async (tx) => {
    await lockProfileRequiringKyc(tx, userId);
    const [last] = await tx
      .select()
      .from(transfers)
      .where(and(eq(transfers.id, transferId), eq(transfers.userId, userId)))
      .for("update");
    if (!last) throw new OpError("not_found", "Transfer not found.");
    if (last.status !== "failed" && last.status !== "reversed") {
      throw new OpError("conflict", "Only a failed or reversed transfer can be retried. A pending one is still being confirmed.");
    }
    const [latest] = await tx.select({ attempt: max(transfers.attempt) }).from(transfers).where(eq(transfers.allocationId, last.allocationId));
    if ((latest?.attempt ?? 0) !== last.attempt) throw new OpError("conflict", "A newer attempt exists for this transfer.");

    const salary = ledgerAccounts.salary(userId);
    const free = (await getBalances(tx, [salary])).get(salary.code) ?? 0n;
    if (free < last.amountKobo) throw new OpError("insufficient_funds", "Your salary account does not have enough free funds to retry this transfer.");

    const [beneficiary] = await tx.select().from(beneficiaries).where(eq(beneficiaries.id, last.beneficiaryId));
    const [next] = await tx
      .insert(transfers)
      .values({
        userId,
        allocationId: last.allocationId,
        beneficiaryId: last.beneficiaryId,
        provider: last.provider,
        attempt: last.attempt + 1,
        idempotencyKey: newIdempotencyKey(),
        amountKobo: last.amountKobo,
        recipientCode: beneficiary?.providerRecipientCode ?? last.recipientCode,
        status: "pending",
      })
      .returning({ id: transfers.id });
    if (!next) throw new Error("Retry was not created.");
    await postJournal(tx, transferInitiatedJournal({ userId, transferId: next.id, amountKobo: last.amountKobo, splitAllocationId: last.allocationId }));
    const [allocation] = await tx
      .update(splitAllocations)
      .set({ status: "pending" })
      .where(eq(splitAllocations.id, last.allocationId))
      .returning({ executionId: splitAllocations.executionId });
    if (allocation) await refreshExecutionStatus(tx, allocation.executionId);
    await audit(tx, { type: "user", id: userId }, "transfer.retry_requested", { type: "transfer", id: next.id }, {
      previousTransferId: last.id,
      attempt: last.attempt + 1,
    });
    return { transferId: next.id };
  });
}

export async function findTransferByKey(db: Db, idempotencyKey: string) {
  const [row] = await db.select().from(transfers).where(eq(transfers.idempotencyKey, idempotencyKey));
  return row ?? null;
}
