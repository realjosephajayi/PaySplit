/**
 * PaySplit database schema (Supabase Postgres, Drizzle).
 *
 * Money: every amount is a `bigint` of kobo, read into JS as a bigint. There is
 * no float or numeric money column anywhere.
 *
 * Idempotency lives in unique constraints, so a retry or a race fails in the
 * database instead of paying twice (FR-07, FR-18, FR-28):
 *   salary_payments   one row per provider payment reference
 *   split_executions  one run per salary payment, one automatic run per pay cycle
 *   transfers         one row per idempotency key; one live transfer per allocation
 *   webhook_events    one row per provider event id
 *   journals          one journal per movement reference
 *
 * The ledger tables are append-only and every journal must balance. Triggers
 * in migrations/0001_ledger_guards.sql enforce both.
 *
 * Row-level security is on for every table and no policy is granted, so the
 * Supabase Data API (publishable key) can read nothing. The app reads and
 * writes through its own server, which checks the signed-in user first.
 *
 * Shaped for Paystack test mode: a dedicated virtual account per user, salary
 * arriving as a `charge.success` webhook, and transfers to saved recipients.
 */
import type { AccountPurpose, AccountType, Direction, JournalKind, KycIdType } from "@paysplit/core";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  char,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { authUsers } from "drizzle-orm/supabase";

// ── Shared column helpers ──

const kobo = (name: string) => bigint(name, { mode: "bigint" });
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());
const naira = () => char("currency", { length: 3 }).notNull().default("NGN");

// ── Enums ──

/** PRD §4 onboarding statuses (FR-05). */
export const kycStatus = pgEnum("kyc_status", [
  "not_started",
  "in_progress",
  "pending_review",
  "action_required",
  "approved",
  "rejected",
  "reverification_required",
]);
export const paymentProvider = pgEnum("payment_provider", ["paystack"]);
export const webhookSource = pgEnum("webhook_source", ["paystack", "dojah"]);
export const salaryAccountStatus = pgEnum("salary_account_status", ["pending", "active", "failed", "deactivated"]);
export const walletCategory = pgEnum("wallet_category", [
  "savings",
  "emergency",
  "rent",
  "bills",
  "education",
  "travel",
  "investment",
  "other",
]);
export const beneficiaryCategory = pgEnum("beneficiary_category", [
  "family",
  "personal",
  "rent",
  "utilities",
  "education",
  "bills",
  "other",
]);
export const destinationType = pgEnum("destination_type", ["wallet", "beneficiary"]);
export const allocationMethod = pgEnum("allocation_method", ["fixed", "percentage"]);
export const ruleStatus = pgEnum("rule_status", ["draft", "active", "paused"]);
export const salaryPaymentStatus = pgEnum("salary_payment_status", ["confirmed", "reversed"]);
export const splitTrigger = pgEnum("split_trigger", ["automatic", "manual"]);
export const executionStatus = pgEnum("execution_status", ["pending", "successful", "partially_completed", "failed"]);
export const allocationStatus = pgEnum("allocation_status", ["pending", "successful", "failed", "skipped"]);
export const skipReason = pgEnum("skip_reason", ["insufficient_funds", "zero_amount"]);
/** Normalised transfer statuses (Scope, Appendix B), plus reversed for refunds after success. */
export const transferStatus = pgEnum("transfer_status", ["pending", "retrying", "success", "failed", "reversed"]);
export const accountType = pgEnum("account_type", ["asset", "liability"] as const satisfies readonly AccountType[]);
export const accountPurpose = pgEnum("account_purpose", [
  "provider_settlement",
  "user_salary",
  "user_wallet",
  "transfer_clearing",
] as const satisfies readonly AccountPurpose[]);
export const journalKind = pgEnum("journal_kind", [
  "salary_received",
  "wallet_allocation",
  "transfer_initiated",
  "transfer_settled",
  "transfer_failed",
  "transfer_reversed",
  "wallet_to_salary",
] as const satisfies readonly JournalKind[]);
export const postingDirection = pgEnum("posting_direction", ["debit", "credit"] as const satisfies readonly Direction[]);
export const kycProvider = pgEnum("kyc_provider", ["dojah"]);
export const kycIdType = pgEnum("kyc_id_type", ["bvn", "nin"] as const satisfies readonly KycIdType[]);
export const kycCheckStatus = pgEnum("kyc_check_status", ["not_started", "passed", "failed"]);
export const adminPayinStatus = pgEnum("admin_payin_status", ["awaiting_payment", "received", "cancelled"]);
export const auditActor = pgEnum("audit_actor", ["user", "admin", "system", "provider"]);

// ── Users (FR-01 to FR-03, FR-05) ──

/** One row per Supabase Auth user, created by a trigger on auth.users at sign-up. */
export const profiles = pgTable(
  "profiles",
  {
    id: uuid("id")
      .primaryKey()
      .references(() => authUsers.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    firstName: varchar("first_name", { length: 60 }).notNull(),
    lastName: varchar("last_name", { length: 60 }).notNull(),
    /** ISO 3166-1 alpha-2, for example NG. */
    country: char("country", { length: 2 }),
    /** E.164, for example +2348012345678. */
    phoneE164: varchar("phone_e164", { length: 16 }),
    profileCompletedAt: timestamp("profile_completed_at", { withTimezone: true }),
    kycStatus: kycStatus("kyc_status").notNull().default("not_started"),
    /** Day of the month salary usually arrives (FR-08). Informational only: it never triggers a split. */
    expectedSalaryDay: smallint("expected_salary_day"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check("profiles_country_iso2", sql`${t.country} ~ '^[A-Z]{2}$'`),
    check("profiles_phone_e164", sql`${t.phoneE164} ~ '^\\+[1-9][0-9]{6,14}$'`),
    check(
      "profiles_completed_needs_fields",
      sql`${t.profileCompletedAt} IS NULL OR (${t.country} IS NOT NULL AND ${t.phoneE164} IS NOT NULL)`,
    ),
    check("profiles_salary_day", sql`${t.expectedSalaryDay} BETWEEN 1 AND 31`),
  ],
).enableRLS();

// ── Identity verification (FR-04, FR-05) ──

/**
 * One row per user, updated as the checks run. The identity number is stored
 * sealed (AES-256-GCM, key in KYC_ENCRYPTION_KEY) because the liveness step
 * needs it again; only the last four digits are ever shown. The overall status
 * lives on profiles.kyc_status, which every money action checks.
 */
export const kycVerifications = pgTable(
  "kyc_verifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "restrict" }),
    provider: kycProvider("provider").notNull(),
    idType: kycIdType("id_type").notNull(),
    idLast4: char("id_last4", { length: 4 }).notNull(),
    idSealed: text("id_sealed").notNull(),
    identityStatus: kycCheckStatus("identity_status").notNull().default("not_started"),
    identityReference: text("identity_reference"),
    identityCheckedAt: timestamp("identity_checked_at", { withTimezone: true }),
    livenessStatus: kycCheckStatus("liveness_status").notNull().default("not_started"),
    livenessAttempts: smallint("liveness_attempts").notNull().default(0),
    /** Face match confidence in basis points (99.81% = 9,981). */
    matchConfidenceBps: integer("match_confidence_bps"),
    livenessCheckedAt: timestamp("liveness_checked_at", { withTimezone: true }),
    /** The last check's message for the user. Never contains identity data. */
    lastMessage: text("last_message"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("kyc_verifications_user_key").on(t.userId),
    check("kyc_verifications_last4", sql`${t.idLast4} ~ '^[0-9]{4}$'`),
    check("kyc_verifications_attempts", sql`${t.livenessAttempts} >= 0`),
    check("kyc_verifications_approved_needs_checks", sql`${t.approvedAt} IS NULL OR (${t.identityStatus} = 'passed' AND ${t.livenessStatus} = 'passed')`),
  ],
).enableRLS();

// ── Admins (FR-29) ──

/** Who may use /admin. Rows are added by hand in SQL; a customer account can never add itself. */
export const adminUsers = pgTable("admin_users", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => profiles.id, { onDelete: "restrict" }),
  createdAt: createdAt(),
}).enableRLS();

// ── Salary collection account (FR-07): a Paystack dedicated virtual account ──

export const salaryAccounts = pgTable(
  "salary_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "restrict" }),
    provider: paymentProvider("provider").notNull(),
    status: salaryAccountStatus("status").notNull().default("pending"),
    /** Paystack customer code (CUS_…). */
    providerCustomerCode: text("provider_customer_code"),
    /** Paystack dedicated account id. */
    providerAccountId: text("provider_account_id"),
    accountNumber: varchar("account_number", { length: 10 }),
    accountName: text("account_name"),
    bankName: text("bank_name"),
    /** Paystack bank slug, for example test-bank or wema-bank. */
    bankSlug: text("bank_slug"),
    failureReason: text("failure_reason"),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("salary_accounts_user_key").on(t.userId),
    unique("salary_accounts_id_user_key").on(t.id, t.userId),
    unique("salary_accounts_provider_account_number_key").on(t.provider, t.accountNumber),
    unique("salary_accounts_provider_account_id_key").on(t.provider, t.providerAccountId),
    unique("salary_accounts_provider_customer_key").on(t.provider, t.providerCustomerCode),
    check("salary_accounts_account_number_nuban", sql`${t.accountNumber} ~ '^[0-9]{10}$'`),
    check(
      "salary_accounts_active_has_details",
      sql`${t.status} <> 'active' OR (${t.accountNumber} IS NOT NULL AND ${t.accountName} IS NOT NULL AND ${t.bankName} IS NOT NULL)`,
    ),
  ],
).enableRLS();

// ── Destinations (FR-09, FR-12) ──

export const wallets = pgTable(
  "wallets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 60 }).notNull(),
    category: walletCategory("category").notNull(),
    /** Optional, informational target (§9.3). It never locks funds. */
    targetKobo: kobo("target_kobo"),
    description: varchar("description", { length: 280 }),
    /** UI-only accent colour from the Figma wallet modal. */
    accentColor: char("accent_color", { length: 7 }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("wallets_id_user_key").on(t.id, t.userId),
    index("wallets_user_idx").on(t.userId),
    check("wallets_target_positive", sql`${t.targetKobo} > 0`),
    check("wallets_accent_hex", sql`${t.accentColor} ~ '^#[0-9A-Fa-f]{6}$'`),
  ],
).enableRLS();

export const beneficiaries = pgTable(
  "beneficiaries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 60 }).notNull(),
    category: beneficiaryCategory("category").notNull(),
    bankCode: varchar("bank_code", { length: 10 }).notNull(),
    bankName: text("bank_name").notNull(),
    /** Full NUBAN, needed to create the Paystack recipient. Masked in every API response. */
    accountNumber: char("account_number", { length: 10 }).notNull(),
    /** Name returned by the provider's account lookup. */
    accountName: text("account_name").notNull(),
    narration: varchar("narration", { length: 100 }),
    provider: paymentProvider("provider").notNull(),
    /** Paystack transfer recipient code (RCP_…). */
    providerRecipientCode: text("provider_recipient_code"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("beneficiaries_id_user_key").on(t.id, t.userId),
    unique("beneficiaries_provider_recipient_key").on(t.provider, t.providerRecipientCode),
    uniqueIndex("beneficiaries_user_account_key")
      .on(t.userId, t.bankCode, t.accountNumber)
      .where(sql`${t.archivedAt} IS NULL`),
    check("beneficiaries_account_number_nuban", sql`${t.accountNumber} ~ '^[0-9]{10}$'`),
  ],
).enableRLS();

// ── Split rules (FR-14 to FR-17) ──

export const splitRules = pgTable(
  "split_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 60 }).notNull(),
    destinationType: destinationType("destination_type").notNull(),
    walletId: uuid("wallet_id"),
    beneficiaryId: uuid("beneficiary_id"),
    method: allocationMethod("method").notNull(),
    amountKobo: kobo("amount_kobo"),
    /** Basis points: 1% = 100, 100% = 10,000. */
    percentBps: integer("percent_bps"),
    /** 1 runs first, 10 runs last; ties go to the earlier created_at. */
    priority: smallint("priority").notNull(),
    status: ruleStatus("status").notNull().default("draft"),
    activatedAt: timestamp("activated_at", { withTimezone: true }),
    /** Soft delete keeps execution history intact (FR-17, FR-20). */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    // The destination must belong to the same user as the rule (FR-26).
    foreignKey({ name: "split_rules_wallet_owner_fk", columns: [t.walletId, t.userId], foreignColumns: [wallets.id, wallets.userId] }),
    foreignKey({
      name: "split_rules_beneficiary_owner_fk",
      columns: [t.beneficiaryId, t.userId],
      foreignColumns: [beneficiaries.id, beneficiaries.userId],
    }),
    // One rule per destination (FR-14, §9.2).
    uniqueIndex("split_rules_one_per_wallet").on(t.walletId).where(sql`${t.deletedAt} IS NULL AND ${t.walletId} IS NOT NULL`),
    uniqueIndex("split_rules_one_per_beneficiary")
      .on(t.beneficiaryId)
      .where(sql`${t.deletedAt} IS NULL AND ${t.beneficiaryId} IS NOT NULL`),
    index("split_rules_user_status_idx").on(t.userId, t.status),
    check("split_rules_priority_range", sql`${t.priority} BETWEEN 1 AND 10`),
    check(
      "split_rules_one_destination",
      sql`(${t.destinationType} = 'wallet' AND ${t.walletId} IS NOT NULL AND ${t.beneficiaryId} IS NULL)
       OR (${t.destinationType} = 'beneficiary' AND ${t.beneficiaryId} IS NOT NULL AND ${t.walletId} IS NULL)`,
    ),
    check(
      "split_rules_one_allocation",
      sql`(${t.method} = 'fixed' AND ${t.amountKobo} > 0 AND ${t.percentBps} IS NULL)
       OR (${t.method} = 'percentage' AND ${t.percentBps} BETWEEN 1 AND 10000 AND ${t.amountKobo} IS NULL)`,
    ),
  ],
).enableRLS();

// ── Salary in (FR-07, FR-28): one row per Paystack charge.success ──

export const salaryPayments = pgTable(
  "salary_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    salaryAccountId: uuid("salary_account_id").notNull(),
    provider: paymentProvider("provider").notNull(),
    /** Paystack transaction reference from charge.success. */
    providerReference: text("provider_reference").notNull(),
    /** Paystack transaction id from charge.success. */
    providerTransactionId: text("provider_transaction_id"),
    amountKobo: kobo("amount_kobo").notNull(),
    currency: naira(),
    /** Lagos calendar month the payment landed in, YYYY-MM. */
    payCycle: char("pay_cycle", { length: 7 }).notNull(),
    status: salaryPaymentStatus("status").notNull().default("confirmed"),
    /** False for Paystack test mode. Test pay-ins are never shown as live salary (FR-32). */
    livemode: boolean("livemode").notNull().default(false),
    senderName: text("sender_name"),
    senderBank: text("sender_bank"),
    paidAt: timestamp("paid_at", { withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: "salary_payments_account_owner_fk",
      columns: [t.salaryAccountId, t.userId],
      foreignColumns: [salaryAccounts.id, salaryAccounts.userId],
    }),
    unique("salary_payments_provider_reference_key").on(t.provider, t.providerReference),
    unique("salary_payments_provider_transaction_key").on(t.provider, t.providerTransactionId),
    index("salary_payments_user_paid_idx").on(t.userId, t.paidAt),
    check("salary_payments_amount_positive", sql`${t.amountKobo} > 0`),
    check("salary_payments_currency_ngn", sql`${t.currency} = 'NGN'`),
    check("salary_payments_pay_cycle_format", sql`${t.payCycle} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
  ],
).enableRLS();

// ── Split runs (FR-18 to FR-20) ──

export const splitExecutions = pgTable(
  "split_executions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "restrict" }),
    salaryPaymentId: uuid("salary_payment_id")
      .notNull()
      .references(() => salaryPayments.id, { onDelete: "restrict" }),
    trigger: splitTrigger("trigger").notNull(),
    reference: text("reference").notNull(),
    payCycle: char("pay_cycle", { length: 7 }).notNull(),
    baseKobo: kobo("base_kobo").notNull(),
    availableKobo: kobo("available_kobo").notNull(),
    totalAllocatedKobo: kobo("total_allocated_kobo").notNull(),
    totalToWalletsKobo: kobo("total_to_wallets_kobo").notNull(),
    totalToBeneficiariesKobo: kobo("total_to_beneficiaries_kobo").notNull(),
    remainderKobo: kobo("remainder_kobo").notNull(),
    status: executionStatus("status").notNull().default("pending"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    unique("split_executions_reference_key").on(t.reference),
    // One run per salary payment, whether automatic or Run Now (FR-18, FR-28).
    unique("split_executions_salary_payment_key").on(t.salaryPaymentId),
    // The automatic split never runs twice in one pay cycle (brief: "Reliable automation").
    uniqueIndex("split_executions_one_automatic_per_cycle").on(t.userId, t.payCycle).where(sql`${t.trigger} = 'automatic'`),
    index("split_executions_user_started_idx").on(t.userId, t.startedAt),
    check("split_executions_base_positive", sql`${t.baseKobo} > 0`),
    check("split_executions_available_nonnegative", sql`${t.availableKobo} >= 0`),
    check("split_executions_remainder_nonnegative", sql`${t.remainderKobo} >= 0`),
    check(
      "split_executions_totals_add_up",
      sql`${t.totalAllocatedKobo} = ${t.totalToWalletsKobo} + ${t.totalToBeneficiariesKobo}
       AND ${t.totalAllocatedKobo} + ${t.remainderKobo} = ${t.availableKobo}`,
    ),
  ],
).enableRLS();

/** One row per rule evaluated in a run, with a snapshot so history survives rule edits (FR-20). */
export const splitAllocations = pgTable(
  "split_allocations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    executionId: uuid("execution_id")
      .notNull()
      .references(() => splitExecutions.id, { onDelete: "restrict" }),
    userId: uuid("user_id").notNull(),
    position: smallint("position").notNull(),
    ruleId: uuid("rule_id")
      .notNull()
      .references(() => splitRules.id, { onDelete: "restrict" }),
    ruleName: text("rule_name").notNull(),
    destinationType: destinationType("destination_type").notNull(),
    walletId: uuid("wallet_id").references(() => wallets.id, { onDelete: "restrict" }),
    beneficiaryId: uuid("beneficiary_id").references(() => beneficiaries.id, { onDelete: "restrict" }),
    destinationName: text("destination_name").notNull(),
    method: allocationMethod("method").notNull(),
    amountKobo: kobo("amount_kobo"),
    percentBps: integer("percent_bps"),
    priority: smallint("priority").notNull(),
    requestedKobo: kobo("requested_kobo").notNull(),
    availableKobo: kobo("available_kobo").notNull(),
    allocatedKobo: kobo("allocated_kobo").notNull(),
    status: allocationStatus("status").notNull(),
    skipReason: skipReason("skip_reason"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("split_allocations_position_key").on(t.executionId, t.position),
    unique("split_allocations_rule_key").on(t.executionId, t.ruleId),
    check("split_allocations_skip_reason", sql`(${t.status} = 'skipped') = (${t.skipReason} IS NOT NULL)`),
    check(
      "split_allocations_amounts",
      sql`${t.requestedKobo} >= 0 AND ${t.availableKobo} >= 0
       AND CASE WHEN ${t.status} = 'skipped' THEN ${t.allocatedKobo} = 0
                ELSE ${t.allocatedKobo} = ${t.requestedKobo} AND ${t.allocatedKobo} > 0 AND ${t.allocatedKobo} <= ${t.availableKobo} END`,
    ),
  ],
).enableRLS();

// ── Money out to beneficiaries (FR-28) ──

/**
 * One row per attempt. A retry after an uncertain outcome resends the SAME
 * idempotency key; a retry after a confirmed failure is a new row (attempt + 1)
 * with a new key. The partial unique index allows only one live attempt per
 * allocation, so a beneficiary is never paid twice for one instruction.
 */
export const transfers = pgTable(
  "transfers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    allocationId: uuid("allocation_id")
      .notNull()
      .references(() => splitAllocations.id, { onDelete: "restrict" }),
    beneficiaryId: uuid("beneficiary_id").notNull(),
    provider: paymentProvider("provider").notNull(),
    attempt: smallint("attempt").notNull().default(1),
    /** Sent to Paystack as the transfer `reference`, which Paystack treats as the idempotency key. */
    idempotencyKey: varchar("idempotency_key", { length: 50 }).notNull(),
    amountKobo: kobo("amount_kobo").notNull(),
    currency: naira(),
    /** Paystack recipient code (RCP_…) used for this attempt. */
    recipientCode: text("recipient_code"),
    /** Paystack transfer code (TRF_…). */
    providerTransferCode: text("provider_transfer_code"),
    status: transferStatus("status").notNull().default("pending"),
    failureReason: text("failure_reason"),
    /** HTTP requests sent with this key, counting resends after timeouts. */
    requestCount: integer("request_count").notNull().default(0),
    lastRequestedAt: timestamp("last_requested_at", { withTimezone: true }),
    settledAt: timestamp("settled_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({
      name: "transfers_beneficiary_owner_fk",
      columns: [t.beneficiaryId, t.userId],
      foreignColumns: [beneficiaries.id, beneficiaries.userId],
    }),
    unique("transfers_idempotency_key").on(t.idempotencyKey),
    unique("transfers_allocation_attempt_key").on(t.allocationId, t.attempt),
    uniqueIndex("transfers_one_live_per_allocation")
      .on(t.allocationId)
      .where(sql`${t.status} IN ('pending', 'retrying', 'success')`),
    unique("transfers_provider_code_key").on(t.provider, t.providerTransferCode),
    index("transfers_status_idx").on(t.status),
    check("transfers_amount_positive", sql`${t.amountKobo} > 0`),
    check("transfers_attempt_positive", sql`${t.attempt} >= 1`),
    // Paystack's reference rules: lowercase letters, digits, - and _.
    check("transfers_idempotency_key_format", sql`${t.idempotencyKey} ~ '^[a-z0-9_-]{16,50}$'`),
  ],
).enableRLS();

// ── Webhooks (FR-28) ──

/**
 * Every verified webhook, stored before it is processed. Paystack sends no
 * event id, so the adapter derives one from the event type and the object id
 * (for example `charge.success:4099260516`).
 */
export const webhookEvents = pgTable(
  "webhook_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    source: webhookSource("source").notNull(),
    eventId: text("event_id").notNull(),
    eventType: text("event_type").notNull(),
    payload: jsonb("payload").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
    processingError: text("processing_error"),
  },
  (t) => [unique("webhook_events_source_event_key").on(t.source, t.eventId)],
).enableRLS();

// ── Double-entry ledger (FR-27). Append-only: see migrations/0001_ledger_guards.sql ──

export const ledgerAccounts = pgTable(
  "ledger_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull(),
    type: accountType("type").notNull(),
    purpose: accountPurpose("purpose").notNull(),
    currency: naira(),
    userId: uuid("user_id").references(() => profiles.id, { onDelete: "restrict" }),
    walletId: uuid("wallet_id").references(() => wallets.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [
    unique("ledger_accounts_code_key").on(t.code),
    index("ledger_accounts_user_idx").on(t.userId),
    check(
      "ledger_accounts_owner",
      sql`CASE ${t.purpose}
            WHEN 'provider_settlement' THEN ${t.userId} IS NULL AND ${t.walletId} IS NULL
            WHEN 'user_wallet' THEN ${t.userId} IS NOT NULL AND ${t.walletId} IS NOT NULL
            ELSE ${t.userId} IS NOT NULL AND ${t.walletId} IS NULL END`,
    ),
  ],
).enableRLS();

export const journals = pgTable(
  "journals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reference: text("reference").notNull(),
    kind: journalKind("kind").notNull(),
    description: text("description").notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "restrict" }),
    salaryPaymentId: uuid("salary_payment_id").references(() => salaryPayments.id, { onDelete: "restrict" }),
    splitExecutionId: uuid("split_execution_id").references(() => splitExecutions.id, { onDelete: "restrict" }),
    splitAllocationId: uuid("split_allocation_id").references(() => splitAllocations.id, { onDelete: "restrict" }),
    transferId: uuid("transfer_id").references(() => transfers.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
  },
  (t) => [
    unique("journals_reference_key").on(t.reference),
    index("journals_user_created_idx").on(t.userId, t.createdAt),
    check("journals_reference_format", sql`${t.reference} ~ '^[a-z_]+:[A-Za-z0-9:_.-]{1,180}$'`),
  ],
).enableRLS();

export const ledgerPostings = pgTable(
  "ledger_postings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    journalId: uuid("journal_id")
      .notNull()
      .references(() => journals.id, { onDelete: "restrict" }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => ledgerAccounts.id, { onDelete: "restrict" }),
    direction: postingDirection("direction").notNull(),
    amountKobo: kobo("amount_kobo").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index("ledger_postings_journal_idx").on(t.journalId),
    index("ledger_postings_account_idx").on(t.accountId),
    check("ledger_postings_amount_positive", sql`${t.amountKobo} > 0`),
  ],
).enableRLS();

// ── Admin test pay-ins (FR-32) ──

/**
 * An admin's request to pay a test salary into a user's account. Paystack has
 * no API to credit a dedicated account, so the admin pays it from Paystack's
 * demo bank; the resulting charge.success is linked back here, and the split
 * runs through the same webhook path as a real salary.
 */
export const adminPayins = pgTable(
  "admin_payins",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    adminUserId: uuid("admin_user_id")
      .notNull()
      .references(() => adminUsers.userId, { onDelete: "restrict" }),
    userId: uuid("user_id").notNull(),
    salaryAccountId: uuid("salary_account_id").notNull(),
    amountKobo: kobo("amount_kobo").notNull(),
    status: adminPayinStatus("status").notNull().default("awaiting_payment"),
    salaryPaymentId: uuid("salary_payment_id").references(() => salaryPayments.id, { onDelete: "restrict" }),
    createdAt: createdAt(),
    receivedAt: timestamp("received_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: "admin_payins_account_owner_fk",
      columns: [t.salaryAccountId, t.userId],
      foreignColumns: [salaryAccounts.id, salaryAccounts.userId],
    }),
    unique("admin_payins_salary_payment_key").on(t.salaryPaymentId),
    uniqueIndex("admin_payins_one_open_per_user").on(t.userId).where(sql`${t.status} = 'awaiting_payment'`),
    index("admin_payins_created_idx").on(t.createdAt),
    check("admin_payins_amount_positive", sql`${t.amountKobo} > 0`),
    check("admin_payins_received_has_payment", sql`(${t.status} = 'received') = (${t.salaryPaymentId} IS NOT NULL)`),
  ],
).enableRLS();

// ── Audit log (FR-26, FR-29, Scope: audit of rules, disbursements, verification, logins). Append-only ──

export const auditEvents = pgTable(
  "audit_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorType: auditActor("actor_type").notNull(),
    actorId: uuid("actor_id"),
    action: varchar("action", { length: 80 }).notNull(),
    subjectType: varchar("subject_type", { length: 40 }).notNull(),
    subjectId: text("subject_id"),
    /** Never holds secrets or full identity or account numbers. */
    details: jsonb("details").notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [index("audit_events_subject_idx").on(t.subjectType, t.subjectId), index("audit_events_actor_idx").on(t.actorId, t.createdAt)],
).enableRLS();
