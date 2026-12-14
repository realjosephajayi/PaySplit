/**
 * Split execution (FR-18 to FR-20, FR-28).
 *
 * A run takes ONE confirmed salary payment, plans it with the pure split
 * engine and records the result, all in one database transaction with the
 * user's profile row locked:
 *   - wallet allocations post salary → wallet at once (internal move);
 *   - beneficiary allocations create a pending transfer with its own
 *     idempotency key and post salary → transfer_clearing, so the money is
 *     committed and cannot be planned again;
 *   - skipped rules are stored with their requested and available amounts.
 * The transfers are sent to the provider only after the commit
 * (`dispatchTransfers`), so a crash can never leave money sent but unrecorded.
 *
 * Guards against running twice:
 *   - split_executions.salary_payment_id is unique: one run per payment,
 *     automatic or manual;
 *   - one automatic run per (user, pay cycle), so a second salary in the same
 *     month waits for Run Now;
 *   - Run Now confirms against a hash of the plan the user reviewed, and
 *     refuses if anything changed in between.
 */
import {
  executionStatus,
  ledgerAccounts,
  planSplit,
  transferInitiatedJournal,
  walletAllocationJournal,
  type AllocationStatus,
  type Kobo,
  type SplitPlan,
} from "@paysplit/core";
import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Db } from "../client";
import { getBalances, postJournal } from "../ledger-store";
import {
  beneficiaries,
  profiles,
  salaryAccounts,
  salaryPayments,
  splitAllocations,
  splitExecutions,
  splitRules,
  transfers,
  wallets,
} from "../schema";
import { payinRouteFor } from "./admin";
import { audit, newIdempotencyKey, OpError, type AuditActor } from "./common";
import { toEngineRule } from "./rules";

export type RunBlockedReason =
  | "kyc_not_approved"
  | "salary_account_inactive"
  | "payment_not_found"
  | "already_split"
  | "cycle_already_split"
  | "no_active_rules";

export const RUN_BLOCKED_MESSAGE: Record<RunBlockedReason, string> = {
  kyc_not_approved: "Your identity verification is not approved, so no split can run yet.",
  salary_account_inactive: "Your salary account is not active.",
  payment_not_found: "That salary payment was not found.",
  already_split: "This salary payment has already been split.",
  cycle_already_split: "This month's automatic split has already run. Use Run Now to split this payment.",
  no_active_rules: "You have no active split rules, so the salary stays in your salary account.",
};

export type RunResult =
  | { ran: true; executionId: string; transferIds: string[]; plan: SplitPlan }
  | { ran: false; reason: RunBlockedReason; executionId?: string };

/** A stable fingerprint of what the user reviewed: the payment, the funds and every rule's outcome. */
export function planHash(salaryPaymentId: string, plan: SplitPlan): string {
  const canonical = [
    salaryPaymentId,
    plan.baseKobo.toString(),
    plan.availableKobo.toString(),
    ...plan.allocations.map((a) => `${a.ruleId}:${a.priority}:${a.requestedKobo}:${a.outcome}`),
  ].join("|");
  return createHash("sha256").update(canonical).digest("hex");
}

interface Inputs {
  plan: SplitPlan;
  names: Map<string, string>;
  recipients: Map<string, string | null>;
}

/** Loads active rules and destinations, reads free funds from the ledger and plans. Reads only. */
async function planFor(db: Db, userId: string, payment: { id: string; amountKobo: Kobo }): Promise<Inputs | null> {
  const rows = await db
    .select({ rule: splitRules, walletArchived: wallets.archivedAt, walletName: wallets.name, beneficiaryArchived: beneficiaries.archivedAt, beneficiaryName: beneficiaries.name, recipientCode: beneficiaries.providerRecipientCode })
    .from(splitRules)
    .leftJoin(wallets, eq(wallets.id, splitRules.walletId))
    .leftJoin(beneficiaries, eq(beneficiaries.id, splitRules.beneficiaryId))
    .where(and(eq(splitRules.userId, userId), eq(splitRules.status, "active"), isNull(splitRules.deletedAt)));
  // A rule whose destination was removed never runs (§9.3: no silent redirect).
  const live = rows.filter((r) => (r.rule.destinationType === "wallet" ? !r.walletArchived && r.walletName : !r.beneficiaryArchived && r.beneficiaryName));
  if (live.length === 0) return null;

  const balances = await getBalances(db, [ledgerAccounts.salary(userId)]);
  const freeKobo = balances.get(ledgerAccounts.salary(userId).code) ?? 0n;
  // Each run splits at most its own payment, from money that is free right now.
  const availableKobo = freeKobo < 0n ? 0n : freeKobo < payment.amountKobo ? freeKobo : payment.amountKobo;
  const plan = planSplit({ salaryKobo: payment.amountKobo, availableKobo, rules: live.map((r) => toEngineRule(r.rule)) });
  const names = new Map(live.map((r) => [r.rule.id, (r.rule.destinationType === "wallet" ? r.walletName : r.beneficiaryName) ?? ""]));
  const recipients = new Map(live.map((r) => [r.rule.id, r.recipientCode]));
  return { plan, names, recipients };
}

/**
 * Runs the split for one salary payment inside the caller's transaction.
 * Returns why it did not run instead of throwing for the expected cases.
 */
export async function runSplitInTx(
  tx: Db,
  input: { userId: string; salaryPaymentId: string; trigger: "automatic" | "manual"; expectedPlanHash?: string; actor: AuditActor },
): Promise<RunResult> {
  const { userId, salaryPaymentId, trigger } = input;
  // Serialises every run, activation and retry for this user.
  const [profile] = await tx.select().from(profiles).where(eq(profiles.id, userId)).for("update");
  if (!profile) return { ran: false, reason: "payment_not_found" };
  if (profile.kycStatus !== "approved") return { ran: false, reason: "kyc_not_approved" };

  const [account] = await tx.select().from(salaryAccounts).where(eq(salaryAccounts.userId, userId));
  // An active dedicated account, or (test mode) a Paystack customer whose dedicated
  // account Paystack refused: a test salary paid on checkout can still be split.
  const route = payinRouteFor(profile.kycStatus, account);
  if (!account || route === null) return { ran: false, reason: "salary_account_inactive" };

  const [payment] = await tx
    .select()
    .from(salaryPayments)
    .where(and(eq(salaryPayments.id, salaryPaymentId), eq(salaryPayments.userId, userId), eq(salaryPayments.status, "confirmed")));
  if (!payment) return { ran: false, reason: "payment_not_found" };
  if (route === "test_checkout" && payment.livemode) return { ran: false, reason: "salary_account_inactive" };

  const [existing] = await tx.select({ id: splitExecutions.id }).from(splitExecutions).where(eq(splitExecutions.salaryPaymentId, payment.id));
  if (existing) return { ran: false, reason: "already_split", executionId: existing.id };

  if (trigger === "automatic") {
    const [cycleRun] = await tx
      .select({ id: splitExecutions.id })
      .from(splitExecutions)
      .where(and(eq(splitExecutions.userId, userId), eq(splitExecutions.payCycle, payment.payCycle), eq(splitExecutions.trigger, "automatic")));
    if (cycleRun) return { ran: false, reason: "cycle_already_split", executionId: cycleRun.id };
  }

  const inputs = await planFor(tx, userId, payment);
  if (!inputs) return { ran: false, reason: "no_active_rules" };
  const { plan, names, recipients } = inputs;

  if (input.expectedPlanHash !== undefined && input.expectedPlanHash !== planHash(payment.id, plan)) {
    throw new OpError("plan_changed", "Your rules or balance changed since you reviewed this split. Review it again before confirming.");
  }

  const [execution] = await tx
    .insert(splitExecutions)
    .values({
      userId,
      salaryPaymentId: payment.id,
      trigger,
      reference: `split_${trigger}_${payment.id}`,
      payCycle: payment.payCycle,
      baseKobo: plan.baseKobo,
      availableKobo: plan.availableKobo,
      totalAllocatedKobo: plan.totalAllocatedKobo,
      totalToWalletsKobo: plan.totalToWalletsKobo,
      totalToBeneficiariesKobo: plan.totalToBeneficiariesKobo,
      remainderKobo: plan.remainderKobo,
      status: "pending",
    })
    .returning();
  if (!execution) throw new Error("Split execution was not created.");

  const statuses: AllocationStatus[] = [];
  const transferIds: string[] = [];
  for (const planned of plan.allocations) {
    const isWallet = planned.destinationType === "wallet";
    const status: AllocationStatus = planned.outcome === "skipped" ? "skipped" : isWallet ? "successful" : "pending";
    const [allocation] = await tx
      .insert(splitAllocations)
      .values({
        executionId: execution.id,
        userId,
        position: planned.position,
        ruleId: planned.ruleId,
        ruleName: planned.ruleName,
        destinationType: planned.destinationType,
        walletId: isWallet ? planned.destinationId : null,
        beneficiaryId: isWallet ? null : planned.destinationId,
        destinationName: names.get(planned.ruleId) ?? "",
        method: planned.allocation.method,
        amountKobo: planned.allocation.method === "fixed" ? planned.allocation.amountKobo : null,
        percentBps: planned.allocation.method === "percentage" ? planned.allocation.basisPoints : null,
        priority: planned.priority,
        requestedKobo: planned.requestedKobo,
        availableKobo: planned.availableKobo,
        allocatedKobo: planned.allocatedKobo,
        status,
        skipReason: planned.skipReason,
      })
      .returning({ id: splitAllocations.id });
    if (!allocation) throw new Error("Allocation was not created.");
    statuses.push(status);
    if (planned.outcome === "skipped") continue;

    if (isWallet) {
      await postJournal(
        tx,
        walletAllocationJournal({
          userId,
          walletId: planned.destinationId,
          splitExecutionId: execution.id,
          splitAllocationId: allocation.id,
          amountKobo: planned.allocatedKobo,
        }),
      );
    } else {
      const [transfer] = await tx
        .insert(transfers)
        .values({
          userId,
          allocationId: allocation.id,
          beneficiaryId: planned.destinationId,
          provider: "paystack",
          attempt: 1,
          idempotencyKey: newIdempotencyKey(),
          amountKobo: planned.allocatedKobo,
          recipientCode: recipients.get(planned.ruleId) ?? null,
          status: "pending",
        })
        .returning({ id: transfers.id });
      if (!transfer) throw new Error("Transfer was not created.");
      transferIds.push(transfer.id);
      await postJournal(
        tx,
        transferInitiatedJournal({ userId, transferId: transfer.id, amountKobo: planned.allocatedKobo, splitAllocationId: allocation.id }),
      );
    }
  }

  const status = executionStatus(statuses);
  await tx
    .update(splitExecutions)
    .set({ status, completedAt: status === "pending" ? null : new Date() })
    .where(eq(splitExecutions.id, execution.id));
  await audit(tx, input.actor, trigger === "automatic" ? "split.executed_automatic" : "split.executed_manual", {
    type: "split_execution",
    id: execution.id,
  }, {
    salaryPaymentId: payment.id,
    totalAllocatedKobo: plan.totalAllocatedKobo.toString(),
    remainderKobo: plan.remainderKobo.toString(),
    status,
  });
  return { ran: true, executionId: execution.id, transferIds, plan };
}

/** Recomputes a run's overall status from its allocations (FR-19). */
export async function refreshExecutionStatus(tx: Db, executionId: string): Promise<void> {
  const rows = await tx.select({ status: splitAllocations.status }).from(splitAllocations).where(eq(splitAllocations.executionId, executionId));
  const status = executionStatus(rows.map((r) => r.status));
  await tx
    .update(splitExecutions)
    .set({ status, completedAt: status === "pending" ? null : sql`coalesce(${splitExecutions.completedAt}, now())` })
    .where(eq(splitExecutions.id, executionId));
}

// ── Run Now (FR-18, manual) ──

export type RunNowPreview =
  | { eligible: false; reason: RunBlockedReason | "nothing_to_split"; message: string; freeKobo: Kobo }
  | {
      eligible: true;
      payment: { id: string; amountKobo: Kobo; paidAt: Date; payCycle: string; providerReference: string };
      plan: SplitPlan;
      planHash: string;
      destinationNames: Record<string, string>;
      freeKobo: Kobo;
    };

/**
 * What Run Now would do, without doing it: the oldest confirmed salary
 * payment that has not been split, planned against the funds free now.
 */
export async function previewRunNow(db: Db, userId: string): Promise<RunNowPreview> {
  const salary = ledgerAccounts.salary(userId);
  const freeKobo = (await getBalances(db, [salary])).get(salary.code) ?? 0n;
  const [profile] = await db.select({ kycStatus: profiles.kycStatus }).from(profiles).where(eq(profiles.id, userId));
  if (profile?.kycStatus !== "approved") {
    return { eligible: false, reason: "kyc_not_approved", message: RUN_BLOCKED_MESSAGE.kyc_not_approved, freeKobo };
  }
  const [account] = await db
    .select({ status: salaryAccounts.status, providerCustomerCode: salaryAccounts.providerCustomerCode })
    .from(salaryAccounts)
    .where(eq(salaryAccounts.userId, userId));
  if (payinRouteFor(profile.kycStatus, account) === null) {
    return { eligible: false, reason: "salary_account_inactive", message: RUN_BLOCKED_MESSAGE.salary_account_inactive, freeKobo };
  }
  const [payment] = await db
    .select()
    .from(salaryPayments)
    .leftJoin(splitExecutions, eq(splitExecutions.salaryPaymentId, salaryPayments.id))
    .where(and(eq(salaryPayments.userId, userId), eq(salaryPayments.status, "confirmed"), isNull(splitExecutions.id)))
    .orderBy(asc(salaryPayments.paidAt), asc(salaryPayments.createdAt))
    .limit(1);
  if (!payment) {
    return {
      eligible: false,
      reason: "nothing_to_split",
      message: "Every salary payment has already been split. What is left stays in your salary account until your next salary arrives.",
      freeKobo,
    };
  }
  const p = payment.salary_payments;
  const inputs = await planFor(db, userId, p);
  if (!inputs) return { eligible: false, reason: "no_active_rules", message: RUN_BLOCKED_MESSAGE.no_active_rules, freeKobo };
  return {
    eligible: true,
    payment: { id: p.id, amountKobo: p.amountKobo, paidAt: p.paidAt, payCycle: p.payCycle, providerReference: p.providerReference },
    plan: inputs.plan,
    planHash: planHash(p.id, inputs.plan),
    destinationNames: Object.fromEntries(inputs.names),
    freeKobo,
  };
}

/** Confirms Run Now for the payment and plan the user reviewed. Transfers are sent by the caller after this returns. */
export async function confirmRunNow(db: Db, userId: string, input: { salaryPaymentId: string; planHash: string }) {
  const result = await db.transaction((tx) =>
    runSplitInTx(tx, {
      userId,
      salaryPaymentId: input.salaryPaymentId,
      trigger: "manual",
      expectedPlanHash: input.planHash,
      actor: { type: "user", id: userId },
    }),
  );
  if (!result.ran) {
    throw new OpError(result.reason === "kyc_not_approved" ? "kyc_required" : "conflict", RUN_BLOCKED_MESSAGE[result.reason], {
      reason: result.reason,
      ...(result.executionId ? { executionId: result.executionId } : {}),
    });
  }
  return result;
}

// ── Read models (FR-20) ──

export async function listExecutions(db: Db, userId: string, limit = 20) {
  return db
    .select({ execution: splitExecutions, payment: salaryPayments })
    .from(splitExecutions)
    .innerJoin(salaryPayments, eq(salaryPayments.id, splitExecutions.salaryPaymentId))
    .where(eq(splitExecutions.userId, userId))
    .orderBy(desc(splitExecutions.startedAt))
    .limit(limit);
}

/** One run with every allocation and its latest transfer attempt. Pass userId to scope it to an owner. */
export async function getExecution(db: Db, executionId: string, userId?: string) {
  const [row] = await db
    .select({ execution: splitExecutions, payment: salaryPayments })
    .from(splitExecutions)
    .innerJoin(salaryPayments, eq(salaryPayments.id, splitExecutions.salaryPaymentId))
    .where(userId ? and(eq(splitExecutions.id, executionId), eq(splitExecutions.userId, userId)) : eq(splitExecutions.id, executionId));
  if (!row) return null;
  const allocations = await db
    .select()
    .from(splitAllocations)
    .where(eq(splitAllocations.executionId, executionId))
    .orderBy(asc(splitAllocations.position));
  const attempts = allocations.length
    ? await db
        .select()
        .from(transfers)
        .where(inArray(transfers.allocationId, allocations.map((a) => a.id)))
        .orderBy(asc(transfers.attempt))
    : [];
  return {
    ...row,
    allocations: allocations.map((allocation) => ({
      allocation,
      transfers: attempts.filter((t) => t.allocationId === allocation.id),
    })),
  };
}

/** Salary payments with their run, newest first. */
export async function listSalaryPayments(db: Db, userId: string, limit = 20) {
  return db
    .select({ payment: salaryPayments, executionId: splitExecutions.id, executionStatus: splitExecutions.status, trigger: splitExecutions.trigger })
    .from(salaryPayments)
    .leftJoin(splitExecutions, eq(splitExecutions.salaryPaymentId, salaryPayments.id))
    .where(eq(salaryPayments.userId, userId))
    .orderBy(desc(salaryPayments.paidAt))
    .limit(limit);
}

/**
 * Recent allocations across runs for the dashboard and transaction history
 * (FR-21, FR-22): one row per rule outcome, newest run first, with the
 * destination's category and the latest transfer attempt for beneficiaries.
 * Read-only.
 */
export async function listAllocationActivity(db: Db, userId: string, limit = 50) {
  const rows = await db
    .select({
      allocation: splitAllocations,
      startedAt: splitExecutions.startedAt,
      executionReference: splitExecutions.reference,
      trigger: splitExecutions.trigger,
      walletCategory: wallets.category,
      beneficiaryCategory: beneficiaries.category,
      beneficiaryBank: beneficiaries.bankName,
      beneficiaryAccountLast4: sql<string | null>`right(${beneficiaries.accountNumber}, 4)`,
    })
    .from(splitAllocations)
    .innerJoin(splitExecutions, eq(splitExecutions.id, splitAllocations.executionId))
    .leftJoin(wallets, eq(wallets.id, splitAllocations.walletId))
    .leftJoin(beneficiaries, eq(beneficiaries.id, splitAllocations.beneficiaryId))
    .where(eq(splitAllocations.userId, userId))
    .orderBy(desc(splitExecutions.startedAt), asc(splitAllocations.position))
    .limit(limit);
  const attempts = rows.length
    ? await db
        .select()
        .from(transfers)
        .where(inArray(transfers.allocationId, rows.map((r) => r.allocation.id)))
        .orderBy(asc(transfers.attempt))
    : [];
  return rows.map((r) => ({
    ...r,
    category: r.walletCategory ?? r.beneficiaryCategory ?? null,
    latestTransfer: attempts.filter((t) => t.allocationId === r.allocation.id).at(-1) ?? null,
  }));
}
