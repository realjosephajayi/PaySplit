import type { listRecentSalaryPayments, listUsersForAdmin } from "@paysplit/db";
import { ordinal } from "@/lib/lagos-time";
import type { AdminPaymentRow, AdminUserRow } from "./admin-tables";

const regions = new Intl.DisplayNames(["en"], { type: "region" });

export const fullName = (p: { firstName: string; lastName: string; email: string }) => `${p.firstName} ${p.lastName}`.trim() || p.email;

export const countryName = (code: string | null) => {
  if (!code) return "Not set";
  try {
    return regions.of(code) ?? code;
  } catch {
    return code;
  }
};

export const payDayLabel = (day: number | null) => (day ? `${ordinal(day)} of month` : null);

/** Server rows to the plain shape the admin tables take. Only the last four account digits leave the server. */
export function toUserRow(u: Awaited<ReturnType<typeof listUsersForAdmin>>[number]): AdminUserRow {
  return {
    id: u.id,
    name: fullName(u),
    email: u.email,
    country: countryName(u.country),
    joined: u.createdAt.toISOString(),
    kycStatus: u.kycStatus,
    bank: u.bankName,
    accountMasked: u.accountNumber ? `******${u.accountNumber.slice(-4)}` : null,
    accountStatus: u.accountStatus,
    totalPaidKobo: u.totalPaidKobo.toString(),
    lastSalaryKobo: u.lastSalaryKobo?.toString() ?? null,
    payDay: u.expectedSalaryDay ? ordinal(u.expectedSalaryDay) : null,
    eligible: u.eligible,
    ineligibleReason: u.ineligibleReason,
  };
}

export function toPaymentRow(r: Awaited<ReturnType<typeof listRecentSalaryPayments>>[number]): AdminPaymentRow {
  return {
    id: r.payment.id,
    userId: r.user.id,
    name: fullName(r.user),
    email: r.user.email,
    reference: r.payment.providerReference,
    paidAt: r.payment.paidAt.toISOString(),
    amountKobo: r.payment.amountKobo.toString(),
    splitStatus: r.executionStatus,
    executionId: r.executionId,
    testMode: !r.payment.livemode,
  };
}
