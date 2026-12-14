import { formatNaira } from "@paysplit/core";
import Link from "next/link";
import type { ReactNode } from "react";
import { CashFlowChart, PartitionDonut, type CashFlowMonth } from "@/components/charts";
import { ArrowUp, BellIcon, ChevronRight, PlayIcon, PlusIcon } from "@/components/icons";
import { Notice } from "@/components/form";
import { ButtonLink, EmptyState, StatTile, StatusPill, linkClass } from "@/components/ui";
import { CategoryTile, categoryLabel, walletStyle } from "@/lib/wallet-style";
import { OnboardingBanner, RecentActivity, SalaryBalance, type AccountDetails, type ActivityRow, type OnboardingStep } from "./widgets";

export interface DashboardData {
  firstName: string;
  greeting: string;
  today: string;
  notices: { tone: "success" | "info"; text: string }[];
  notification: { text: string; href: string };
  canRunNow: boolean;
  steps: OnboardingStep[];
  salaryKobo: bigint;
  account: AccountDetails | null;
  /** Shown under the balance when there is no active salary account yet. */
  accountSlot?: ReactNode;
  lastRun: { allocatedKobo: bigint; baseKobo: bigint; toWalletsKobo: bigint; toBeneficiariesKobo: bigint; remainderKobo: bigint; date: string } | null;
  activeRules: number;
  totalWalletsKobo: bigint;
  targetWallets: number;
  nextRunDate: string | null;
  months: CashFlowMonth[];
  receivedInPeriodKobo: bigint;
  periodLabel: string;
  activity: ActivityRow[];
  wallets: { id: string; name: string; category: string; balanceKobo: bigint }[];
}

/** Percent of the salary, rounded down, for labels only. */
const percentOf = (part: bigint, whole: bigint) => (whole > 0n ? `${(part * 100n) / whole}%` : "0%");

/**
 * FR-21 dashboard laid out as the Figma "Dashboard" frame: dark greeting
 * hero, salary balance and three stat tiles, cash-flow chart, salary
 * partition ring, recent activity and wallets.
 */
export function DashboardView({ d }: { d: DashboardData }) {
  const runNowHref = "/splits#run-now-heading";
  return (
    <>
      <section aria-labelledby="greeting" className="hero-wash relative overflow-hidden text-white">
        <div className="mx-auto grid w-full max-w-[90rem] gap-6 px-4 pt-10 pb-8 sm:px-8 lg:grid-cols-[1fr_minmax(0,22rem)_1fr] lg:items-end lg:pt-24 lg:pb-5">
          <div className="flex flex-col gap-2 lg:pb-3">
            <h1 id="greeting" className="text-3xl font-normal tracking-tight sm:text-[2.5rem]">
              {d.greeting}, {d.firstName || "there"}!
            </h1>
            <p className="text-white/80">{d.today}</p>
          </div>
          <div className="relative min-h-44 rounded-t-3xl rounded-b-none border border-white/10 bg-linear-to-b from-primary-850/80 to-black/40 p-5 backdrop-blur lg:min-h-60">
            <div className="flex items-center justify-between text-sm">
              <span className="flex items-center gap-2 text-white">
                <BellIcon size={16} /> Notification
              </span>
              <Link href={d.notification.href} className="flex items-center gap-1 rounded text-primary-300 hover:text-primary-200 focus-visible:ring-2 focus-visible:ring-primary-300 focus-visible:outline-none">
                View <ChevronRight size={16} />
                <span className="sr-only"> notification</span>
              </Link>
            </div>
            <p className="mt-6 text-lg leading-relaxed text-white">{d.notification.text}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3 lg:justify-end lg:pb-3">
            {d.canRunNow ? (
              <Link
                href={runNowHref}
                className="inline-flex h-14 items-center gap-2 rounded-xl border border-white/40 bg-black/30 px-5 text-sm text-white hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none"
              >
                Run Now <PlayIcon size={16} />
              </Link>
            ) : null}
            <Link
              href="/destinations?create=wallet"
              className="inline-flex h-14 items-center gap-2 rounded-xl bg-primary-700 px-6 text-sm text-white hover:bg-primary-600 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none"
            >
              <PlusIcon size={18} /> Create Wallet
            </Link>
          </div>
        </div>
      </section>

      <div className="mx-auto flex w-full max-w-[90rem] flex-col gap-6 px-4 py-6 sm:px-8">
        {d.notices.map((n) => (
          <Notice key={n.text} tone={n.tone}>
            {n.text}
          </Notice>
        ))}

        {d.steps.some((s) => !s.done) ? <OnboardingBanner steps={d.steps} /> : null}

        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.3fr)_repeat(3,minmax(0,1fr))] lg:items-center">
          <SalaryBalance amount={formatNaira(d.salaryKobo, { kobo: "auto" })} account={d.account}>
            {d.accountSlot}
          </SalaryBalance>
          <StatTile label="Split Allocation" value={formatNaira(d.lastRun?.allocatedKobo ?? 0n, { kobo: "auto" })} href="/rules">
            <span>
              {d.activeRules} Split{d.activeRules === 1 ? "" : "s"} running
            </span>
            {d.lastRun ? (
              <span className="flex items-center gap-1 text-success-700">
                <ArrowUp size={16} /> {percentOf(d.lastRun.allocatedKobo, d.lastRun.baseKobo)} of Salary
              </span>
            ) : (
              <span>No split yet</span>
            )}
          </StatTile>
          <StatTile label="Total in Wallets" value={formatNaira(d.totalWalletsKobo, { kobo: "auto" })} href="/destinations">
            <span>Active wallets</span>
            <span className="text-gray-850">
              {d.targetWallets} Target wallet{d.targetWallets === 1 ? "" : "s"}
            </span>
          </StatTile>
          <StatTile label="Expected Next Split Run" value={d.nextRunDate ?? "On next salary"} href={d.canRunNow ? runNowHref : "/splits"}>
            <span>Fund Status:</span>
            <StatusPill status={d.canRunNow ? "available" : "unavailable"} />
          </StatTile>
        </div>

        <div className="grid gap-4 rounded-3xl border border-gray-100 bg-white p-3 shadow-xs sm:p-5 xl:grid-cols-[minmax(0,1fr)_25rem]">
          <div className="flex min-w-0 flex-col gap-4">
            <section aria-labelledby="cashflow-heading" className="flex flex-col gap-3 px-1 sm:px-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 id="cashflow-heading" className="text-lg text-gray-850">
                    Salary Allocation &amp; Split Cash Flow
                  </h2>
                  <p className="mt-1 flex flex-wrap items-baseline gap-2">
                    <span className="text-3xl font-semibold text-gray-850 tabular-nums">{formatNaira(d.receivedInPeriodKobo, { kobo: "auto" })}</span>
                    <span className="text-sm text-gray-700">salary received, {d.periodLabel}</span>
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-4 text-sm text-gray-850">
                  <span className="flex items-center gap-1.5">
                    <span aria-hidden="true" className="size-2 rounded-full bg-primary-500" /> Wallets
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span aria-hidden="true" className="size-2 rounded-full bg-gray-850" /> Beneficiaries
                  </span>
                  <span className="rounded-xl border border-gray-150 bg-gray-50 px-3 py-2 text-gray-850 first-letter:uppercase">{d.periodLabel}</span>
                </div>
              </div>
              <CashFlowChart months={d.months} />
            </section>
            <RecentActivity
              rows={d.activity}
              footer={
                <Link href="/splits" className={linkClass}>
                  View Full Ledger <ChevronRight size={16} />
                </Link>
              }
            />
          </div>

          <div className="flex flex-col gap-4">
            <section aria-labelledby="partition-heading" className="flex flex-col gap-3 rounded-2xl border border-gray-100 bg-offwhite-100 p-3">
              <div className="flex items-center justify-between px-2 pt-1">
                <h2 id="partition-heading" className="text-lg text-gray-850">
                  Salary Partition
                </h2>
                <Link href="/rules" className={linkClass}>
                  See rules <ChevronRight size={16} />
                </Link>
              </div>
              <div className="flex flex-col gap-6 rounded-2xl border border-gray-100 bg-white p-5">
                <PartitionDonut
                  walletsKobo={d.lastRun?.toWalletsKobo ?? 0n}
                  beneficiariesKobo={d.lastRun?.toBeneficiariesKobo ?? 0n}
                  remainingKobo={d.lastRun?.remainderKobo ?? 0n}
                />
                <p className="-mt-3 text-center text-xs text-gray-700">{d.lastRun ? `From your last split, ${d.lastRun.date}` : "Shows your next split once salary arrives"}</p>
                <div className="grid grid-cols-2 gap-3">
                  {[
                    { label: "Wallets", kobo: d.lastRun?.toWalletsKobo ?? 0n, bar: "bg-primary-500", href: "/destinations" },
                    { label: "Beneficiaries", kobo: d.lastRun?.toBeneficiariesKobo ?? 0n, bar: "bg-gray-850", href: "/destinations?tab=beneficiaries" },
                  ].map((x) => (
                    <Link key={x.label} href={x.href} className="flex items-center justify-between gap-2 rounded-lg p-1 hover:bg-offwhite-50 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none">
                      <span className="flex items-stretch gap-2.5">
                        <span aria-hidden="true" className={`w-1 rounded-full ${x.bar}`} />
                        <span className="flex flex-col">
                          <span className="text-lg font-medium text-gray-850 tabular-nums">{formatNaira(x.kobo, { kobo: "auto" })}</span>
                          <span className="text-xs text-gray-700">{x.label}</span>
                        </span>
                      </span>
                      <ChevronRight size={18} className="text-gray-850" />
                    </Link>
                  ))}
                </div>
              </div>
            </section>

            <section aria-labelledby="wallets-heading" className="flex flex-col gap-3 rounded-2xl border border-gray-100 bg-offwhite-100 p-3">
              <div className="flex items-center justify-between px-2 pt-1">
                <h2 id="wallets-heading" className="text-lg text-gray-850">
                  Wallets
                </h2>
                <Link href="/destinations" aria-label="All wallets" className="rounded p-1 text-gray-850 hover:bg-white focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none">
                  <ChevronRight size={18} />
                </Link>
              </div>
              {d.wallets.length === 0 ? (
                <EmptyState title="No wallet yet" action={<ButtonLink href="/destinations?create=wallet" size="sm">Create Wallet</ButtonLink>}>
                  You have no wallet to display yet. Create a wallet.
                </EmptyState>
              ) : (
                <ul className="flex flex-col">
                  {d.wallets.map((w, i) => (
                    <li key={w.id} className={i > 0 ? "-mt-3" : ""}>
                      <Link
                        href={`/destinations#wallet-${w.id}`}
                        className={`flex items-center justify-between gap-3 rounded-2xl border border-white px-4 pt-3.5 pb-6 ${walletStyle(w.category).accent.wash} hover:brightness-[0.98] focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none`}
                      >
                        <span className="flex items-center gap-3">
                          <CategoryTile category={w.category} />
                          <span className="flex flex-col">
                            <span className="font-medium text-gray-850">{w.name}</span>
                            <span className="text-sm text-gray-800">{categoryLabel(w.category)}</span>
                          </span>
                        </span>
                        <span className="text-lg font-medium text-gray-850 tabular-nums">{formatNaira(w.balanceKobo, { kobo: "auto" })}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      </div>
    </>
  );
}

