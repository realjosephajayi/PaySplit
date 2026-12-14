import { formatNaira, SKIP_REASON_LABEL } from "@paysplit/core";
import { getUserBalances, listAllocationActivity, listBeneficiaries, listExecutions, listRules, listSalaryPayments, listWallets, previewRunNow, salaryAccounts } from "@paysplit/db";
import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import { ActionButton } from "@/components/action-button";
import { StatusPill, formatDay } from "@/components/ui";
import { getOrCreateProfile, requireVerifiedUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { greetingFor, lagosParts, TZ } from "@/lib/lagos-time";
import { isPaystackTestMode } from "@/lib/providers";
import { categoryLabel } from "@/lib/wallet-style";
import { DashboardView, type DashboardData } from "./dashboard-view";
import { SalaryAccountNotice, salaryAccountNotice } from "./salary-account-notice";
import type { ActivityRow, OnboardingStep } from "./widgets";

export const metadata: Metadata = { title: "Dashboard · PaySplit" };

const KYC_LABEL: Record<string, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  pending_review: "Pending review",
  action_required: "Action required",
  approved: "Approved",
  rejected: "Rejected",
  reverification_required: "Re-verification required",
};

const MONTHS = 9;

const monthKey = (year: number, month: number) => `${year}-${String(month).padStart(2, "0")}`;

/** The next date (Lagos) on which the expected salary day falls, clamped to short months. */
function nextExpectedDate(day: number, now: Date): string {
  const t = lagosParts(now);
  let year = t.year;
  let month = t.month;
  const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (Math.min(day, daysIn(year, month)) < t.day) {
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  const d = Math.min(day, daysIn(year, month));
  return new Date(Date.UTC(year, month - 1, d, 12)).toLocaleDateString("en-US", { timeZone: TZ, month: "short", day: "numeric", year: "numeric" });
}

/**
 * FR-02, FR-21: the dashboard is open as soon as the email is verified. Every
 * figure comes from the ledger or the recorded runs; nothing is computed on
 * the client.
 */
export default async function DashboardPage(props: PageProps<"/dashboard">) {
  const params = await props.searchParams;
  const user = await requireVerifiedUser("/dashboard");
  const profile = await getOrCreateProfile(user);
  const profileDone = Boolean(profile.profileCompletedAt);
  const kycApproved = profile.kycStatus === "approved";
  const db = getDb();
  const [[account], balances, runs, activity, wallets, beneficiaries, rules, payments, preview] = await Promise.all([
    db.select().from(salaryAccounts).where(eq(salaryAccounts.userId, user.id)),
    getUserBalances(db, user.id),
    listExecutions(db, user.id, 60),
    listAllocationActivity(db, user.id, 7),
    listWallets(db, user.id),
    listBeneficiaries(db, user.id),
    listRules(db, user.id),
    listSalaryPayments(db, user.id, 60),
    // A previous split can leave a balance without a new salary to split.
    kycApproved ? previewRunNow(db, user.id) : null,
  ]);

  const now = new Date();
  const t = lagosParts(now);
  const g = greetingFor(now);
  const greeting = g.greeting;
  const today = `${g.weekday}, ${g.date}`;

  // Cash flow for the last nine Lagos calendar months.
  const months: { key: string; label: string; toWalletsKobo: bigint; toBeneficiariesKobo: bigint }[] = [];
  for (let i = MONTHS - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(t.year, t.month - 1 - i, 15));
    months.push({
      key: monthKey(d.getUTCFullYear(), d.getUTCMonth() + 1),
      label: d.toLocaleDateString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" }),
      toWalletsKobo: 0n,
      toBeneficiariesKobo: 0n,
    });
  }
  const byKey = new Map(months.map((m) => [m.key, m]));
  for (const { execution: e } of runs) {
    const p = lagosParts(e.startedAt);
    const m = byKey.get(monthKey(p.year, p.month));
    if (m) {
      m.toWalletsKobo += e.totalToWalletsKobo;
      m.toBeneficiariesKobo += e.totalToBeneficiariesKobo;
    }
  }
  let receivedInPeriodKobo = 0n;
  for (const { payment } of payments) {
    const p = lagosParts(payment.paidAt);
    if (byKey.has(monthKey(p.year, p.month))) receivedInPeriodKobo += payment.amountKobo;
  }

  const latest = runs[0];
  const activeRules = rules.filter((r) => r.status === "active").length;
  const hasDestination = wallets.length + beneficiaries.length > 0;

  const steps: OnboardingStep[] = [
    { title: "Signup Account", detail: "Create your Paysplit account", done: true },
    {
      title: "Complete KYC",
      detail: kycApproved ? "Identity verified" : `Verify using a government-issued ID${profile.kycStatus !== "not_started" ? ` · ${KYC_LABEL[profile.kycStatus] ?? profile.kycStatus}` : ""}`,
      done: kycApproved,
      href: profileDone ? "/onboarding/kyc" : "/onboarding/profile",
      ...(profile.kycStatus !== "not_started" || profileDone ? { status: profile.kycStatus } : {}),
    },
    {
      title: "Setup Checklist",
      detail: "Add a wallet or beneficiary and set your first rule.",
      done: hasDestination && activeRules > 0,
      href: hasDestination ? "/rules" : "/destinations",
      ...(hasDestination ? { status: "in_progress" } : {}),
    },
  ];

  const accountNotice = salaryAccountNotice(profile.kycStatus, account, isPaystackTestMode());
  const notification = !kycApproved
    ? { text: "Welcome to Paysplit. Your next step is to complete onboarding and verify your identity.", href: profileDone ? "/onboarding/kyc" : "/onboarding/profile" }
    : latest
      ? {
          text: `Split ${formatNaira(latest.execution.totalAllocatedKobo, { kobo: "auto" })} from your ${formatNaira(latest.payment.amountKobo, { kobo: "auto" })} salary on ${formatDay(latest.execution.startedAt)}.`,
          href: `/splits/${latest.execution.id}`,
        }
      : accountNotice
        ? { text: accountNotice.message, href: "/dashboard#salary-balance" }
        : account?.status === "active"
          ? { text: "Your salary account is ready. Share its details with your employer to start splitting.", href: "/dashboard#salary-balance" }
          : { text: "Your identity is verified. Create your salary account to receive your salary.", href: "/dashboard#salary-balance" };

  const accountActive = account?.status === "active" && account.accountNumber;
  const accountSlot = accountActive ? undefined : accountNotice ? (
    <SalaryAccountNotice notice={accountNotice} />
  ) : kycApproved ? (
    <div className="flex flex-col gap-2">
      <p className="flex items-center gap-2 text-sm text-gray-800">
        Salary account: <StatusPill status={account?.status ?? "none"} />
      </p>
      {account?.failureReason ? (
        <p role="alert" className="text-sm text-danger-700">
          {account.failureReason}
        </p>
      ) : null}
      <ActionButton path="/salary-account" busyLabel="Creating account…">
        {account ? "Retry creating my salary account" : "Create my salary account"}
      </ActionButton>
    </div>
  ) : (
    <p className="text-sm text-gray-800">Your dedicated account number appears here once your identity is verified.</p>
  );

  const activityRows: ActivityRow[] = activity.map(({ allocation: a, startedAt, category, latestTransfer }) => {
    const skipped = a.status === "skipped";
    const status = skipped ? "skipped" : a.destinationType === "beneficiary" ? (latestTransfer?.status ?? a.status) : a.status;
    return {
      id: a.id,
      href: `/splits/${a.executionId}`,
      name: `${a.destinationName}${a.destinationType === "wallet" ? " Wallet" : ""}`,
      type: a.destinationType,
      category: category ? categoryLabel(category) : null,
      date: formatDay(startedAt),
      status,
      ...(skipped ? { statusLabel: SKIP_REASON_LABEL[a.skipReason ?? "insufficient_funds"] } : {}),
      amount: skipped ? formatNaira(0n, { kobo: "auto" }) : `-${formatNaira(a.allocatedKobo, { kobo: "auto" })}`,
      tone: skipped ? "none" : "out",
    };
  });

  const notices: DashboardData["notices"] = [];
  if (params.profile === "saved") notices.push({ tone: "success", text: "Your profile is saved." });
  if (params.password === "updated") notices.push({ tone: "success", text: "Your password was updated." });

  const data: DashboardData = {
    firstName: profile.firstName,
    greeting,
    today,
    notices,
    notification,
    canRunNow: preview?.eligible ?? false,
    steps,
    salaryKobo: balances.salaryKobo,
    account: accountActive ? { number: account.accountNumber!, name: account.accountName ?? "", bank: account.bankName ?? "" } : null,
    accountSlot,
    lastRun: latest
      ? {
          allocatedKobo: latest.execution.totalAllocatedKobo,
          baseKobo: latest.execution.baseKobo,
          toWalletsKobo: latest.execution.totalToWalletsKobo,
          toBeneficiariesKobo: latest.execution.totalToBeneficiariesKobo,
          remainderKobo: latest.execution.remainderKobo,
          date: formatDay(latest.execution.startedAt),
        }
      : null,
    activeRules,
    totalWalletsKobo: balances.totalWalletsKobo,
    targetWallets: wallets.filter((w) => w.targetKobo !== null).length,
    nextRunDate: profile.expectedSalaryDay ? nextExpectedDate(profile.expectedSalaryDay, now) : null,
    months,
    receivedInPeriodKobo,
    periodLabel: `last ${MONTHS} months`,
    activity: activityRows,
    wallets: wallets.map((w) => ({ id: w.id, name: w.name, category: w.category, balanceKobo: balances.wallets.find((b) => b.walletId === w.id)?.balanceKobo ?? 0n })),
  };

  return <DashboardView d={data} />;
}
