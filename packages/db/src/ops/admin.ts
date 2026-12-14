/**
 * Admin reads and the admin test pay-in (FR-29, FR-30, FR-32).
 */
import type { Kobo } from "@paysplit/core";
import { and, count, desc, eq, ne, or, sql } from "drizzle-orm";
import type { Db } from "../client";
import { adminPayins, adminUsers, profiles, salaryAccounts, salaryPayments, splitExecutions, splitRules } from "../schema";
import { audit, OpError } from "./common";

/**
 * How an admin test salary can reach a user (FR-32):
 * - "demo_bank": transfer from Paystack's demo bank into the dedicated account;
 * - "test_checkout": Paystack would not create a dedicated account for this
 *   business (only registered businesses that have gone live get them), but the
 *   Paystack customer exists, so the admin pays a test checkout for that customer.
 * null when the user cannot receive one yet.
 */
export type PayinRoute = "demo_bank" | "test_checkout";

export function payinRouteFor(
  kycStatus: string,
  account: { status: string; providerCustomerCode: string | null } | null | undefined,
): PayinRoute | null {
  if (kycStatus !== "approved" || !account) return null;
  if (account.status === "active") return "demo_bank";
  if (account.status === "failed" && account.providerCustomerCode) return "test_checkout";
  return null;
}

export async function isAdmin(db: Db, userId: string): Promise<boolean> {
  const [row] = await db.select({ userId: adminUsers.userId }).from(adminUsers).where(eq(adminUsers.userId, userId));
  return Boolean(row);
}

/** FR-30 overview. Totals come from confirmed salary receipts only. */
export async function adminOverview(db: Db) {
  const [users] = await db
    .select({
      total: sql<number>`count(*)::int`,
      verified: sql<number>`count(*) filter (where ${profiles.kycStatus} = 'approved')::int`,
      pendingReview: sql<number>`count(*) filter (where ${profiles.kycStatus} = 'pending_review')::int`,
    })
    .from(profiles);
  const [salary] = await db
    .select({
      total: sql<string>`coalesce(sum(${salaryPayments.amountKobo}), 0)::text`,
      test: sql<string>`coalesce(sum(${salaryPayments.amountKobo}) filter (where not ${salaryPayments.livemode}), 0)::text`,
      paidUsers: sql<number>`count(distinct ${salaryPayments.userId})::int`,
    })
    .from(salaryPayments)
    .where(eq(salaryPayments.status, "confirmed"));
  const total = users?.total ?? 0;
  const verified = users?.verified ?? 0;
  return {
    totalUsers: total,
    verifiedUsers: verified,
    unverifiedUsers: total - verified,
    /** Waiting for a compliance reviewer after the liveness attempts ran out. */
    pendingReviewUsers: users?.pendingReview ?? 0,
    /** Users with at least one confirmed salary payment. */
    paidUsers: salary?.paidUsers ?? 0,
    totalConfirmedSalaryKobo: BigInt(salary?.total ?? "0"),
    testModeSalaryKobo: BigInt(salary?.test ?? "0"),
  };
}

type VerificationFilter = "verified" | "unverified" | "pending_review";

function userFilter(search?: string, kyc?: VerificationFilter) {
  const term = search?.trim().replace(/\s+/g, " ");
  const name = sql`regexp_replace(concat_ws(' ', ${profiles.firstName}, ${profiles.lastName}), '[[:space:]]+', ' ', 'g')`;
  // Literal substring matching also handles email addresses containing % or _.
  return and(
    term ? or(sql`strpos(lower(${name}), lower(${term})) > 0`, sql`strpos(lower(${profiles.email}), lower(${term})) > 0`) : undefined,
    kyc === "verified" ? eq(profiles.kycStatus, "approved") : undefined,
    kyc === "unverified" ? ne(profiles.kycStatus, "approved") : undefined,
    kyc === "pending_review" ? eq(profiles.kycStatus, "pending_review") : undefined,
  );
}

/** Manage Users searches the whole directory. The overview only needs the most recent rows. */
export async function getAdminUserPage(db: Db, search?: string, kyc?: VerificationFilter, requestedPage = 1) {
  const pageSize = 10;
  const [result] = await db.select({ total: count() }).from(profiles).where(userFilter(search, kyc));
  const total = result?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Number.isSafeInteger(requestedPage) ? Math.min(pages, Math.max(1, requestedPage)) : 1;
  const rows = await listUsersForAdmin(db, search, kyc, pageSize, (page - 1) * pageSize);
  return { rows, total, page, pages };
}

export async function listUsersForAdmin(db: Db, search?: string, kyc?: VerificationFilter, limit = 100, offset = 0) {
  const confirmed = sql`${salaryPayments.userId} = ${profiles.id} and ${salaryPayments.status} = 'confirmed'`;
  const rows = await db
    .select({
      id: profiles.id,
      email: profiles.email,
      firstName: profiles.firstName,
      lastName: profiles.lastName,
      country: profiles.country,
      kycStatus: profiles.kycStatus,
      expectedSalaryDay: profiles.expectedSalaryDay,
      createdAt: profiles.createdAt,
      accountStatus: salaryAccounts.status,
      customerCode: salaryAccounts.providerCustomerCode,
      accountNumber: salaryAccounts.accountNumber,
      bankName: salaryAccounts.bankName,
      /** Confirmed salary received, all time, in kobo. */
      totalPaidKobo: sql<string>`(select coalesce(sum(${salaryPayments.amountKobo}), 0)::text from ${salaryPayments} where ${confirmed})`,
      /** The latest confirmed salary, in kobo, or null before the first one. */
      lastSalaryKobo: sql<string | null>`(select ${salaryPayments.amountKobo}::text from ${salaryPayments} where ${confirmed} order by ${salaryPayments.paidAt} desc limit 1)`,
    })
    .from(profiles)
    .leftJoin(salaryAccounts, eq(salaryAccounts.userId, profiles.id))
    .where(userFilter(search, kyc))
    .orderBy(desc(profiles.createdAt), desc(profiles.id))
    .limit(limit)
    .offset(offset);
  return rows.map(({ customerCode, ...r }) => {
    const route = payinRouteFor(r.kycStatus, r.accountStatus ? { status: r.accountStatus, providerCustomerCode: customerCode } : null);
    return {
      ...r,
      totalPaidKobo: BigInt(r.totalPaidKobo),
      lastSalaryKobo: r.lastSalaryKobo === null ? null : BigInt(r.lastSalaryKobo),
      payinRoute: route,
      eligible: route !== null,
      ineligibleReason: r.kycStatus !== "approved" ? "Identity not verified" : route === null ? "No salary account" : null,
    };
  });
}

/** Everything the pay-in page shows before the admin pays (FR-32). */
export async function getPayinTarget(db: Db, userId: string) {
  const [row] = await db
    .select({ profile: profiles, account: salaryAccounts })
    .from(profiles)
    .leftJoin(salaryAccounts, eq(salaryAccounts.userId, profiles.id))
    .where(eq(profiles.id, userId));
  if (!row) return null;
  const rules = await db
    .select()
    .from(splitRules)
    .where(and(eq(splitRules.userId, userId), eq(splitRules.status, "active"), sql`${splitRules.deletedAt} IS NULL`))
    .orderBy(splitRules.priority, splitRules.createdAt, splitRules.id);
  const route = payinRouteFor(row.profile.kycStatus, row.account);
  return {
    profile: row.profile,
    account: row.account,
    activeRules: rules,
    route,
    eligible: route !== null,
  };
}

/**
 * Records that an admin is about to pay a test salary. Paystack cannot credit
 * a dedicated account by API, so the admin pays it from the demo bank (or, for
 * a business without dedicated accounts, on a Paystack test checkout); the
 * charge.success webhook then links the payment to this record.
 */
export async function createAdminPayin(db: Db, adminUserId: string, input: { userId: string; amountKobo: Kobo }) {
  if (input.amountKobo <= 0n) throw new OpError("validation", "Enter an amount above ₦0.");
  return db.transaction(async (tx) => {
    const [target] = await tx
      .select({ kycStatus: profiles.kycStatus, account: salaryAccounts })
      .from(profiles)
      .leftJoin(salaryAccounts, eq(salaryAccounts.userId, profiles.id))
      .where(eq(profiles.id, input.userId))
      .for("update", { of: profiles });
    if (!target) throw new OpError("not_found", "User not found.");
    if (!target.account || payinRouteFor(target.kycStatus, target.account) === null) {
      throw new OpError("validation", "Only a verified user with a salary account can receive a test pay-in.");
    }
    const now = new Date();
    await tx
      .update(adminPayins)
      .set({ status: "cancelled", cancelledAt: now })
      .where(and(eq(adminPayins.userId, input.userId), eq(adminPayins.status, "awaiting_payment")));
    const [payin] = await tx
      .insert(adminPayins)
      .values({ adminUserId, userId: input.userId, salaryAccountId: target.account.id, amountKobo: input.amountKobo })
      .returning();
    await audit(tx, { type: "admin", id: adminUserId }, "admin.payin_requested", { type: "admin_payin", id: payin!.id }, {
      userId: input.userId,
      amountKobo: input.amountKobo.toString(),
    });
    return payin!;
  });
}

/** Admin-initiated runs for one user, newest first, with the linked payment and split (FR-32). */
export async function listAdminPayins(db: Db, userId?: string) {
  return db
    .select({ payin: adminPayins, payment: salaryPayments, execution: splitExecutions, admin: { firstName: profiles.firstName, lastName: profiles.lastName } })
    .from(adminPayins)
    .leftJoin(salaryPayments, eq(salaryPayments.id, adminPayins.salaryPaymentId))
    .leftJoin(splitExecutions, eq(splitExecutions.salaryPaymentId, adminPayins.salaryPaymentId))
    .leftJoin(profiles, eq(profiles.id, adminPayins.adminUserId))
    .where(userId ? eq(adminPayins.userId, userId) : undefined)
    .orderBy(desc(adminPayins.createdAt))
    .limit(50);
}

/** FR-31: page through one employee's salary history without limiting the profile totals to the visible rows. */
export async function getAdminSalaryHistory(db: Db, userId: string, requestedPage = 1) {
  const pageSize = 50;
  const [totals] = await db
    .select({
      count: sql<number>`count(*)::int`,
      confirmed: sql<number>`count(*) filter (where ${salaryPayments.status} = 'confirmed')::int`,
      amount: sql<string>`coalesce(sum(${salaryPayments.amountKobo}) filter (where ${salaryPayments.status} = 'confirmed'), 0)::text`,
    })
    .from(salaryPayments)
    .where(eq(salaryPayments.userId, userId));
  const pages = Math.max(1, Math.ceil(totals!.count / pageSize));
  const page = Number.isSafeInteger(requestedPage) ? Math.min(pages, Math.max(1, requestedPage)) : 1;
  const rows = await db
    .select({ payment: salaryPayments, execution: splitExecutions })
    .from(salaryPayments)
    .leftJoin(splitExecutions, eq(splitExecutions.salaryPaymentId, salaryPayments.id))
    .where(eq(salaryPayments.userId, userId))
    .orderBy(desc(salaryPayments.paidAt), desc(salaryPayments.id))
    .limit(pageSize)
    .offset((page - 1) * pageSize);
  return { rows, page, pages, confirmedCount: totals!.confirmed, receivedKobo: BigInt(totals!.amount) };
}

/** Latest confirmed salary payments across all users, with who received them and their split (FR-30). */
export async function listRecentSalaryPayments(db: Db, limit = 20) {
  return db
    .select({
      payment: salaryPayments,
      user: { id: profiles.id, firstName: profiles.firstName, lastName: profiles.lastName, email: profiles.email },
      executionStatus: splitExecutions.status,
      executionId: splitExecutions.id,
    })
    .from(salaryPayments)
    .innerJoin(profiles, eq(profiles.id, salaryPayments.userId))
    .leftJoin(splitExecutions, eq(splitExecutions.salaryPaymentId, salaryPayments.id))
    .where(eq(salaryPayments.status, "confirmed"))
    .orderBy(desc(salaryPayments.paidAt), desc(salaryPayments.id))
    .limit(Math.min(Math.max(limit, 1), 100));
}

/** Cancel an awaiting admin pay-in and record the administrator responsible. */
export async function cancelAdminPayin(
  db: Db,
  adminUserId: string,
  payinId: string,
) {
  return db.transaction(async (tx) => {
    const [payin] = await tx
      .update(adminPayins)
      .set({
        status: "cancelled",
        cancelledAt: new Date(),
      })
      .where(
        and(
          eq(adminPayins.id, payinId),
          eq(adminPayins.status, "awaiting_payment"),
        ),
      )
      .returning();

    if (!payin) {
      throw new OpError(
        "conflict",
        "This pay-in is no longer awaiting payment.",
      );
    }

    await audit(
      tx,
      { type: "admin", id: adminUserId },
      "admin.payin_cancelled",
      { type: "admin_payin", id: payin.id },
      {
        userId: payin.userId,
        amountKobo: payin.amountKobo.toString(),
      },
    );

    return payin;
  });
}
