"use client";

import Link from "next/link";
import { useId, useMemo, useState } from "react";
import { Pager, SearchBox, Segmented } from "@/components/controls";
import { ArrowRight, ChevronRight, PlusIcon, SplitIcon } from "@/components/icons";
import { Chip, EmptyState, StatusPill, buttonClass, table } from "@/components/ui";
import { CategoryTile, walletStyle } from "@/lib/wallet-style";
import { BeneficiaryModal, WalletModal } from "./forms";

export interface WalletCard {
  id: string;
  name: string;
  category: string;
  categoryLabel: string;
  balance: string;
  target: string | null;
  /** 0–100, rounded down; null without a target. */
  percent: number | null;
  created: string;
}

export interface WalletActivityRow {
  id: string;
  walletId: string;
  reference: string;
  name: string;
  category: string;
  date: string;
  status: string;
  statusLabel?: string;
  amount: string;
  href: string;
}

export interface BeneficiaryRow {
  id: string;
  name: string;
  accountName: string;
  bankName: string;
  accountMasked: string;
  category: string;
  ruleStatus: "active" | "paused" | "draft" | null;
  nextSplit: string;
}

const PAGE = 10;

/** FR-09 to FR-12 laid out as the Figma "Destinations" frames (Wallets and Beneficiary tabs). */
export function DestinationsView({
  wallets,
  activity,
  beneficiaries,
  walletCategories,
  beneficiaryCategories,
  initialTab,
  initialCreate,
}: {
  wallets: WalletCard[];
  activity: WalletActivityRow[];
  beneficiaries: BeneficiaryRow[];
  walletCategories: string[];
  beneficiaryCategories: string[];
  initialTab: "wallets" | "beneficiaries";
  initialCreate: "wallet" | "beneficiary" | null;
}) {
  const [tab, setTab] = useState(initialTab);
  const [modal, setModal] = useState<"wallet" | "beneficiary" | null>(initialCreate);

  return (
    <div className="flex flex-col gap-4 rounded-3xl border border-gray-100 bg-white p-3 shadow-xs sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Destination type" className="flex rounded-xl bg-gray-50 p-1">
          {(
            [
              ["wallets", "Wallets"],
              ["beneficiaries", "Beneficiary"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              id={`tab-${id}`}
              role="tab"
              type="button"
              aria-selected={tab === id}
              aria-controls={`panel-${id}`}
              onClick={() => setTab(id)}
              className={`rounded-lg px-3 py-1.5 text-sm transition focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none ${
                tab === id ? "bg-gray-150 font-medium text-gray-850" : "text-gray-700 hover:text-gray-850"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {tab === "wallets" ? (
          <button type="button" className={buttonClass.primary} onClick={() => setModal("wallet")}>
            <PlusIcon size={18} /> Create Wallet
          </button>
        ) : (
          <button type="button" className={buttonClass.primary} onClick={() => setModal("beneficiary")}>
            <PlusIcon size={18} /> Add beneficiary
          </button>
        )}
      </div>

      {tab === "wallets" ? (
        <div id="panel-wallets" role="tabpanel" aria-labelledby="tab-wallets" className="flex flex-col gap-4">
          <WalletsPanel wallets={wallets} activity={activity} onCreate={() => setModal("wallet")} />
        </div>
      ) : (
        <div id="panel-beneficiaries" role="tabpanel" aria-labelledby="tab-beneficiaries" className="flex flex-col gap-4">
          <BeneficiariesPanel rows={beneficiaries} onCreate={() => setModal("beneficiary")} />
        </div>
      )}

      <WalletModal open={modal === "wallet"} onClose={() => setModal(null)} categories={walletCategories} />
      <BeneficiaryModal open={modal === "beneficiary"} onClose={() => setModal(null)} categories={beneficiaryCategories} />
    </div>
  );
}

function WalletsPanel({ wallets, activity, onCreate }: { wallets: WalletCard[]; activity: WalletActivityRow[]; onCreate: () => void }) {
  const [walletFilter, setWalletFilter] = useState<string | null>(null);
  const [direction, setDirection] = useState<"all" | "in" | "out">("all");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const searchId = useId();

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return activity.filter(
      (r) =>
        (!walletFilter || r.walletId === walletFilter) &&
        direction !== "out" && // wallet activity is money in; moving money out of a wallet is not built yet
        (!q || `${r.reference} ${r.name} ${r.category}`.toLowerCase().includes(q)),
    );
  }, [activity, walletFilter, direction, query]);
  const pages = Math.max(1, Math.ceil(visible.length / PAGE));
  const current = Math.min(page, pages - 1);
  const shown = visible.slice(current * PAGE, current * PAGE + PAGE);
  const filtered = wallets.find((w) => w.id === walletFilter);

  return (
    <>
      {wallets.length === 0 ? (
        <div className="rounded-2xl border border-gray-100 bg-offwhite-100">
          <EmptyState
            title="No wallet yet"
            action={
              <button type="button" className={buttonClass.primary} onClick={onCreate}>
                <PlusIcon size={18} /> Create Wallet
              </button>
            }
          >
            You have no wallet to display yet. Create a wallet to start saving from your salary.
          </EmptyState>
        </div>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {wallets.map((w) => {
            const { accent } = walletStyle(w.category);
            return (
              <li key={w.id} id={`wallet-${w.id}`} className={`flex scroll-mt-24 flex-col gap-5 rounded-2xl border border-white p-6 ${accent.wash}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <CategoryTile category={w.category} size={52} />
                    <div>
                      <h3 className="text-lg font-medium text-gray-850">{w.name}</h3>
                      <p className="text-sm text-gray-800">{w.categoryLabel}</p>
                    </div>
                  </div>
                  <p className="shrink-0 text-2xl font-medium text-gray-850 tabular-nums">{w.balance}</p>
                </div>
                {w.target && w.percent !== null ? (
                  <div className="flex flex-col gap-1.5">
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-800">Target: {w.target}</span>
                      <span className="font-semibold text-gray-850">{w.percent}%</span>
                    </div>
                    <div
                      role="progressbar"
                      aria-label={`${w.name} progress to target`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={w.percent}
                      className="relative h-6 rounded-full bg-gray-100"
                    >
                      <div className="stripe-fill h-full rounded-full" style={{ width: `${Math.max(w.percent, 4)}%` }} />
                      <span
                        aria-hidden="true"
                        className="absolute top-1/2 size-10 -translate-x-1/2 -translate-y-1/2 rounded-full border border-gray-200 bg-radial-[at_30%_30%] from-white to-gray-300 shadow-md"
                        style={{ left: `${Math.min(Math.max(w.percent, 4), 97)}%` }}
                      />
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-gray-800">No target amount</p>
                )}
                <div className="flex items-center justify-between border-t border-dashed border-gray-200 pt-4 text-sm">
                  <span className="text-gray-700">
                    Created: <span className="text-gray-800">{w.created}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setWalletFilter(w.id);
                      setPage(0);
                      document.getElementById("wallet-activity")?.scrollIntoView({ behavior: "smooth", block: "start" });
                    }}
                    className="flex items-center gap-1 rounded font-medium text-gray-850 hover:underline focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none"
                  >
                    View wallet <ArrowRight size={16} />
                    <span className="sr-only">activity for {w.name}</span>
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <section id="wallet-activity" aria-labelledby="wallet-activity-heading" className="flex scroll-mt-24 flex-col gap-3 rounded-2xl border border-gray-100 bg-offwhite-100 p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 px-1 sm:px-2">
          <h2 id="wallet-activity-heading" className="flex flex-wrap items-center gap-2 text-lg font-medium text-gray-850">
            {filtered ? `${filtered.name} Activity` : "All Wallet Activity"}
            {filtered ? (
              <button type="button" onClick={() => setWalletFilter(null)} className="rounded text-sm font-normal text-primary-700 hover:underline focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none">
                Show all wallets
              </button>
            ) : null}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <SearchBox id={searchId} value={query} onChange={(v) => (setQuery(v), setPage(0))} label="Search wallet activity" />
            <Segmented
              label="Filter by direction"
              value={direction}
              onChange={(v) => (setDirection(v), setPage(0))}
              options={[
                { id: "all", label: "All" },
                { id: "in", label: "Money in" },
                { id: "out", label: "Money out" },
              ]}
            />
          </div>
        </div>
        <div className={table.wrap}>
          <table className={`${table.table} min-w-[760px]`}>
            <caption className="sr-only">Money moved into your wallets by split rules</caption>
            <thead>
              <tr>
                <th scope="col" className={table.th}>Reference</th>
                <th scope="col" className={table.th}>Destination</th>
                <th scope="col" className={table.th}>Category</th>
                <th scope="col" className={table.th}>Date</th>
                <th scope="col" className={table.th}>Status</th>
                <th scope="col" className={table.th}>Amount</th>
                <th scope="col" className={table.th}><span className="sr-only">Details</span></th>
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 ? (
                <tr className={table.tr}>
                  <td colSpan={7}>
                    {activity.length === 0 ? (
                      <EmptyState title="No wallet activity yet">Money moves into your wallets when a split runs.</EmptyState>
                    ) : direction === "out" ? (
                      <EmptyState title="No money out yet">Moving money from a wallet back to your salary account is not available yet.</EmptyState>
                    ) : (
                      <EmptyState title="Nothing matches">Try another search or filter.</EmptyState>
                    )}
                  </td>
                </tr>
              ) : (
                shown.map((r) => (
                  <tr key={r.id} className={`${table.tr} hover:bg-offwhite-50`}>
                    <td className={`${table.td} whitespace-nowrap tabular-nums`}>{r.reference}</td>
                    <td className={table.td}>
                      <span className="flex items-center gap-2.5">
                        <SplitIcon size={16} className="shrink-0 text-primary-500" />
                        {r.name}
                      </span>
                    </td>
                    <td className={table.td}>
                      <Chip>{r.category}</Chip>
                    </td>
                    <td className={`${table.td} whitespace-nowrap`}>{r.date}</td>
                    <td className={table.td}>
                      <StatusPill status={r.status} label={r.statusLabel} />
                    </td>
                    <td className={`${table.td} whitespace-nowrap text-success-700 tabular-nums`}>{r.amount}</td>
                    <td className={`${table.td} w-10`}>
                      <Link href={r.href} aria-label={`Open split details for ${r.reference}`} className="flex rounded p-1 hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none">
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
            Showing {shown.length} of {visible.length} activity entries
          </span>
          <Pager page={current} pages={pages} onPage={setPage} />
        </div>
      </section>
    </>
  );
}

function BeneficiariesPanel({ rows, onCreate }: { rows: BeneficiaryRow[]; onCreate: () => void }) {
  const [filter, setFilter] = useState<"all" | "active" | "paused">("all");
  const [query, setQuery] = useState("");
  const searchId = useId();
  const visible = rows.filter((r) => {
    const q = query.trim().toLowerCase();
    return (filter === "all" || r.ruleStatus === filter) && (!q || `${r.name} ${r.accountName} ${r.bankName} ${r.category}`.toLowerCase().includes(q));
  });
  return (
    <section aria-labelledby="ben-heading" className="flex flex-col gap-3 rounded-2xl border border-gray-100 bg-offwhite-100 p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-3 px-1 sm:px-2">
        <h2 id="ben-heading" className="text-lg font-medium text-gray-850">
          All Beneficiary
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <SearchBox id={searchId} value={query} onChange={setQuery} label="Search beneficiaries" />
          <Segmented
            label="Filter by rule status"
            value={filter}
            onChange={setFilter}
            options={[
              { id: "all", label: "All" },
              { id: "active", label: "Active" },
              { id: "paused", label: "Paused" },
            ]}
          />
        </div>
      </div>
      <div className={table.wrap}>
        <table className={`${table.table} min-w-[760px]`}>
          <caption className="sr-only">Your beneficiaries. Account numbers are masked.</caption>
          <thead>
            <tr>
              <th scope="col" className={table.th}>Recipient / Entity</th>
              <th scope="col" className={table.th}>Bank Name</th>
              <th scope="col" className={table.th}>Account Number</th>
              <th scope="col" className={table.th}>Category</th>
              <th scope="col" className={table.th}>Next split</th>
              <th scope="col" className={`${table.th} text-right`}>Rule</th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 ? (
              <tr className={table.tr}>
                <td colSpan={6}>
                  {rows.length === 0 ? (
                    <EmptyState
                      title="No beneficiary yet"
                      action={
                        <button type="button" className={buttonClass.primary} onClick={onCreate}>
                          <PlusIcon size={18} /> Add beneficiary
                        </button>
                      }
                    >
                      Add a person or account you send money to every month.
                    </EmptyState>
                  ) : (
                    <EmptyState title="Nothing matches">Try another search or filter.</EmptyState>
                  )}
                </td>
              </tr>
            ) : (
              visible.map((r) => (
                <tr key={r.id} className={`${table.tr} hover:bg-offwhite-50`}>
                  <td className={table.td}>
                    {r.name}
                    {r.name !== r.accountName ? <span className="block text-xs text-gray-700">{r.accountName}</span> : null}
                  </td>
                  <td className={table.td}>{r.bankName}</td>
                  <td className={`${table.td} tabular-nums`}>{r.accountMasked}</td>
                  <td className={table.td}>
                    <Chip>{r.category}</Chip>
                  </td>
                  <td className={`${table.td} font-medium`}>{r.nextSplit}</td>
                  <td className={`${table.td} text-right`}>
                    {r.ruleStatus ? (
                      <Link href="/rules" className="inline-flex rounded focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none">
                        <StatusPill status={r.ruleStatus} />
                        <span className="sr-only"> rule: view on Split Rules</span>
                      </Link>
                    ) : (
                      <Link href={`/rules?create=1&type=beneficiary&destination=${r.id}`} className="text-sm font-medium text-primary-700 hover:underline">
                        Create rule<span className="sr-only"> for {r.name}</span>
                      </Link>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <div className="px-1 text-sm text-gray-700 sm:px-2">
        Showing {visible.length} of {rows.length} beneficiaries
      </div>
    </section>
  );
}
