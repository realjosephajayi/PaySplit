/**
 * Salary account provisioning (FR-07) and salary receipt (FR-07, FR-18, FR-28).
 */
import { ledgerAccounts, salaryReceivedJournal, type Kobo, type PaymentEvent, type PaymentProvider } from "@paysplit/core";
import { and, eq } from "drizzle-orm";
import type { Db } from "../client";
import { getBalances, postJournal } from "../ledger-store";
import { adminPayins, profiles, salaryAccounts, salaryPayments, wallets } from "../schema";
import { audit, OpError, payCycleOf } from "./common";
import { runSplitInTx, type RunResult } from "./split-run";

/**
 * Creates the user's dedicated salary account once KYC is approved. Safe to
 * call again: an active account is returned as is, and a failed or pending
 * one is retried (Paystack returns the existing customer and account).
 */
export async function provisionSalaryAccount(db: Db, payments: PaymentProvider, userId: string) {
  const [profile] = await db.select().from(profiles).where(eq(profiles.id, userId));
  if (!profile) throw new OpError("not_found", "Your profile was not found.");
  if (profile.kycStatus !== "approved") {
    throw new OpError("kyc_required", "Your salary account is created once your identity verification is approved.");
  }
  await db.insert(salaryAccounts).values({ userId, provider: payments.name, status: "pending" }).onConflictDoNothing();
  const [account] = await db.select().from(salaryAccounts).where(eq(salaryAccounts.userId, userId));
  if (!account) throw new Error("Salary account row is missing.");
  if (account.status === "active") return account;

  const result = await payments.provisionSalaryAccount({
    userId,
    email: profile.email,
    firstName: profile.firstName,
    lastName: profile.lastName,
    phoneE164: profile.phoneE164,
  });
  const update =
    result.status === "active"
      ? {
          status: "active" as const,
          providerCustomerCode: result.providerCustomerCode,
          providerAccountId: result.providerAccountId,
          accountNumber: result.accountNumber,
          accountName: result.accountName,
          bankName: result.bankName,
          bankSlug: result.bankSlug,
          failureReason: null,
          activatedAt: new Date(),
        }
      : result.status === "pending"
        ? { status: "pending" as const, providerCustomerCode: result.providerCustomerCode, failureReason: null }
        : { status: "failed" as const, providerCustomerCode: result.providerCustomerCode ?? account.providerCustomerCode, failureReason: result.reason };
  const [updated] = await db.update(salaryAccounts).set(update).where(eq(salaryAccounts.id, account.id)).returning();
  await audit(db, { type: "system" }, `salary_account.${result.status}`, { type: "salary_account", id: account.id }, {
    ...(result.status === "failed" ? { reason: result.reason } : {}),
  });
  return updated!;
}

/** Applies Paystack's async assignment result to the matching pending account. */
export async function applyAccountAssignmentInTx(
  tx: Db,
  event: Extract<PaymentEvent, { type: "salary_account.assigned" | "salary_account.assign_failed" }>,
): Promise<string> {
  const code = event.type === "salary_account.assigned" ? event.providerCustomerCode : event.customerCode;
  if (!code) return "ignored: no customer code";
  const [account] = await tx.select().from(salaryAccounts).where(eq(salaryAccounts.providerCustomerCode, code)).for("update");
  if (!account) return "ignored: unknown customer";
  if (account.status === "active") return "ignored: account already active";
  if (event.type === "salary_account.assigned") {
    await tx
      .update(salaryAccounts)
      .set({
        status: "active",
        providerAccountId: event.providerAccountId,
        accountNumber: event.accountNumber,
        accountName: event.accountName,
        bankName: event.bankName,
        bankSlug: event.bankSlug,
        failureReason: null,
        activatedAt: new Date(),
      })
      .where(eq(salaryAccounts.id, account.id));
  } else {
    await tx.update(salaryAccounts).set({ status: "failed", failureReason: event.reason }).where(eq(salaryAccounts.id, account.id));
  }
  await audit(tx, { type: "provider" }, event.type, { type: "salary_account", id: account.id });
  return "applied";
}

export type SalaryReceipt =
  | { outcome: "recorded"; salaryPaymentId: string; userId: string; run: RunResult }
  | { outcome: "duplicate_payment"; salaryPaymentId: string | null }
  | { outcome: "ignored"; reason: string };

/**
 * Records a confirmed salary payment and runs the automatic split, inside the
 * webhook's transaction (FR-07, FR-18):
 * 1. match the paid account number to a PaySplit salary account;
 * 2. insert the payment, unique on the provider reference (a different event
 *    for the same payment stops here);
 * 3. post salary_received (provider settlement → user salary);
 * 4. link an admin test pay-in waiting for this user, if any (FR-32);
 * 5. run the split once for this payment.
 */
export async function receiveSalaryInTx(tx: Db, event: Extract<PaymentEvent, { type: "salary.received" }>): Promise<SalaryReceipt> {
  if (event.currency !== "NGN") return { outcome: "ignored", reason: `Currency ${event.currency} is not supported.` };
  if (!event.accountNumber && !event.customerCode) return { outcome: "ignored", reason: "The payment names no account." };
  // The receiving account number first; the Paystack customer code as a fallback.
  const [byNumber] = event.accountNumber
    ? await tx.select().from(salaryAccounts).where(and(eq(salaryAccounts.provider, "paystack"), eq(salaryAccounts.accountNumber, event.accountNumber)))
    : [];
  const [byCustomer] =
    !byNumber && event.customerCode
      ? await tx.select().from(salaryAccounts).where(and(eq(salaryAccounts.provider, "paystack"), eq(salaryAccounts.providerCustomerCode, event.customerCode)))
      : [];
  const account = byNumber ?? byCustomer;
  if (!account) return { outcome: "ignored", reason: "No PaySplit salary account matches this payment." };
  if (event.source === "test_checkout") {
    // Only an admin-requested test salary counts, never a live or unrequested checkout.
    if (event.livemode) return { outcome: "ignored", reason: "A test checkout payment cannot be live." };
    await tx
      .select({ id: profiles.id })
      .from(profiles)
      .where(eq(profiles.id, account.userId))
      .for("update");

    const [waiting] = await tx
      .select({ id: adminPayins.id })
      .from(adminPayins)
      .where(
        and(
          eq(adminPayins.userId, account.userId),
          eq(adminPayins.status, "awaiting_payment"),
          eq(adminPayins.amountKobo, event.amountKobo),
        ),
      )
      .for("update");
    if (!waiting || event.providerReference !== "paysplit-payin-" + waiting.id) {
      return {
        outcome: "ignored",
        reason: "No matching admin test pay-in is awaiting this checkout.",
      };
    }
  }

  const [payment] = await tx
    .insert(salaryPayments)
    .values({
      userId: account.userId,
      salaryAccountId: account.id,
      provider: "paystack",
      providerReference: event.providerReference,
      providerTransactionId: event.providerTransactionId,
      amountKobo: event.amountKobo,
      payCycle: payCycleOf(event.paidAt),
      livemode: event.livemode,
      senderName: event.senderName,
      senderBank: event.senderBank,
      paidAt: event.paidAt,
    })
    .onConflictDoNothing()
    .returning();
  if (!payment) {
    const [existing] = await tx
      .select({ id: salaryPayments.id })
      .from(salaryPayments)
      .where(and(eq(salaryPayments.provider, "paystack"), eq(salaryPayments.providerReference, event.providerReference)));
    return { outcome: "duplicate_payment", salaryPaymentId: existing?.id ?? null };
  }

  await postJournal(
    tx,
    salaryReceivedJournal({
      userId: account.userId,
      provider: "paystack",
      providerReference: event.providerReference,
      salaryPaymentId: payment.id,
      amountKobo: event.amountKobo,
    }),
  );
  await tx
    .update(adminPayins)
    .set({ status: "received", salaryPaymentId: payment.id, receivedAt: new Date() })
    .where(and(eq(adminPayins.userId, account.userId), eq(adminPayins.status, "awaiting_payment")));
  await audit(tx, { type: "provider" }, "salary.received", { type: "salary_payment", id: payment.id }, {
    amountKobo: event.amountKobo.toString(),
    payCycle: payment.payCycle,
    livemode: event.livemode,
  });

  const run = await runSplitInTx(tx, { userId: account.userId, salaryPaymentId: payment.id, trigger: "automatic", actor: { type: "system" } });
  return { outcome: "recorded", salaryPaymentId: payment.id, userId: account.userId, run };
}

/** Balances derived from the ledger (FR-27): free salary, money in transit to beneficiaries, and each wallet. */
export async function getUserBalances(db: Db, userId: string) {
  const userWallets = await db.select({ id: wallets.id, name: wallets.name }).from(wallets).where(eq(wallets.userId, userId));
  const salary = ledgerAccounts.salary(userId);
  const clearing = ledgerAccounts.transferClearing(userId);
  const walletAccounts = userWallets.map((w) => ledgerAccounts.wallet(userId, w.id));
  const balances = await getBalances(db, [salary, clearing, ...walletAccounts]);
  const walletBalances = userWallets.map((w, i) => ({ walletId: w.id, name: w.name, balanceKobo: balances.get(walletAccounts[i]!.code) ?? 0n }));
  const totalWalletsKobo = walletBalances.reduce<Kobo>((sum, w) => sum + w.balanceKobo, 0n);
  return {
    salaryKobo: balances.get(salary.code) ?? 0n,
    inTransitKobo: balances.get(clearing.code) ?? 0n,
    totalWalletsKobo,
    wallets: walletBalances,
  };
}
