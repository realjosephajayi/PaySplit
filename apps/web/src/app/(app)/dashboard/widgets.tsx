"use client";

import Link from "next/link";
import { useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Segmented, SearchBox, useDismiss } from "@/components/controls";
import { CopyButton } from "@/components/copy-button";
import { ArrowRight, CheckCircleIcon, ChevronRight, CloseIcon, EyeIcon, EyeOffIcon, SplitIcon } from "@/components/icons";
import { Chip, EmptyState, StatusPill, buttonClass, table } from "@/components/ui";

export interface AccountDetails {
  number: string;
  name: string;
  bank: string;
}

/** Salary balance with the Figma eye toggle and "View Account Details" (FR-07, FR-21). */
export function SalaryBalance({ amount, account, children }: { amount: string; account: AccountDetails | null; children?: ReactNode }) {
  const [hidden, setHidden] = useState(false);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const panelId = useId();
  useDismiss(open, () => setOpen(false), root);
  return (
    <div className="flex flex-col gap-3">
      <h2 id="salary-balance" className="text-base text-gray-850">
        Salary Account Balance
      </h2>
      <div className="flex items-center gap-3">
        <p className="text-4xl font-bold tracking-tight text-gray-850 tabular-nums sm:text-[2.75rem]" aria-live="polite">
          {hidden ? <span aria-label="Balance hidden">₦••••••</span> : amount}
        </p>
        <button
          type="button"
          onClick={() => setHidden((h) => !h)}
          aria-pressed={hidden}
          aria-label={hidden ? "Show balance" : "Hide balance"}
          className="rounded-lg p-1.5 text-gray-850 hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none"
        >
          {hidden ? <EyeOffIcon size={26} /> : <EyeIcon size={26} />}
        </button>
      </div>
      {account ? (
        <div ref={root} className="relative flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-800">
          <span>
            <span aria-hidden="true">*****</span>
            <span className="sr-only">Account ending </span>
            {account.number.slice(-4)} {account.name}
          </span>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen((o) => !o)}
            className="rounded text-primary-700 underline underline-offset-2 hover:text-primary-800 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none"
          >
            View Account Details
          </button>
          {open ? (
            <div id={panelId} role="dialog" aria-label="Salary account details" className="absolute top-8 left-0 z-20 flex w-72 flex-col gap-3 rounded-modal bg-white p-5 shadow-xl ring-1 ring-gray-100">
              <div className="flex items-start justify-between">
                <p className="font-semibold text-gray-850">Your salary account</p>
                <button type="button" onClick={() => setOpen(false)} aria-label="Close account details" className="rounded p-0.5 text-gray-700 hover:bg-gray-50">
                  <CloseIcon size={18} />
                </button>
              </div>
              <dl className="flex flex-col gap-2">
                <div>
                  <dt className="text-gray-700">Account Number:</dt>
                  <dd className="text-2xl font-medium tracking-wide text-gray-850 tabular-nums">{account.number}</dd>
                </div>
                <div>
                  <dt className="text-gray-700">Account Name:</dt>
                  <dd className="font-medium text-gray-850">{account.name}</dd>
                </div>
                <div>
                  <dt className="text-gray-700">Bank Name:</dt>
                  <dd className="font-medium text-gray-850">{account.bank}</dd>
                </div>
              </dl>
              <CopyButton text={`${account.name}\n${account.number}\n${account.bank}`} label="Copy account details" />
              <p className="text-xs text-gray-700">Give these details to your employer. Your split runs when a salary payment is confirmed here.</p>
            </div>
          ) : null}
        </div>
      ) : null}
      {children}
    </div>
  );
}

export interface OnboardingStep {
  title: string;
  detail: string;
  done: boolean;
  href?: string;
  status?: string;
}

/** The Figma "Complete Onboarding" banner and its step card (FR-02). */
export function OnboardingBanner({ steps }: { steps: OnboardingStep[] }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const panelId = useId();
  useDismiss(open, () => setOpen(false), root);
  const done = steps.filter((s) => s.done).length;
  const percent = Math.round((done * 100) / steps.length);
  const r = 34;
  const c = 2 * Math.PI * r;
  return (
    <section aria-labelledby="onboarding-heading" ref={root} className="relative flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-primary-200 bg-primary-50/60 px-5 py-4">
      <div className="flex items-center gap-4">
        <span aria-hidden="true" className="flex size-11 items-center justify-center rounded-xl bg-white text-primary-700 shadow-xs">
          <SplitIcon size={22} />
        </span>
        <div>
          <h2 id="onboarding-heading" className="font-semibold text-gray-850">
            <span className="text-primary-700">Complete</span> Onboarding
          </h2>
          <p className="text-sm text-gray-800">Verify your account to unlock splitting and get a dedicated account number.</p>
        </div>
      </div>
      <button type="button" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen((o) => !o)} className={buttonClass.primary}>
        Complete Onboarding <ArrowRight size={18} />
      </button>
      {open ? (
        <div id={panelId} role="dialog" aria-label="Complete onboarding" className="absolute top-full right-0 z-20 mt-2 w-full max-w-sm rounded-modal bg-offwhite-100 p-3 shadow-xl ring-1 ring-gray-100">
          <div className="flex items-center justify-between px-2 pb-2">
            <p className="text-gray-850">Complete Onboarding</p>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close onboarding steps" className="rounded p-0.5 text-gray-700 hover:bg-white">
              <CloseIcon size={18} />
            </button>
          </div>
          <div className="flex flex-col gap-3 rounded-2xl border border-gray-100 bg-white p-4">
            <div className="flex items-center justify-between gap-3 border-b border-gray-100 pb-4">
              <div>
                <p className="text-xl leading-tight font-semibold text-gray-850">Complete your account setup</p>
                <p className="mt-1 text-xs text-gray-800">Verify your identity to unlock splitting and get a dedicated account number.</p>
              </div>
              <div className="relative flex size-20 shrink-0 items-center justify-center">
                <svg viewBox="0 0 80 80" className="absolute inset-0 -rotate-90" aria-hidden="true">
                  <circle cx="40" cy="40" r={r} fill="none" stroke="var(--color-primary-50)" strokeWidth="12" />
                  <circle cx="40" cy="40" r={r} fill="none" stroke="var(--color-primary-500)" strokeWidth="12" strokeDasharray={`${(percent / 100) * c} ${c}`} />
                </svg>
                <span className="relative text-sm font-medium text-gray-850">{percent}%</span>
              </div>
            </div>
            <ol className="flex flex-col gap-3">
              {steps.map((s) => (
                <li key={s.title} className="flex items-center justify-between gap-3 rounded-xl border border-gray-100 p-3.5">
                  <div>
                    <p className="font-medium text-gray-850">{s.title}</p>
                    <p className="text-sm text-gray-800">{s.detail}</p>
                  </div>
                  {s.done ? (
                    <span className="flex items-center gap-1.5 rounded-full bg-gray-50 px-2.5 py-1 text-xs text-gray-700">
                      <CheckCircleIcon size={16} className="text-success-700" /> Done
                    </span>
                  ) : s.href ? (
                    <Link href={s.href} className={`${buttonClass.primary} !px-3 !py-1.5`}>
                      {s.status ? "Continue" : "Start"}
                      <span className="sr-only">: {s.title}</span>
                    </Link>
                  ) : (
                    <span className="text-xs text-gray-700">Locked</span>
                  )}
                </li>
              ))}
            </ol>
          </div>
        </div>
      ) : null}
    </section>
  );
}

export interface ActivityRow {
  id: string;
  href: string;
  name: string;
  type: "wallet" | "beneficiary";
  category: string | null;
  date: string;
  status: string;
  statusLabel?: string;
  amount: string;
  tone: "out" | "none";
}

const TABS = [
  { id: "all", label: "All Transactions" },
  { id: "wallet", label: "Wallets" },
  { id: "beneficiary", label: "Beneficiaries" },
] as const;

/** "Recent Activity & Splits" with the Figma search and segmented filter. */
export function RecentActivity({ rows, footer }: { rows: ActivityRow[]; footer: ReactNode }) {
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("all");
  const [query, setQuery] = useState("");
  const searchId = useId();
  const visible = useMemo(
    () =>
      rows.filter((r) => (tab === "all" || r.type === tab) && (!query.trim() || `${r.name} ${r.category ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()))),
    [rows, tab, query],
  );
  return (
    <section aria-labelledby="activity-heading" className="flex flex-col gap-3 rounded-2xl border border-gray-100 bg-offwhite-100 p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-3 px-1 sm:px-2">
        <h2 id="activity-heading" className="text-lg font-medium text-gray-850">
          Recent Activity &amp; Splits
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <SearchBox id={searchId} value={query} onChange={setQuery} label="Search activity" />
          <Segmented options={TABS} value={tab} onChange={setTab} label="Filter activity" />
        </div>
      </div>
      <div className={table.wrap}>
        <table className={`${table.table} min-w-[640px]`}>
          <caption className="sr-only">Recent split allocations</caption>
          <thead>
            <tr>
              <th scope="col" className={table.th}>Destination / Rule</th>
              <th scope="col" className={table.th}>Category</th>
              <th scope="col" className={table.th}>Date</th>
              <th scope="col" className={table.th}>Status</th>
              <th scope="col" className={table.th}>Amount</th>
              <th scope="col" className={table.th}><span className="sr-only">Details</span></th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 ? (
              <tr className={table.tr}>
                <td colSpan={6}>
                  {rows.length === 0 ? (
                    <EmptyState title="No activity yet">Activities will be displayed here.</EmptyState>
                  ) : (
                    <EmptyState title="Nothing matches">Try another search or filter.</EmptyState>
                  )}
                </td>
              </tr>
            ) : (
              visible.map((r) => (
                <tr key={r.id} className={`${table.tr} hover:bg-offwhite-50`}>
                  <td className={table.td}>
                    <span className="flex items-center gap-2.5">
                      <SplitIcon size={16} className="shrink-0 text-primary-500" />
                      {r.name} <span className="sr-only">({r.type})</span>
                    </span>
                  </td>
                  <td className={table.td}>{r.category ? <Chip>{r.category}</Chip> : "—"}</td>
                  <td className={`${table.td} whitespace-nowrap`}>{r.date}</td>
                  <td className={table.td}>
                    <StatusPill status={r.status} label={r.statusLabel} />
                  </td>
                  <td className={`${table.td} whitespace-nowrap tabular-nums ${r.tone === "out" ? "text-primary-700" : "text-gray-700"}`}>{r.amount}</td>
                  <td className={`${table.td} w-10`}>
                    <Link href={r.href} aria-label={`Open split details for ${r.name}`} className="flex rounded p-1 text-gray-850 hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none">
                      <ChevronRight size={18} />
                    </Link>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 px-1 text-sm text-gray-700 sm:px-2">
        <span>
          Showing {visible.length} of {rows.length} activity entries
        </span>
        {footer}
      </div>
    </section>
  );
}
