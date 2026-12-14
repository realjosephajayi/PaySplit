/**
 * Wallets, beneficiaries and split rules (FR-09, FR-12, FR-14 to FR-17).
 * Creating and editing them is allowed before KYC (FR-06); activating a rule
 * is a financial action, so it passes the KYC gate and the 100% check.
 */
import {
  assertCanActivate,
  assertValidRule,
  SplitRuleError,
  type Kobo,
  type PaymentProvider,
  type SplitRule,
} from "@paysplit/core";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { Db } from "../client";
import { beneficiaries, splitRules, wallets } from "../schema";
import { audit, isUniqueViolation, lockProfileRequiringKyc, OpError } from "./common";

type WalletCategory = (typeof wallets.$inferInsert)["category"];
type BeneficiaryCategory = (typeof beneficiaries.$inferInsert)["category"];
type RuleRow = typeof splitRules.$inferSelect;

/** A database rule as the split engine sees it. */
export function toEngineRule(row: RuleRow): SplitRule {
  const destinationId = row.destinationType === "wallet" ? row.walletId : row.beneficiaryId;
  if (!destinationId) throw new Error(`Rule ${row.id} has no destination.`);
  return {
    id: row.id,
    name: row.name,
    destinationType: row.destinationType,
    destinationId,
    allocation:
      row.method === "fixed"
        ? { method: "fixed", amountKobo: row.amountKobo ?? 0n }
        : { method: "percentage", basisPoints: row.percentBps ?? 0 },
    priority: row.priority,
    createdAt: row.createdAt,
    status: row.status,
  };
}

export async function createWallet(
  db: Db,
  userId: string,
  input: { name: string; category: WalletCategory; targetKobo: Kobo | null; description: string | null },
) {
  const [row] = await db.insert(wallets).values({ userId, ...input }).returning();
  if (!row) throw new Error("Wallet was not created.");
  await audit(db, { type: "user", id: userId }, "wallet.created", { type: "wallet", id: row.id }, { category: row.category });
  return row;
}

export async function listWallets(db: Db, userId: string) {
  return db.select().from(wallets).where(and(eq(wallets.userId, userId), isNull(wallets.archivedAt))).orderBy(asc(wallets.createdAt));
}

/**
 * Saves a beneficiary after Paystack confirms the account name and creates a
 * transfer recipient, so every saved beneficiary can be paid.
 */
export async function createBeneficiary(
  db: Db,
  payments: PaymentProvider,
  userId: string,
  input: { nickname: string | null; category: BeneficiaryCategory; bankCode: string; accountNumber: string; narration: string | null },
) {
  const banks = await payments.listBanks().catch(() => {
    throw new OpError("provider_error", "We could not load the bank list. Try again shortly.");
  });
  const bank = banks.find((b) => b.code === input.bankCode);
  if (!bank) throw new OpError("validation", "Choose a bank from the list.");

  const resolved = await payments.resolveAccount({ bankCode: input.bankCode, accountNumber: input.accountNumber });
  if (!resolved.ok) throw new OpError("validation", resolved.reason);

  const recipient = await payments.createRecipient({ name: resolved.accountName, accountNumber: input.accountNumber, bankCode: input.bankCode });
  if (!recipient.ok) throw new OpError("provider_error", recipient.reason);

  try {
    const [row] = await db
      .insert(beneficiaries)
      .values({
        userId,
        name: (input.nickname || resolved.accountName).slice(0, 60),
        category: input.category,
        bankCode: input.bankCode,
        bankName: bank.name,
        accountNumber: input.accountNumber,
        accountName: resolved.accountName,
        narration: input.narration,
        provider: payments.name,
        providerRecipientCode: recipient.recipientCode,
      })
      .returning();
    if (!row) throw new Error("Beneficiary was not created.");
    await audit(db, { type: "user", id: userId }, "beneficiary.created", { type: "beneficiary", id: row.id }, {
      bankCode: row.bankCode,
      accountLast4: row.accountNumber.slice(-4),
    });
    return row;
  } catch (error) {
    if (isUniqueViolation(error, "beneficiaries_user_account_key")) {
      throw new OpError("conflict", "You have already saved this account as a beneficiary.");
    }
    throw error;
  }
}

export async function listBeneficiaries(db: Db, userId: string) {
  return db
    .select()
    .from(beneficiaries)
    .where(and(eq(beneficiaries.userId, userId), isNull(beneficiaries.archivedAt)))
    .orderBy(asc(beneficiaries.createdAt));
}

export interface RuleInput {
  name: string;
  destinationType: "wallet" | "beneficiary";
  destinationId: string;
  method: "fixed" | "percentage";
  amountKobo: Kobo | null;
  percentBps: number | null;
  priority: number;
}

/** Saves a draft rule (FR-14). Drafts never move money; activation is a separate, checked step (FR-16). */
export async function createRule(db: Db, userId: string, input: RuleInput) {
  const owner =
    input.destinationType === "wallet"
      ? await db
          .select({ id: wallets.id })
          .from(wallets)
          .where(and(eq(wallets.id, input.destinationId), eq(wallets.userId, userId), isNull(wallets.archivedAt)))
      : await db
          .select({ id: beneficiaries.id })
          .from(beneficiaries)
          .where(and(eq(beneficiaries.id, input.destinationId), eq(beneficiaries.userId, userId), isNull(beneficiaries.archivedAt)));
  if (owner.length === 0) throw new OpError("not_found", "Choose one of your own wallets or beneficiaries.");
  try {
    assertValidRule({
      id: "new",
      name: input.name,
      destinationType: input.destinationType,
      destinationId: input.destinationId,
      allocation:
        input.method === "fixed" ? { method: "fixed", amountKobo: input.amountKobo ?? 0n } : { method: "percentage", basisPoints: input.percentBps ?? 0 },
      priority: input.priority,
      createdAt: new Date(),
      status: "draft",
    });
  } catch (error) {
    if (error instanceof SplitRuleError) throw new OpError("validation", error.message.replace(/^Rule new: /, ""));
    throw error;
  }

  const values = {
    userId,
    name: input.name,
    destinationType: input.destinationType,
    walletId: input.destinationType === "wallet" ? input.destinationId : null,
    beneficiaryId: input.destinationType === "beneficiary" ? input.destinationId : null,
    method: input.method,
    amountKobo: input.method === "fixed" ? input.amountKobo : null,
    percentBps: input.method === "percentage" ? input.percentBps : null,
    priority: input.priority,
    status: "draft" as const,
  };
  try {
    const [row] = await db.insert(splitRules).values(values).returning();
    if (!row) throw new Error("Rule was not created.");
    await audit(db, { type: "user", id: userId }, "rule.created", { type: "split_rule", id: row.id }, {
      method: row.method,
      priority: row.priority,
    });
    return row;
  } catch (error) {
    if (isUniqueViolation(error, "split_rules_one_per")) {
      throw new OpError("conflict", "This destination already has a split rule. Edit that rule instead (one rule per destination).");
    }
    throw error;
  }
}

/**
 * Activates (or resumes) a rule: KYC gate, then the decision of 13 Dec 2026
 * that active percentage rules may not add up to more than 100%
 * (`assertCanActivate`). The profile lock serialises concurrent activations.
 */
export async function activateRule(db: Db, userId: string, ruleId: string) {
  return db.transaction(async (tx) => {
    await lockProfileRequiringKyc(tx, userId);
    const [rule] = await tx
      .select()
      .from(splitRules)
      .where(and(eq(splitRules.id, ruleId), eq(splitRules.userId, userId), isNull(splitRules.deletedAt)))
      .for("update");
    if (!rule) throw new OpError("not_found", "Rule not found.");
    if (rule.status === "active") return rule;

    const active = await tx
      .select()
      .from(splitRules)
      .where(and(eq(splitRules.userId, userId), eq(splitRules.status, "active"), isNull(splitRules.deletedAt)));
    try {
      assertCanActivate({ ...toEngineRule(rule), status: "active" }, active.map(toEngineRule));
    } catch (error) {
      if (error instanceof SplitRuleError) throw new OpError("validation", error.message);
      throw error;
    }
    const [updated] = await tx
      .update(splitRules)
      .set({ status: "active", activatedAt: new Date() })
      .where(eq(splitRules.id, rule.id))
      .returning();
    await audit(tx, { type: "user", id: userId }, rule.status === "paused" ? "rule.resumed" : "rule.activated", {
      type: "split_rule",
      id: rule.id,
    });
    return updated!;
  });
}

/** Pauses a rule (FR-17). Allowed at any KYC status, because it only stops money moving. */
export async function pauseRule(db: Db, userId: string, ruleId: string) {
  const [updated] = await db
    .update(splitRules)
    .set({ status: "paused" })
    .where(and(eq(splitRules.id, ruleId), eq(splitRules.userId, userId), eq(splitRules.status, "active"), isNull(splitRules.deletedAt)))
    .returning();
  if (!updated) throw new OpError("not_found", "Only an active rule can be paused.");
  await audit(db, { type: "user", id: userId }, "rule.paused", { type: "split_rule", id: ruleId });
  return updated;
}

export async function listRules(db: Db, userId: string) {
  return db
    .select()
    .from(splitRules)
    .where(and(eq(splitRules.userId, userId), isNull(splitRules.deletedAt)))
    .orderBy(asc(splitRules.priority), asc(splitRules.createdAt), asc(splitRules.id));
}
