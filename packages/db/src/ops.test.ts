/**
 * Money operations end to end on a real Postgres (PGlite) with the real
 * migrations: salary webhook → ledger → split run → transfers → webhooks,
 * Run Now, the KYC gate and the duplicate guards. Providers are fakes that
 * implement the ports, so no network is used.
 */
import { PGlite } from "@electric-sql/pglite";
import {
  ledgerAccounts,
  parseNaira,
  type IdentityCheckResult,
  type LivenessCheckResult,
  type PaymentEvent,
  type PaymentProvider,
  type SecretBox,
  type TransferLookupResult,
  type TransferRequestResult,
  type VerificationProvider,
} from "@paysplit/core";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { fileURLToPath } from "node:url";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./client";
import { getBalances } from "./ledger-store";
import {
  activateRule,
  adminOverview,
  cancelAdminPayin,
  createAdminPayin,
  createRule,
  confirmRunNow,
  dispatchTransfers,
  getAdminSalaryHistory,
  getAdminUserPage,
  getExecution,
  getPayinTarget,
  getUserBalances,
  listAllocationActivity,
  listRecentSalaryPayments,
  listUsersForAdmin,
  OpError,
  pauseRule,
  previewRunNow,
  processPaymentEvent,
  reconcileTransfers,
  retryTransfer,
  submitIdentity,
  submitLiveness,
} from "./ops";
import * as schema from "./schema";

const { adminPayins, adminUsers, beneficiaries, profiles, salaryAccounts, salaryPayments, splitAllocations, splitExecutions, transfers, wallets, webhookEvents, ledgerPostings } =
  schema;

let client: PGlite;
let db: Db;

beforeAll(async () => {
  client = new PGlite();
  await client.exec(`
    create role anon nologin;
    create role authenticated nologin;
    create role service_role nologin;
    create schema auth;
    create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb not null default '{}'::jsonb);
  `);
  db = drizzle({ client, schema }) as unknown as Db;
  await migrate(db as never, { migrationsFolder: fileURLToPath(new URL("../migrations", import.meta.url)) });
}, 60_000);

// ── Fakes ──

type FakePayments = PaymentProvider & { sent: string[]; lookups: string[]; nextTransfer: (key: string) => TransferRequestResult; lookup: (key: string) => TransferLookupResult };

function fakePayments(): FakePayments {
  const fake: FakePayments = {
    name: "paystack",
    sent: [],
    lookups: [],
    nextTransfer: (key) => ({ outcome: "pending", transferCode: `TRF_${key.slice(-12)}`, note: null }),
    lookup: () => ({ found: false }),
    async provisionSalaryAccount() {
      return { status: "active", providerCustomerCode: `CUS_${crypto.randomUUID().slice(0, 8)}`, providerAccountId: "1", accountNumber: nextAccountNumber(), accountName: "PAYSPLIT/ADA OBI", bankName: "Test Bank", bankSlug: "test-bank" };
    },
    async listBanks() {
      return [{ name: "Zenith Bank", code: "057", slug: "zenith-bank" }];
    },
    async resolveAccount({ accountNumber }) {
      return { ok: true, accountName: "MAMA OBI", accountNumber };
    },
    async createRecipient() {
      return { ok: true, recipientCode: `RCP_${crypto.randomUUID().slice(0, 8)}` };
    },
    async transfer({ idempotencyKey }) {
      fake.sent.push(idempotencyKey);
      return fake.nextTransfer(idempotencyKey);
    },
    async getTransfer(key) {
      fake.lookups.push(key);
      return fake.lookup(key);
    },
    async createTestCheckout({ reference }) {
      return { ok: true, checkoutUrl: `https://checkout.paystack.com/${reference}`, reference };
    },
    handleWebhook() {
      throw new Error("not used");
    },
  };
  return fake;
}

const plainBox: SecretBox = { seal: (s) => `sealed:${s}`, open: (s) => s.replace(/^sealed:/, "") };

function fakeVerifier(identity: IdentityCheckResult, liveness: LivenessCheckResult): VerificationProvider & { seen: string[] } {
  const seen: string[] = [];
  return {
    name: "dojah",
    seen,
    async startKyc({ idNumber }) {
      seen.push(idNumber);
      return identity;
    },
    async submitLiveness({ idNumber }) {
      seen.push(idNumber);
      return liveness;
    },
  };
}

// ── Fixtures ──

let accountCounter = 9_930_000_000;
const nextAccountNumber = () => String(++accountCounter);
const NGN = (s: string) => parseNaira(s);

async function createUser(opts: { kyc?: "approved" | "not_started" } = {}) {
  const id = crypto.randomUUID();
  await client.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [
    id,
    `${id.slice(0, 8)}@example.com`,
    JSON.stringify({ first_name: "Ada", last_name: "Obi" }),
  ]);
  await db
    .update(profiles)
    .set({ country: "NG", phoneE164: "+2348012345678", profileCompletedAt: new Date(), kycStatus: opts.kyc ?? "approved" })
    .where(eq(profiles.id, id));
  const accountNumber = nextAccountNumber();
  const [account] = await db
    .insert(salaryAccounts)
    .values({ userId: id, provider: "paystack", status: "active", providerCustomerCode: `CUS_${id.slice(0, 8)}`, accountNumber, accountName: "PAYSPLIT/ADA OBI", bankName: "Test Bank", bankSlug: "test-bank" })
    .returning();
  return { userId: id, accountNumber, salaryAccountId: account!.id };
}

async function wallet(userId: string, name: string) {
  const [row] = await db.insert(wallets).values({ userId, name, category: "savings" }).returning();
  return row!.id;
}

async function beneficiary(userId: string, name: string) {
  const [row] = await db
    .insert(beneficiaries)
    .values({ userId, name, category: "family", bankCode: "057", bankName: "Zenith Bank", accountNumber: nextAccountNumber(), accountName: name.toUpperCase(), provider: "paystack", providerRecipientCode: `RCP_${crypto.randomUUID().slice(0, 8)}` })
    .returning();
  return row!.id;
}

async function rule(userId: string, input: { name: string; wallet?: string; beneficiary?: string; fixed?: string; percent?: number; priority: number }, activate = true) {
  const row = await createRule(db, userId, {
    name: input.name,
    destinationType: input.wallet ? "wallet" : "beneficiary",
    destinationId: (input.wallet ?? input.beneficiary)!,
    method: input.fixed ? "fixed" : "percentage",
    amountKobo: input.fixed ? NGN(input.fixed) : null,
    percentBps: input.percent ?? null,
    priority: input.priority,
  });
  if (activate) await activateRule(db, userId, row.id);
  return row.id;
}

/** The brief's example: ₦600,000 with 10%, ₦100,000 to mother, ₦50,000 to brother, save ₦200,000. */
async function briefUser(opts: { kyc?: "approved" | "not_started" } = {}) {
  const user = await createUser(opts);
  const invest = await wallet(user.userId, "Investments");
  const savings = await wallet(user.userId, "Savings");
  const mum = await beneficiary(user.userId, "Mum");
  const brother = await beneficiary(user.userId, "Brother");
  const activate = opts.kyc !== "not_started";
  await rule(user.userId, { name: "Invest 10%", wallet: invest, percent: 1_000, priority: 1 }, activate);
  await rule(user.userId, { name: "Mum", beneficiary: mum, fixed: "100,000", priority: 2 }, activate);
  await rule(user.userId, { name: "Brother", beneficiary: brother, fixed: "50,000", priority: 3 }, activate);
  await rule(user.userId, { name: "Save", wallet: savings, fixed: "200,000", priority: 4 }, activate);
  return { ...user, invest, savings, mum, brother };
}

let chargeId = 4_000_000_000;
function salaryEvent(accountNumber: string, amount = "600,000", overrides: Partial<Extract<PaymentEvent, { type: "salary.received" }>> = {}) {
  const id = ++chargeId;
  const event: Extract<PaymentEvent, { type: "salary.received" }> = {
    type: "salary.received",
    eventId: `charge.success:${id}`,
    providerReference: `ref_${id}`,
    providerTransactionId: String(id),
    amountKobo: NGN(amount),
    currency: "NGN",
    accountNumber,
    customerCode: null,
    paidAt: new Date("2026-12-14T09:00:00Z"),
    senderName: "DEMO BANK",
    senderBank: "Demo Bank",
    livemode: false,
    ...overrides,
  };
  return { event, providerEventType: "charge.success", payload: { event: "charge.success", data: { id } } };
}

const transferEvent = (type: "transfer.succeeded" | "transfer.failed" | "transfer.reversed", reference: string, id: number) => ({
  event: { type, eventId: `${type.replace("succeeded", "success")}:${id}`, reference, transferCode: `TRF_${id}`, reason: type === "transfer.succeeded" ? null : "Bank declined" } as PaymentEvent,
  providerEventType: type,
  payload: { id },
});

async function count(query: Promise<{ n: number }[]>) {
  return (await query)[0]?.n ?? 0;
}

async function trialBalance() {
  const [row] = await db
    .select({
      debits: sql<string>`coalesce(sum(${ledgerPostings.amountKobo}) filter (where ${ledgerPostings.direction} = 'debit'), 0)::text`,
      credits: sql<string>`coalesce(sum(${ledgerPostings.amountKobo}) filter (where ${ledgerPostings.direction} = 'credit'), 0)::text`,
    })
    .from(ledgerPostings);
  return row!;
}

async function expectOpError(promise: Promise<unknown>, code: OpError["code"]) {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(OpError);
  expect((error as OpError).code).toBe(code);
}

let payments: FakePayments;
beforeEach(() => {
  payments = fakePayments();
});

// ── Tests ──

describe("salary webhook → ledger → split (FR-18, FR-19, FR-27)", () => {
  it("splits the brief's ₦600,000 example once, with balances derived from the ledger", async () => {
    const u = await briefUser();
    const outcome = await processPaymentEvent(db, salaryEvent(u.accountNumber));
    expect(outcome.status).toBe("processed");
    expect(outcome.transferIds).toHaveLength(2);

    const run = await getExecution(db, outcome.executionId!, u.userId);
    expect(run?.execution.trigger).toBe("automatic");
    expect(run?.allocations.map((a) => [a.allocation.ruleName, a.allocation.allocatedKobo, a.allocation.status])).toEqual([
      ["Invest 10%", NGN("60,000"), "successful"],
      ["Mum", NGN("100,000"), "pending"],
      ["Brother", NGN("50,000"), "pending"],
      ["Save", NGN("200,000"), "successful"],
    ]);
    expect(run?.execution.remainderKobo).toBe(NGN("190,000"));
    expect(run?.execution.status).toBe("pending");

    // Pending transfers sit in clearing, so the salary balance is the free remainder.
    let balances = await getUserBalances(db, u.userId);
    expect(balances.salaryKobo).toBe(NGN("190,000"));
    expect(balances.inTransitKobo).toBe(NGN("150,000"));
    expect(balances.totalWalletsKobo).toBe(NGN("260,000"));

    payments.nextTransfer = (key) => ({ outcome: "success", transferCode: `TRF_${key.slice(-12)}` });
    await dispatchTransfers(db, payments, outcome.transferIds);
    balances = await getUserBalances(db, u.userId);
    expect(balances.inTransitKobo).toBe(0n);
    expect(balances.salaryKobo).toBe(NGN("190,000"));
    const settlement = ledgerAccounts.providerSettlement("paystack");
    expect((await getBalances(db, [settlement])).get(settlement.code)).toBeDefined();
    expect((await getExecution(db, outcome.executionId!))?.execution.status).toBe("successful");

    const tb = await trialBalance();
    expect(tb.debits).toBe(tb.credits);
  });

  it("lists the run's allocations as activity with categories and the latest transfer (FR-21, FR-22)", async () => {
    const u = await briefUser();
    const outcome = await processPaymentEvent(db, salaryEvent(u.accountNumber));
    const activity = await listAllocationActivity(db, u.userId);
    expect(activity.map((r) => [r.allocation.ruleName, r.allocation.destinationType, r.category, r.latestTransfer?.status ?? null])).toEqual([
      ["Invest 10%", "wallet", "savings", null],
      ["Mum", "beneficiary", "family", "pending"],
      ["Brother", "beneficiary", "family", "pending"],
      ["Save", "wallet", "savings", null],
    ]);
    expect(activity.every((r) => r.allocation.executionId === outcome.executionId)).toBe(true);
    // Scoped to the owner.
    const other = await createUser();
    expect(await listAllocationActivity(db, other.userId)).toEqual([]);
  });

  it("ignores the same webhook delivered twice: one payment, one run, one set of transfers", async () => {
    const u = await briefUser();
    const delivery = salaryEvent(u.accountNumber);
    const first = await processPaymentEvent(db, delivery);
    const second = await processPaymentEvent(db, delivery);
    expect(first.status).toBe("processed");
    expect(second).toMatchObject({ status: "duplicate", transferIds: [] });

    const n = (q: Promise<{ n: number }[]>) => count(q);
    expect(await n(db.select({ n: sql<number>`count(*)::int` }).from(salaryPayments).where(eq(salaryPayments.userId, u.userId)))).toBe(1);
    expect(await n(db.select({ n: sql<number>`count(*)::int` }).from(splitExecutions).where(eq(splitExecutions.userId, u.userId)))).toBe(1);
    expect(await n(db.select({ n: sql<number>`count(*)::int` }).from(transfers).where(eq(transfers.userId, u.userId)))).toBe(2);
    expect((await getUserBalances(db, u.userId)).salaryKobo).toBe(NGN("190,000"));
  });

  it("treats a second event for the same payment reference as a duplicate payment", async () => {
    const u = await briefUser();
    const first = salaryEvent(u.accountNumber);
    await processPaymentEvent(db, first);
    const again = salaryEvent(u.accountNumber, "600,000", { providerReference: first.event.providerReference, providerTransactionId: first.event.providerTransactionId });
    expect((await processPaymentEvent(db, again)).status).toBe("duplicate");
    expect((await getUserBalances(db, u.userId)).salaryKobo).toBe(NGN("190,000"));
  });

  it("does not auto-split a second salary in the same pay cycle; Run Now splits it once", async () => {
    const u = await briefUser();
    await processPaymentEvent(db, salaryEvent(u.accountNumber));
    const second = await processPaymentEvent(db, salaryEvent(u.accountNumber));
    expect(second.status).toBe("processed");
    expect(second.executionId).toBeDefined(); // points at the cycle's existing run
    expect(second.transferIds).toEqual([]);
    expect((await getUserBalances(db, u.userId)).salaryKobo).toBe(NGN("790,000"));

    const preview = await previewRunNow(db, u.userId);
    if (!preview.eligible) throw new Error(preview.message);
    expect(preview.payment.id).toBe(second.salaryPaymentId);
    expect(preview.plan.totalAllocatedKobo).toBe(NGN("410,000"));

    const result = await confirmRunNow(db, u.userId, { salaryPaymentId: preview.payment.id, planHash: preview.planHash });
    expect(result.ran).toBe(true);
    expect((await getUserBalances(db, u.userId)).salaryKobo).toBe(NGN("380,000"));

    await expectOpError(confirmRunNow(db, u.userId, { salaryPaymentId: preview.payment.id, planHash: preview.planHash }), "conflict");
    const after = await previewRunNow(db, u.userId);
    expect(after.eligible).toBe(false);
    expect(after.eligible === false && after.reason).toBe("nothing_to_split");
  });

  it("refuses Run Now when the plan changed after the preview", async () => {
    const u = await createUser();
    const w = await wallet(u.userId, "Rent");
    const r = await rule(u.userId, { name: "Rent", wallet: w, fixed: "100,000", priority: 1 });
    // Salary arrives before any automatic run can happen: pause, receive, resume.
    await pauseRule(db, u.userId, r);
    await processPaymentEvent(db, salaryEvent(u.accountNumber, "300,000"));
    await activateRule(db, u.userId, r);
    const preview = await previewRunNow(db, u.userId);
    if (!preview.eligible) throw new Error(preview.message);
    await pauseRule(db, u.userId, r);
    const w2 = await wallet(u.userId, "Food");
    await rule(u.userId, { name: "Food", wallet: w2, fixed: "50,000", priority: 1 });
    await expectOpError(confirmRunNow(db, u.userId, { salaryPaymentId: preview.payment.id, planHash: preview.planHash }), "plan_changed");
    expect(await count(db.select({ n: sql<number>`count(*)::int` }).from(splitExecutions).where(eq(splitExecutions.userId, u.userId)))).toBe(0);
  });

  it("records a rule that does not fit as Skipped with requested and available amounts", async () => {
    const u = await createUser();
    const w1 = await wallet(u.userId, "Rent");
    const w2 = await wallet(u.userId, "Car");
    await rule(u.userId, { name: "Rent", wallet: w1, fixed: "250,000", priority: 1 });
    await rule(u.userId, { name: "Car", wallet: w2, fixed: "100,000", priority: 2 });
    const outcome = await processPaymentEvent(db, salaryEvent(u.accountNumber, "300,000"));
    const run = await getExecution(db, outcome.executionId!);
    const car = run!.allocations[1]!.allocation;
    expect(car).toMatchObject({ status: "skipped", skipReason: "insufficient_funds", requestedKobo: NGN("100,000"), availableKobo: NGN("50,000"), allocatedKobo: 0n });
    expect(run!.execution.status).toBe("partially_completed");
    expect((await getUserBalances(db, u.userId)).salaryKobo).toBe(NGN("50,000"));
  });

  it("ignores a payment into an account PaySplit does not know", async () => {
    const outcome = await processPaymentEvent(db, salaryEvent("0000000001"));
    expect(outcome.status).toBe("ignored");
    expect(await count(db.select({ n: sql<number>`count(*)::int` }).from(webhookEvents).where(eq(webhookEvents.eventType, "charge.success")))).toBeGreaterThan(0);
  });
});

describe("KYC gate on the backend (FR-06)", () => {
  it("records salary for an unverified user but never splits it, and refuses activation", async () => {
    const u = await briefUser({ kyc: "not_started" });
    const outcome = await processPaymentEvent(db, salaryEvent(u.accountNumber));
    expect(outcome.status).toBe("processed");
    expect(outcome.detail).toContain("kyc_not_approved");
    expect(outcome.transferIds).toEqual([]);
    expect((await getUserBalances(db, u.userId)).salaryKobo).toBe(NGN("600,000"));

    const [draft] = await db.select().from(schema.splitRules).where(eq(schema.splitRules.userId, u.userId));
    await expectOpError(activateRule(db, u.userId, draft!.id), "kyc_required");
    expect((await previewRunNow(db, u.userId)).eligible).toBe(false);
  });

  it("refuses activating a percentage rule that takes active percentages over 100%", async () => {
    const u = await createUser();
    await rule(u.userId, { name: "A", wallet: await wallet(u.userId, "A"), percent: 6_000, priority: 1 });
    const b = await rule(u.userId, { name: "B", wallet: await wallet(u.userId, "B"), percent: 5_000, priority: 2 }, false);
    await expectOpError(activateRule(db, u.userId, b), "validation");
  });

  it("refuses a second rule for the same destination", async () => {
    const u = await createUser();
    const w = await wallet(u.userId, "Only");
    await rule(u.userId, { name: "One", wallet: w, fixed: "1,000", priority: 1 }, false);
    await expectOpError(rule(u.userId, { name: "Two", wallet: w, fixed: "2,000", priority: 2 }, false), "conflict");
  });
});

describe("transfers: idempotency, reconcile, failure and retry (FR-28)", () => {
  async function runWithOneTransfer() {
    const u = await createUser();
    const mum = await beneficiary(u.userId, "Mum");
    await rule(u.userId, { name: "Mum", beneficiary: mum, fixed: "100,000", priority: 1 });
    const outcome = await processPaymentEvent(db, salaryEvent(u.accountNumber, "300,000"));
    const [transfer] = await db.select().from(transfers).where(eq(transfers.userId, u.userId));
    return { u, outcome, transfer: transfer! };
  }

  it("reconciles an uncertain transfer before any resend and never sends a new key", async () => {
    const { u, transfer } = await runWithOneTransfer();
    payments.nextTransfer = () => ({ outcome: "uncertain", reason: "timed out" });
    await dispatchTransfers(db, payments, [transfer.id]);
    let [row] = await db.select().from(transfers).where(eq(transfers.id, transfer.id));
    expect(row!.status).toBe("retrying");

    // Paystack did receive it: the sweep finds it and settles without sending again.
    payments.lookup = () => ({ found: true, status: "success", transferCode: "TRF_found", reason: null });
    await db.update(transfers).set({ lastRequestedAt: new Date(Date.now() - 10 * 60_000) }).where(eq(transfers.id, transfer.id));
    await reconcileTransfers(db, payments);
    [row] = await db.select().from(transfers).where(eq(transfers.id, transfer.id));
    expect(row!.status).toBe("success");
    // The sweep also visits other tests' pending transfers; look at this one only.
    expect(payments.sent.filter((k) => k === transfer.idempotencyKey)).toHaveLength(1);
    expect(payments.lookups.filter((k) => k === transfer.idempotencyKey)).toHaveLength(1);
    expect(await count(db.select({ n: sql<number>`count(*)::int` }).from(transfers).where(eq(transfers.allocationId, transfer.allocationId)))).toBe(1);
    expect((await getUserBalances(db, u.userId)).inTransitKobo).toBe(0n);
  });

  it("resends with the same key when the provider has no record", async () => {
    const { transfer } = await runWithOneTransfer();
    payments.nextTransfer = () => ({ outcome: "uncertain", reason: "timed out" });
    await dispatchTransfers(db, payments, [transfer.id]);
    payments.nextTransfer = (key) => ({ outcome: "pending", transferCode: `TRF_${key.slice(-12)}`, note: null });
    await db.update(transfers).set({ lastRequestedAt: new Date(Date.now() - 10 * 60_000) }).where(eq(transfers.id, transfer.id));
    await reconcileTransfers(db, payments);
    expect(payments.sent.filter((k) => k === transfer.idempotencyKey)).toHaveLength(2);
    const [row] = await db.select().from(transfers).where(eq(transfers.id, transfer.id));
    expect(row).toMatchObject({ status: "pending", requestCount: 2 });
  });

  it("settles once even when the webhook and the API answer both arrive, or the webhook repeats", async () => {
    const { u, outcome, transfer } = await runWithOneTransfer();
    payments.nextTransfer = (key) => ({ outcome: "success", transferCode: `TRF_${key.slice(-12)}` });
    await dispatchTransfers(db, payments, outcome.transferIds);
    const hook = transferEvent("transfer.succeeded", transfer.idempotencyKey, 501);
    expect((await processPaymentEvent(db, hook)).status).toBe("ignored");
    expect((await processPaymentEvent(db, hook)).status).toBe("duplicate");
    const settled = await db.select().from(schema.journals).where(and(eq(schema.journals.transferId, transfer.id), eq(schema.journals.kind, "transfer_settled")));
    expect(settled).toHaveLength(1);
    expect((await getUserBalances(db, u.userId)).salaryKobo).toBe(NGN("200,000"));
  });

  it("returns the money on a failed transfer, then a retry uses a new key and settles", async () => {
    const { u, outcome, transfer } = await runWithOneTransfer();
    await dispatchTransfers(db, payments, outcome.transferIds); // pending at Paystack
    await processPaymentEvent(db, transferEvent("transfer.failed", transfer.idempotencyKey, 601));
    let balances = await getUserBalances(db, u.userId);
    expect(balances.salaryKobo).toBe(NGN("300,000"));
    expect(balances.inTransitKobo).toBe(0n);
    let run = await getExecution(db, outcome.executionId!);
    expect(run!.allocations[0]!.allocation.status).toBe("failed");
    expect(run!.execution.status).toBe("failed");

    // A pending transfer cannot be retried; a failed one can, once.
    const retry = await retryTransfer(db, u.userId, transfer.id);
    await expectOpError(retryTransfer(db, u.userId, transfer.id), "conflict");
    const [second] = await db.select().from(transfers).where(eq(transfers.id, retry.transferId));
    expect(second!.attempt).toBe(2);
    expect(second!.idempotencyKey).not.toBe(transfer.idempotencyKey);

    payments.nextTransfer = (key) => ({ outcome: "success", transferCode: `TRF_${key.slice(-12)}` });
    await dispatchTransfers(db, payments, [retry.transferId]);
    balances = await getUserBalances(db, u.userId);
    expect(balances.salaryKobo).toBe(NGN("200,000"));
    run = await getExecution(db, outcome.executionId!);
    expect(run!.execution.status).toBe("successful");
    expect(run!.allocations[0]!.transfers.map((t) => t.status)).toEqual(["failed", "success"]);
  });

  it("credits the salary account back when a settled transfer is reversed", async () => {
    const { u, outcome, transfer } = await runWithOneTransfer();
    payments.nextTransfer = (key) => ({ outcome: "success", transferCode: `TRF_${key.slice(-12)}` });
    await dispatchTransfers(db, payments, outcome.transferIds);
    await processPaymentEvent(db, transferEvent("transfer.reversed", transfer.idempotencyKey, 701));
    expect((await getUserBalances(db, u.userId)).salaryKobo).toBe(NGN("300,000"));
    const [row] = await db.select().from(transfers).where(eq(transfers.id, transfer.id));
    expect(row!.status).toBe("reversed");
  });

  it("refuses a retry before KYC approval", async () => {
    const { u, outcome, transfer } = await runWithOneTransfer();
    await dispatchTransfers(db, payments, outcome.transferIds);
    await processPaymentEvent(db, transferEvent("transfer.failed", transfer.idempotencyKey, 801));
    await db.update(profiles).set({ kycStatus: "reverification_required" }).where(eq(profiles.id, u.userId));
    await expectOpError(retryTransfer(db, u.userId, transfer.id), "kyc_required");
  });
});

describe("KYC flow (FR-04, FR-05)", () => {
  async function onboardingUser() {
    const id = crypto.randomUUID();
    await client.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, '{}')`, [id, `${id.slice(0, 8)}@example.com`]);
    await db.update(profiles).set({ country: "NG", phoneE164: "+2348012345678", profileCompletedAt: new Date() }).where(eq(profiles.id, id));
    return id;
  }
  const pass: LivenessCheckResult = { outcome: "passed", matchConfidenceBps: 9_981, livenessPassed: true, faceMatched: true, message: null };
  const fail: LivenessCheckResult = { outcome: "failed", matchConfidenceBps: 4_000, livenessPassed: true, faceMatched: false, message: "No match" };

  it("approves only after identity and liveness both pass, and stores the number sealed", async () => {
    const userId = await onboardingUser();
    const verifier = fakeVerifier({ outcome: "found", providerReference: "ref" }, fail);
    let state = await submitIdentity(db, verifier, plainBox, { userId, idType: "nin", idNumber: "70123456789" });
    expect(state).toMatchObject({ status: "in_progress", identityStatus: "passed", idMasked: "•••••••6789" });
    const [record] = await db.select().from(schema.kycVerifications).where(eq(schema.kycVerifications.userId, userId));
    expect(record!.idSealed).toBe("sealed:70123456789");

    state = await submitLiveness(db, verifier, plainBox, { userId, selfieBase64: "AAAA" });
    expect(state.status).toBe("action_required");

    const passing = fakeVerifier({ outcome: "found", providerReference: "ref" }, pass);
    state = await submitLiveness(db, passing, plainBox, { userId, selfieBase64: "AAAA" });
    expect(state.status).toBe("approved");
    expect(passing.seen).toEqual(["70123456789"]);
  });

  it("does not change the status when the provider is down", async () => {
    const userId = await onboardingUser();
    const down = fakeVerifier({ outcome: "error", message: "Dojah timed out" }, pass);
    await expectOpError(submitIdentity(db, down, plainBox, { userId, idType: "bvn", idNumber: "22222222222" }), "provider_error");
    const [profile] = await db.select().from(profiles).where(eq(profiles.id, userId));
    expect(profile!.kycStatus).toBe("not_started");
  });

  it("refuses liveness before the identity step", async () => {
    const userId = await onboardingUser();
    await expectOpError(submitLiveness(db, fakeVerifier({ outcome: "found", providerReference: null }, pass), plainBox, { userId, selfieBase64: "AAAA" }), "validation");
  });
});

describe("admin test pay-in (FR-32)", () => {
  it("links the next salary payment to the admin's request and shows its split", async () => {
    const u = await briefUser();
    const admin = await createUser();
    await db.insert(adminUsers).values({ userId: admin.userId });
    const payin = await createAdminPayin(db, admin.userId, { userId: u.userId, amountKobo: NGN("600,000") });
    expect(payin.status).toBe("awaiting_payment");
    const outcome = await processPaymentEvent(db, salaryEvent(u.accountNumber));
    const [linked] = await db.select().from(adminPayins).where(eq(adminPayins.id, payin.id));
    expect(linked).toMatchObject({ status: "received", salaryPaymentId: outcome.salaryPaymentId });
  });

  it("finds the displayed full name, partial names and email without expanding search wildcards", async () => {
    const employee = await createUser();
    await db.update(profiles).set({ firstName: "Ada   Jane", lastName: "Okoro" }).where(eq(profiles.id, employee.userId));
    for (const q of ["  ADA  jane   okoro  ", "Jane Oko", "Okoro", "Ada Jane"]) {
      expect((await listUsersForAdmin(db, q)).map((r) => r.id)).toEqual([employee.userId]);
    }
    const email = employee.userId.slice(0, 8) + "@example.com";
    expect((await listUsersForAdmin(db, email.toUpperCase()))[0]?.id).toBe(employee.userId);
    expect(await listUsersForAdmin(db, "Ada Jane Okoro", "unverified")).toHaveLength(0);
    expect(await listUsersForAdmin(db, "%")).toHaveLength(0);
    expect(await listUsersForAdmin(db, "_")).toHaveLength(0);
  });

  it("counts only employees waiting for review as pending while keeping both groups unverified", async () => {
    const before = await adminOverview(db);
    const fresh = await createUser({ kyc: "not_started" });
    const review = await createUser({ kyc: "not_started" });
    await db.update(profiles).set({ lastName: "ReviewCheck" }).where(eq(profiles.id, fresh.userId));
    await db.update(profiles).set({ lastName: "ReviewCheck", kycStatus: "pending_review" }).where(eq(profiles.id, review.userId));
    const after = await adminOverview(db);
    expect(after.unverifiedUsers - before.unverifiedUsers).toBe(2);
    expect(after.pendingReviewUsers - before.pendingReviewUsers).toBe(1);
    expect((await listUsersForAdmin(db, "ReviewCheck", "pending_review")).map((r) => r.id)).toEqual([review.userId]);
    expect(await listUsersForAdmin(db, "ReviewCheck", "unverified")).toHaveLength(2);
    expect(await listUsersForAdmin(db, "ReviewCheck", "verified")).toHaveLength(0);
  });

  it("reports salary totals, per-user amounts and recent payments from confirmed salary only (FR-30)", async () => {
    const before = await adminOverview(db);
    const u = await briefUser();
    const unverified = await createUser({ kyc: "not_started" });
    await db.update(profiles).set({ kycStatus: "pending_review" }).where(eq(profiles.id, unverified.userId));
    // Later than every other test's payment, so they are the two most recent.
    const first = await processPaymentEvent(db, salaryEvent(u.accountNumber, "600,000", { paidAt: new Date("2027-01-05T09:00:00Z") }));
    await processPaymentEvent(db, salaryEvent(u.accountNumber, "250,000", { paidAt: new Date("2027-01-06T09:00:00Z") }));

    const after = await adminOverview(db);
    expect(after.totalUsers - before.totalUsers).toBe(2);
    expect(after.verifiedUsers - before.verifiedUsers).toBe(1);
    expect(after.pendingReviewUsers - before.pendingReviewUsers).toBe(1);
    expect(after.paidUsers - before.paidUsers).toBe(1);
    expect(after.totalConfirmedSalaryKobo - before.totalConfirmedSalaryKobo).toBe(NGN("850,000"));

    const all = await listUsersForAdmin(db);
    const row = all.find((r) => r.id === u.userId)!;
    expect(row).toMatchObject({ totalPaidKobo: NGN("850,000"), lastSalaryKobo: NGN("250,000"), eligible: true, bankName: "Test Bank", country: "NG" });
    expect(all.find((r) => r.id === unverified.userId)).toMatchObject({ totalPaidKobo: 0n, lastSalaryKobo: null, eligible: false });
    expect((await listUsersForAdmin(db, undefined, "verified")).some((r) => r.id === unverified.userId)).toBe(false);
    expect((await listUsersForAdmin(db, undefined, "unverified")).map((r) => r.id)).toContain(unverified.userId);

    const recent = await listRecentSalaryPayments(db, 2);
    expect(first.executionId).toBeDefined();
    expect(recent.map((r) => r.executionId)).toEqual([null, first.executionId]);
    expect(recent.map((r) => [r.user.id, r.payment.amountKobo])).toEqual([
      [u.userId, NGN("250,000")],
      [u.userId, NGN("600,000")],
    ]);
  });

  it("keeps an older split accessible across pages and counts all confirmed salary once", async () => {
    const u = await briefUser();
    const other = await createUser();
    const first = await processPaymentEvent(db, salaryEvent(u.accountNumber));
    const paidAt = new Date("2026-12-15T09:00:00Z");
    await db.insert(salaryPayments).values(Array.from({ length: 50 }, (_, i) => ({
      userId: u.userId,
      salaryAccountId: u.salaryAccountId,
      provider: "paystack" as const,
      providerReference: `history-${u.userId}-${i}`,
      amountKobo: NGN("1.01"),
      payCycle: "2026-12",
      paidAt,
      status: i === 0 ? "reversed" as const : "confirmed" as const,
    })));

    const newest = await getAdminSalaryHistory(db, u.userId);
    const older = await getAdminSalaryHistory(db, u.userId, 2);
    expect(newest.rows).toHaveLength(50);
    expect(newest.rows.every((row) => row.execution === null)).toBe(true);
    expect(older.rows).toHaveLength(1);
    for (const page of [newest, older]) {
      expect(page).toMatchObject({ pages: 2, confirmedCount: 50, receivedKobo: NGN("600,049.49") });
    }
    const runId = older.rows[0]!.execution!.id;
    expect(runId).toBe(first.executionId);
    expect((await getExecution(db, runId, u.userId))?.allocations).toHaveLength(4);
    expect(await getExecution(db, runId, other.userId)).toBeNull();
    expect((await getAdminSalaryHistory(db, other.userId)).rows).toHaveLength(0);
  });

  /** The brief's user, but Paystack refused the dedicated account (an unregistered test business). */
  async function userWithoutDedicatedAccount() {
    const u = await briefUser();
    await db
      .update(salaryAccounts)
      .set({ status: "failed", accountNumber: null, accountName: null, bankName: null, bankSlug: null, failureReason: "Dedicated NUBAN is not available for your business" })
      .where(eq(salaryAccounts.userId, u.userId));
    const [account] = await db.select().from(salaryAccounts).where(eq(salaryAccounts.userId, u.userId));
    return { ...u, customerCode: account!.providerCustomerCode! };
  }

  const checkoutSalary = (customerCode: string, amount = "600,000", overrides: Partial<Extract<PaymentEvent, { type: "salary.received" }>> = {}) =>
    salaryEvent("", amount, { accountNumber: null, customerCode, senderName: "Paystack test checkout", source: "test_checkout", ...overrides });

  it("falls back to a Paystack test checkout when Paystack refused the dedicated account, and splits it the same way", async () => {
    const u = await userWithoutDedicatedAccount();
    const admin = await createUser();
    await db.insert(adminUsers).values({ userId: admin.userId });

    const target = await getPayinTarget(db, u.userId);
    expect(target).toMatchObject({ route: "test_checkout", eligible: true });
    expect((await listUsersForAdmin(db)).find((r) => r.id === u.userId)).toMatchObject({ eligible: true, payinRoute: "test_checkout" });

    const payin = await createAdminPayin(db, admin.userId, { userId: u.userId, amountKobo: NGN("600,000") });
    const outcome = await processPaymentEvent(
      db,
      checkoutSalary(u.customerCode, "600,000", {
        providerReference: "paysplit-payin-" + payin.id,
      }),
    );
    expect(outcome.status).toBe("processed");
    expect(outcome.executionId).toBeDefined();
    expect(outcome.transferIds).toHaveLength(2);
    const [linked] = await db.select().from(adminPayins).where(eq(adminPayins.id, payin.id));
    expect(linked).toMatchObject({ status: "received", salaryPaymentId: outcome.salaryPaymentId });
    const run = await getExecution(db, outcome.executionId!, u.userId);
    expect(run?.execution.totalAllocatedKobo).toBe(NGN("410,000"));
  });


  it("cancels an awaiting pay-in and records the administrator", async () => {
    const u = await userWithoutDedicatedAccount();
    const admin = await createUser();
    await db.insert(adminUsers).values({ userId: admin.userId });

    const payin = await createAdminPayin(db, admin.userId, {
      userId: u.userId,
      amountKobo: NGN("600,000"),
    });

    const cancelled = await cancelAdminPayin(
      db, admin.userId, payin.id,
    );

    expect(cancelled.status).toBe("cancelled");
    expect(cancelled.cancelledAt).toBeInstanceOf(Date);
    expect(cancelled.salaryPaymentId).toBeNull();

    const events = await db
      .select()
      .from(schema.auditEvents)
      .where(eq(schema.auditEvents.subjectId, payin.id));

    expect(events).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          actorType: "admin",
          actorId: admin.userId,
          action: "admin.payin_cancelled",
        }),
      ]),
    );
  });

  it("rejects a second cancellation", async () => {
    const u = await userWithoutDedicatedAccount();
    const admin = await createUser();
    await db.insert(adminUsers).values({ userId: admin.userId });

    const payin = await createAdminPayin(db, admin.userId, {
      userId: u.userId,
      amountKobo: NGN("600,000"),
    });

    await cancelAdminPayin(db, admin.userId, payin.id);

    await expectOpError(
      cancelAdminPayin(db, admin.userId, payin.id),
      "conflict",
    );
  });

  it("refuses to cancel a received salary", async () => {
    const u = await userWithoutDedicatedAccount();
    const admin = await createUser();
    await db.insert(adminUsers).values({ userId: admin.userId });

    const payin = await createAdminPayin(db, admin.userId, {
      userId: u.userId,
      amountKobo: NGN("600,000"),
    });

    const outcome = await processPaymentEvent(
      db,
      checkoutSalary(u.customerCode, "600,000", {
        providerReference: "paysplit-payin-" + payin.id,
      }),
    );

    expect(outcome.status).toBe("processed");

    await expectOpError(
      cancelAdminPayin(db, admin.userId, payin.id),
      "conflict",
    );
  });

  it("ignores a cancelled checkout even when a new request exists", async () => {
    const u = await userWithoutDedicatedAccount();
    const admin = await createUser();
    await db.insert(adminUsers).values({ userId: admin.userId });

    const input = {
      userId: u.userId,
      amountKobo: NGN("600,000"),
    };

    const old = await createAdminPayin(db, admin.userId, input);
    await cancelAdminPayin(db, admin.userId, old.id);

    const current = await createAdminPayin(db, admin.userId, input);

    const outcome = await processPaymentEvent(
      db,
      checkoutSalary(u.customerCode, "600,000", {
        providerReference: "paysplit-payin-" + old.id,
      }),
    );

    expect(outcome.status).toBe("ignored");

    const [pending] = await db
      .select()
      .from(adminPayins)
      .where(eq(adminPayins.id, current.id));

    expect(pending?.status).toBe("awaiting_payment");

    const payments = await db
      .select()
      .from(salaryPayments)
      .where(eq(salaryPayments.userId, u.userId));

    expect(payments).toHaveLength(0);
  });

  it("ignores a checkout payment that no admin asked for", async () => {
    const u = await userWithoutDedicatedAccount();
    const outcome = await processPaymentEvent(db, checkoutSalary(u.customerCode));
    expect(outcome.status).toBe("ignored");
    expect(await count(db.select({ n: sql<number>`count(*)::int` }).from(salaryPayments).where(eq(salaryPayments.userId, u.userId)))).toBe(0);
  });

  it("never treats a live payment as a test checkout salary", async () => {
    const u = await userWithoutDedicatedAccount();
    const admin = await createUser();
    await db.insert(adminUsers).values({ userId: admin.userId });
    await createAdminPayin(db, admin.userId, { userId: u.userId, amountKobo: NGN("600,000") });
    const outcome = await processPaymentEvent(db, checkoutSalary(u.customerCode, "600,000", { livemode: true }));
    expect(outcome.status).toBe("ignored");
  });

  it("refuses a pay-in for an unverified user", async () => {
    const u = await createUser({ kyc: "not_started" });
    const admin = await createUser();
    await db.insert(adminUsers).values({ userId: admin.userId });
    await expectOpError(createAdminPayin(db, admin.userId, { userId: u.userId, amountKobo: NGN("1,000") }), "validation");
  });
});

describe("audit log", () => {
  it("is append-only", async () => {
    await expect(db.execute(sql`update audit_events set action = 'x'`)).rejects.toThrow();
    await expect(db.execute(sql`delete from audit_events`)).rejects.toThrow();
  });

  it("never records a full identity or account number", async () => {
    const rows = await db.execute(sql`select details::text as d from audit_events`);
    const text = JSON.stringify(rows);
    expect(text).not.toContain("70123456789");
    void splitAllocations;
  });
});

it("keeps all matching employees reachable after the first 100 and clamps invalid page numbers", async () => {
  await client.exec(`
    insert into auth.users (id, email, raw_user_meta_data)
    select gen_random_uuid(), 'directory-' || n || '@example.com',
      '{"first_name":"Directory","last_name":"Example"}'::jsonb
    from generate_series(1, 101) as n
  `);
  const first = await getAdminUserPage(db, "Directory Example", "unverified", -1);
  const last = await getAdminUserPage(db, "Directory Example", "unverified", 999);
  expect(first).toMatchObject({ total: 101, page: 1, pages: 11 });
  expect(first.rows).toHaveLength(10);
  expect(last.page).toBe(11);
  expect(last.rows).toHaveLength(1);
  expect(first.rows.map((r) => r.id)).not.toContain(last.rows[0]!.id);
  expect((await getAdminUserPage(db, "Directory Example", "pending_review")).total).toBe(0);
});
