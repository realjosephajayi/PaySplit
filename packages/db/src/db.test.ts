/**
 * Runs the real migrations on an in-process Postgres (PGlite) and checks the
 * guarantees the money flow depends on: unique constraints that stop double
 * payments, the append-only and balanced ledger, and ownership checks.
 */
import { PGlite } from "@electric-sql/pglite";
import {
  ledgerAccounts as accounts,
  parseNaira,
  salaryReceivedJournal,
  transferInitiatedJournal,
  walletAllocationJournal,
} from "@paysplit/core";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import type { Db } from "./client";
import { getBalances, postJournal } from "./ledger-store";
import * as schema from "./schema";

const {
  beneficiaries,
  journals,
  ledgerPostings,
  profiles,
  salaryAccounts,
  salaryPayments,
  splitAllocations,
  splitExecutions,
  splitRules,
  transfers,
  wallets,
  webhookEvents,
} = schema;

let client: PGlite;
let db: Db;

/** Postgres error text, including Drizzle's wrapped cause. */
function errorText(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  while (current instanceof Error) {
    parts.push(current.message);
    current = current.cause;
  }
  return parts.join(" | ");
}

async function expectRejected(promise: Promise<unknown>, pattern: RegExp) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error, "expected the database to reject this write").not.toBeNull();
  expect(errorText(error)).toMatch(pattern);
}

let userCounter = 0;
async function createUser(firstName = "Ada") {
  userCounter += 1;
  const id = crypto.randomUUID();
  await client.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [
    id,
    `user${userCounter}@example.com`,
    JSON.stringify({ first_name: firstName, last_name: "Obi" }),
  ]);
  return id;
}

async function createSalaryAccount(userId: string) {
  const [row] = await db
    .insert(salaryAccounts)
    .values({
      userId,
      provider: "paystack",
      status: "active",
      providerCustomerCode: `CUS_${userId.slice(0, 8)}`,
      accountNumber: String(1_000_000_000 + userCounter),
      accountName: "PAYSPLIT / ADA OBI",
      bankName: "Test Bank",
      bankSlug: "test-bank",
    })
    .returning();
  return row!;
}

async function createSalaryPayment(userId: string, salaryAccountId: string, reference: string, payCycle = "2026-12") {
  const [row] = await db
    .insert(salaryPayments)
    .values({
      userId,
      salaryAccountId,
      provider: "paystack",
      providerReference: reference,
      providerTransactionId: `tx-${reference}`,
      amountKobo: parseNaira("600,000"),
      payCycle,
      paidAt: new Date("2026-12-13T10:00:00Z"),
    })
    .returning();
  return row!;
}

function executionValues(userId: string, salaryPaymentId: string, trigger: "automatic" | "manual", payCycle = "2026-12") {
  return {
    userId,
    salaryPaymentId,
    trigger,
    reference: `run_${crypto.randomUUID()}`,
    payCycle,
    baseKobo: parseNaira("600,000"),
    availableKobo: parseNaira("600,000"),
    totalAllocatedKobo: parseNaira("410,000"),
    totalToWalletsKobo: parseNaira("260,000"),
    totalToBeneficiariesKobo: parseNaira("150,000"),
    remainderKobo: parseNaira("190,000"),
  } as const;
}

beforeAll(async () => {
  client = new PGlite();
  // Stand-ins for what Supabase provides: its API roles and the auth.users table.
  await client.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin;
    create schema auth;
    create table auth.users (
      id uuid primary key,
      email text,
      raw_user_meta_data jsonb not null default '{}'::jsonb
    );
  `);
  db = drizzle({ client, schema }) as unknown as Db;
  await migrate(db as never, { migrationsFolder: fileURLToPath(new URL("../migrations", import.meta.url)) });
}, 60_000);

describe("sign-up", () => {
  it("creates a profile from the auth user's metadata", async () => {
    const id = await createUser("Chiamaka");
    const [profile] = await db.select().from(profiles).where(eq(profiles.id, id));
    expect(profile).toMatchObject({ firstName: "Chiamaka", lastName: "Obi", kycStatus: "not_started", country: null });
  });

  it("validates country and phone format at the database too", async () => {
    const id = await createUser();
    await expectRejected(db.update(profiles).set({ country: "ng" }).where(eq(profiles.id, id)), /profiles_country_iso2/);
    await expectRejected(db.update(profiles).set({ phoneE164: "08012345678" }).where(eq(profiles.id, id)), /profiles_phone_e164/);
    await expectRejected(db.update(profiles).set({ profileCompletedAt: new Date() }).where(eq(profiles.id, id)), /profiles_completed_needs_fields/);
    await db
      .update(profiles)
      .set({ country: "NG", phoneE164: "+2348012345678", profileCompletedAt: new Date() })
      .where(eq(profiles.id, id));
  });

  it("gives the browser's API roles no access to any table", async () => {
    const result = await client.query<{ table_name: string }>(`
      select table_name from information_schema.role_table_grants
       where table_schema = 'public' and grantee in ('anon', 'authenticated')`);
    expect(result.rows).toEqual([]);
    const rls = await client.query<{ relname: string }>(`
      select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`);
    expect(rls.rows).toEqual([]);
  });
});

describe("idempotency constraints", () => {
  it("stores one salary payment per provider reference", async () => {
    const userId = await createUser();
    const account = await createSalaryAccount(userId);
    await createSalaryPayment(userId, account.id, "T-SALARY-1");
    await expectRejected(createSalaryPayment(userId, account.id, "T-SALARY-1"), /salary_payments_provider_reference_key/);
  });

  it("allows one split run per salary payment, automatic or manual", async () => {
    const userId = await createUser();
    const account = await createSalaryAccount(userId);
    const payment = await createSalaryPayment(userId, account.id, "T-RUN-1");
    await db.insert(splitExecutions).values(executionValues(userId, payment.id, "automatic"));
    await expectRejected(
      db.insert(splitExecutions).values(executionValues(userId, payment.id, "manual")),
      /split_executions_salary_payment_key/,
    );
  });

  it("allows one automatic run per pay cycle; a second payment that month waits for Run Now", async () => {
    const userId = await createUser();
    const account = await createSalaryAccount(userId);
    const first = await createSalaryPayment(userId, account.id, "T-CYCLE-1");
    const second = await createSalaryPayment(userId, account.id, "T-CYCLE-2");
    const nextMonth = await createSalaryPayment(userId, account.id, "T-CYCLE-3", "2027-01");
    await db.insert(splitExecutions).values(executionValues(userId, first.id, "automatic"));
    await expectRejected(
      db.insert(splitExecutions).values(executionValues(userId, second.id, "automatic")),
      /split_executions_one_automatic_per_cycle/,
    );
    await db.insert(splitExecutions).values(executionValues(userId, second.id, "manual"));
    await db.insert(splitExecutions).values(executionValues(userId, nextMonth.id, "automatic", "2027-01"));
  });

  it("rejects run totals that do not add up", async () => {
    const userId = await createUser();
    const account = await createSalaryAccount(userId);
    const payment = await createSalaryPayment(userId, account.id, "T-TOTALS");
    await expectRejected(
      db.insert(splitExecutions).values({ ...executionValues(userId, payment.id, "automatic"), remainderKobo: parseNaira("190,001") }),
      /split_executions_totals_add_up/,
    );
  });

  it("stores one webhook per event id, so a redelivery is a no-op", async () => {
    const event = { source: "paystack" as const, eventId: "charge.success:4099260516", eventType: "charge.success", payload: { event: "charge.success" } };
    const first = await db.insert(webhookEvents).values(event).onConflictDoNothing().returning({ id: webhookEvents.id });
    const again = await db.insert(webhookEvents).values(event).onConflictDoNothing().returning({ id: webhookEvents.id });
    expect(first).toHaveLength(1);
    expect(again).toHaveLength(0);
    await expectRejected(db.insert(webhookEvents).values(event), /webhook_events_source_event_key/);
  });

  describe("transfers", () => {
    let userId: string;
    let allocationId: string;
    let beneficiaryId: string;

    beforeAll(async () => {
      userId = await createUser();
      const account = await createSalaryAccount(userId);
      const payment = await createSalaryPayment(userId, account.id, "T-TRANSFER");
      const [beneficiary] = await db
        .insert(beneficiaries)
        .values({
          userId,
          name: "Mum",
          category: "family",
          bankCode: "058",
          bankName: "GTBank",
          accountNumber: "0123456789",
          accountName: "NGOZI OBI",
          provider: "paystack",
          providerRecipientCode: "RCP_mum",
        })
        .returning();
      beneficiaryId = beneficiary!.id;
      const [rule] = await db
        .insert(splitRules)
        .values({ userId, name: "Mum", destinationType: "beneficiary", beneficiaryId, method: "fixed", amountKobo: parseNaira("100,000"), priority: 1, status: "active" })
        .returning();
      const [execution] = await db.insert(splitExecutions).values(executionValues(userId, payment.id, "automatic")).returning();
      const [allocation] = await db
        .insert(splitAllocations)
        .values({
          executionId: execution!.id,
          userId,
          position: 1,
          ruleId: rule!.id,
          ruleName: "Mum",
          destinationType: "beneficiary",
          beneficiaryId,
          destinationName: "Mum",
          method: "fixed",
          amountKobo: parseNaira("100,000"),
          priority: 1,
          requestedKobo: parseNaira("100,000"),
          availableKobo: parseNaira("600,000"),
          allocatedKobo: parseNaira("100,000"),
          status: "pending",
        })
        .returning();
      allocationId = allocation!.id;
    });

    const transfer = (attempt: number, idempotencyKey: string) => ({
      userId,
      allocationId,
      beneficiaryId,
      provider: "paystack" as const,
      attempt,
      idempotencyKey,
      amountKobo: parseNaira("100,000"),
      recipientCode: "RCP_mum",
    });

    it("never has two live transfers for one instruction, and keys are single-use", async () => {
      const [first] = await db.insert(transfers).values(transfer(1, "ps_tr_attempt_1_aaaaaa")).returning();
      // A second attempt while the first is pending would risk paying Mum twice.
      await expectRejected(db.insert(transfers).values(transfer(2, "ps_tr_attempt_2_bbbbbb")), /transfers_one_live_per_allocation/);
      // Once the provider confirms the failure, a new attempt with a new key is allowed.
      await db.update(transfers).set({ status: "failed", failureReason: "Account not found" }).where(eq(transfers.id, first!.id));
      await db.insert(transfers).values(transfer(2, "ps_tr_attempt_2_bbbbbb"));
      // The same idempotency key can never be used for another transfer.
      await expectRejected(db.insert(transfers).values(transfer(3, "ps_tr_attempt_2_bbbbbb")), /transfers_idempotency_key/);
    });

    it("rejects an idempotency key Paystack would not accept", async () => {
      await expectRejected(db.insert(transfers).values(transfer(9, "Bad Key!")), /transfers_idempotency_key_format/);
    });
  });
});

describe("split rules", () => {
  it("allows one rule per destination", async () => {
    const userId = await createUser();
    const [wallet] = await db.insert(wallets).values({ userId, name: "Savings", category: "savings" }).returning();
    const rule = { userId, name: "Save", destinationType: "wallet" as const, walletId: wallet!.id, method: "percentage" as const, percentBps: 1_000, priority: 1 };
    await db.insert(splitRules).values(rule);
    await expectRejected(db.insert(splitRules).values({ ...rule, name: "Save again" }), /split_rules_one_per_wallet/);
  });

  it("rejects a rule that points at another user's wallet", async () => {
    const owner = await createUser();
    const intruder = await createUser();
    const [wallet] = await db.insert(wallets).values({ userId: owner, name: "Rent", category: "rent" }).returning();
    await expectRejected(
      db.insert(splitRules).values({ userId: intruder, name: "Steal", destinationType: "wallet", walletId: wallet!.id, method: "fixed", amountKobo: 100n, priority: 1 }),
      /split_rules_wallet_owner_fk/,
    );
  });

  it("rejects bad priorities and mixed allocation values", async () => {
    const userId = await createUser();
    const [wallet] = await db.insert(wallets).values({ userId, name: "Bills", category: "bills" }).returning();
    const base = { userId, name: "Bills", destinationType: "wallet" as const, walletId: wallet!.id };
    await expectRejected(db.insert(splitRules).values({ ...base, method: "fixed", amountKobo: 100n, priority: 11 }), /split_rules_priority_range/);
    await expectRejected(db.insert(splitRules).values({ ...base, method: "fixed", amountKobo: 100n, percentBps: 500, priority: 1 }), /split_rules_one_allocation/);
    await expectRejected(db.insert(splitRules).values({ ...base, method: "percentage", percentBps: 10_001, priority: 1 }), /split_rules_one_allocation/);
  });
});

/** A user with one paid salary, a wallet rule and a beneficiary rule, as the split would leave them. */
async function seedSplit(reference: string) {
  const userId = await createUser();
  const account = await createSalaryAccount(userId);
  const payment = await createSalaryPayment(userId, account.id, reference);
  const [wallet] = await db.insert(wallets).values({ userId, name: "Savings", category: "savings" }).returning();
  const [beneficiary] = await db
    .insert(beneficiaries)
    .values({ userId, name: "Mum", category: "family", bankCode: "058", bankName: "GTBank", accountNumber: "0123456789", accountName: "NGOZI OBI", provider: "paystack" })
    .returning();
  const [walletRule, mumRule] = await db
    .insert(splitRules)
    .values([
      { userId, name: "Save", destinationType: "wallet", walletId: wallet!.id, method: "fixed", amountKobo: parseNaira("200,000"), priority: 1, status: "active" },
      { userId, name: "Mum", destinationType: "beneficiary", beneficiaryId: beneficiary!.id, method: "fixed", amountKobo: parseNaira("100,000"), priority: 2, status: "active" },
    ])
    .returning();
  const [execution] = await db
    .insert(splitExecutions)
    .values({
      ...executionValues(userId, payment.id, "automatic"),
      totalAllocatedKobo: parseNaira("300,000"),
      totalToWalletsKobo: parseNaira("200,000"),
      totalToBeneficiariesKobo: parseNaira("100,000"),
      remainderKobo: parseNaira("300,000"),
    })
    .returning();
  type AllocationExtra = Pick<typeof splitAllocations.$inferInsert, "ruleName" | "destinationType" | "destinationName" | "status" | "walletId" | "beneficiaryId">;
  const allocation = (position: number, ruleId: string, extra: AllocationExtra, amount: bigint, available: bigint) => ({
    executionId: execution!.id,
    userId,
    position,
    ruleId,
    method: "fixed" as const,
    amountKobo: amount,
    priority: position,
    requestedKobo: amount,
    availableKobo: available,
    allocatedKobo: amount,
    ...extra,
  });
  const [walletAllocation, mumAllocation] = await db
    .insert(splitAllocations)
    .values([
      allocation(1, walletRule!.id, { ruleName: "Save", destinationType: "wallet", walletId: wallet!.id, destinationName: "Savings", status: "successful" }, parseNaira("200,000"), parseNaira("600,000")),
      allocation(2, mumRule!.id, { ruleName: "Mum", destinationType: "beneficiary", beneficiaryId: beneficiary!.id, destinationName: "Mum", status: "pending" }, parseNaira("100,000"), parseNaira("400,000")),
    ])
    .returning();
  const [transfer] = await db
    .insert(transfers)
    .values({ userId, allocationId: mumAllocation!.id, beneficiaryId: beneficiary!.id, provider: "paystack", idempotencyKey: `ps_${mumAllocation!.id.replaceAll("-", "")}_1`, amountKobo: parseNaira("100,000") })
    .returning();
  return { userId, payment, wallet: wallet!, execution: execution!, walletAllocation: walletAllocation!, transfer: transfer! };
}

describe("ledger", () => {
  it("posts a split and derives every balance from postings", async () => {
    const { userId, payment, wallet, execution, walletAllocation, transfer } = await seedSplit("T-LEDGER-1");
    await postJournal(db, salaryReceivedJournal({ userId, provider: "paystack", providerReference: "T-LEDGER-1", salaryPaymentId: payment.id, amountKobo: parseNaira("600,000") }));
    await postJournal(db, walletAllocationJournal({ userId, walletId: wallet.id, splitExecutionId: execution.id, splitAllocationId: walletAllocation.id, amountKobo: parseNaira("200,000") }));
    await postJournal(db, transferInitiatedJournal({ userId, transferId: transfer.id, splitAllocationId: transfer.allocationId, amountKobo: parseNaira("100,000") }));

    const salary = accounts.salary(userId);
    const walletAccount = accounts.wallet(userId, wallet.id);
    const clearing = accounts.transferClearing(userId);
    const balances = await getBalances(db, [salary, walletAccount, clearing]);
    expect(balances.get(salary.code)).toBe(parseNaira("300,000"));
    expect(balances.get(walletAccount.code)).toBe(parseNaira("200,000"));
    // The pending transfer is held apart, so the salary balance is only what is free to allocate.
    expect(balances.get(clearing.code)).toBe(parseNaira("100,000"));

    // Every journal links back to its source (FR-28 traceability).
    const rows = await db.select({ kind: journals.kind, salaryPaymentId: journals.salaryPaymentId, transferId: journals.transferId }).from(journals).where(eq(journals.userId, userId));
    expect(rows.map((r) => r.kind).sort()).toEqual(["salary_received", "transfer_initiated", "wallet_allocation"]);
    expect(rows.find((r) => r.kind === "transfer_initiated")?.transferId).toBe(transfer.id);
  });

  it("matches debits and credits across the whole ledger", async () => {
    const result = await client.query<{ debits: string; credits: string }>(`
      select coalesce(sum(amount_kobo) filter (where direction = 'debit'), 0)::text as debits,
             coalesce(sum(amount_kobo) filter (where direction = 'credit'), 0)::text as credits
        from ledger_postings`);
    expect(result.rows[0]!.debits).toBe(result.rows[0]!.credits);
  });

  it("rejects a replayed movement with the same reference", async () => {
    const { userId, payment } = await seedSplit("T-LEDGER-2");
    const journal = salaryReceivedJournal({ userId, provider: "paystack", providerReference: "T-LEDGER-2", salaryPaymentId: payment.id, amountKobo: 100n });
    await postJournal(db, journal);
    await expectRejected(postJournal(db, journal), /journals_reference_key/);
    const balances = await getBalances(db, [accounts.salary(userId)]);
    expect(balances.get(accounts.salary(userId).code)).toBe(100n);
  });

  it("refuses to commit a journal that does not balance, even if written by hand", async () => {
    const { userId, payment } = await seedSplit("T-LEDGER-3");
    const salaryAccount = accounts.salary(userId);
    const settlement = accounts.providerSettlement("paystack");
    // Posting a valid journal first creates both ledger accounts.
    await postJournal(db, salaryReceivedJournal({ userId, provider: "paystack", providerReference: "T-LEDGER-3", salaryPaymentId: payment.id, amountKobo: 100n }));
    const ids = await client.query<{ id: string; code: string }>(`select id, code from ledger_accounts where code in ($1, $2)`, [salaryAccount.code, settlement.code]);
    const byCode = new Map(ids.rows.map((r) => [r.code, r.id]));

    const unbalanced = db.transaction(async (tx) => {
      const [journal] = await tx.insert(journals).values({ reference: "salary_received:manual:bad", kind: "salary_received", description: "Bad", userId }).returning();
      await tx.insert(ledgerPostings).values([
        { journalId: journal!.id, accountId: byCode.get(settlement.code)!, direction: "debit", amountKobo: 100n },
        { journalId: journal!.id, accountId: byCode.get(salaryAccount.code)!, direction: "credit", amountKobo: 99n },
      ]);
    });
    await expectRejected(unbalanced, /does not balance/);

    const empty = db.transaction(async (tx) => {
      await tx.insert(journals).values({ reference: "salary_received:manual:empty", kind: "salary_received", description: "No postings", userId });
    });
    await expectRejected(empty, /does not balance/);

    // Neither attempt left anything behind.
    const left = await db.select().from(journals).where(sql`${journals.reference} like 'salary_received:manual:%'`);
    expect(left).toEqual([]);
  });

  it("keeps journals and postings append-only", async () => {
    const { userId, payment } = await seedSplit("T-LEDGER-4");
    const { journalId } = await postJournal(
      db,
      salaryReceivedJournal({ userId, provider: "paystack", providerReference: "T-LEDGER-4", salaryPaymentId: payment.id, amountKobo: 500n }),
    );
    await expectRejected(db.update(ledgerPostings).set({ amountKobo: 1n }).where(eq(ledgerPostings.journalId, journalId)), /append-only/);
    await expectRejected(db.delete(ledgerPostings).where(eq(ledgerPostings.journalId, journalId)), /append-only/);
    await expectRejected(db.update(journals).set({ description: "Edited" }).where(eq(journals.id, journalId)), /append-only/);
    await expectRejected(db.delete(journals).where(eq(journals.id, journalId)), /append-only/);
    await expectRejected(client.exec("truncate ledger_postings"), /append-only/);
  });
});
