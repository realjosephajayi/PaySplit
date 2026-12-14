"use client";

import { useId, useState } from "react";
import { ActionButton } from "@/components/action-button";
import { SearchBox, Segmented } from "@/components/controls";
import { PlayIcon, PlusIcon } from "@/components/icons";
import { EmptyState, StatusPill, buttonClass, table } from "@/components/ui";
import { ActivateRuleModal, RuleModal, type DestinationOption, type RuleSummary } from "./rule-form";

export interface RuleRow extends RuleSummary {
  method: string;
  created: string;
  allocatedThisMonth: string;
}

/** The "+ Add New Rule" button and the Create Split Rule modal. */
export function AddRule({
  wallets,
  beneficiaries,
  initial,
}: {
  wallets: DestinationOption[];
  beneficiaries: DestinationOption[];
  initial: { type: "wallet" | "beneficiary"; destinationId: string } | null;
}) {
  const [open, setOpen] = useState(initial !== null);
  return (
    <>
      <button type="button" className={`${buttonClass.primary} h-14 px-6`} onClick={() => setOpen(true)}>
        <PlusIcon size={18} /> Add New Rule
      </button>
      <RuleModal open={open} onClose={() => setOpen(false)} wallets={wallets} beneficiaries={beneficiaries} initial={initial} />
    </>
  );
}

/** FR-17: "All Salary Rules" in execution order, with search, status filter, pause and activate. */
export function RulesTable({ rules }: { rules: RuleRow[] }) {
  const [filter, setFilter] = useState<"all" | "active" | "paused">("all");
  const [query, setQuery] = useState("");
  const [activating, setActivating] = useState<RuleSummary | null>(null);
  const searchId = useId();
  const q = query.trim().toLowerCase();
  const visible = rules.filter((r) => (filter === "all" || (filter === "paused" ? r.status !== "active" : r.status === "active")) && (!q || `${r.name} ${r.destination}`.toLowerCase().includes(q)));

  return (
    <section aria-labelledby="rules-heading" className="flex flex-col gap-3 rounded-2xl border border-gray-100 bg-offwhite-100 p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-3 px-1 sm:px-2">
        <h2 id="rules-heading" className="text-lg font-medium text-gray-850">
          All Salary Rules
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <SearchBox id={searchId} value={query} onChange={setQuery} label="Search rules" />
          <Segmented
            label="Filter by status"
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
        <table className={`${table.table} min-w-[920px]`}>
          <caption className="sr-only">Your split rules in execution order: priority 1 runs first; ties go to the rule created first.</caption>
          <thead>
            <tr>
              <th scope="col" className={table.th}>Priority</th>
              <th scope="col" className={table.th}>Rule Name</th>
              <th scope="col" className={table.th}>Destination</th>
              <th scope="col" className={table.th}>Method</th>
              <th scope="col" className={table.th}>Date Created</th>
              <th scope="col" className={table.th}>Allocated This Month</th>
              <th scope="col" className={table.th}>Status</th>
              <th scope="col" className={table.th}>Action</th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 ? (
              <tr className={table.tr}>
                <td colSpan={8}>
                  {rules.length === 0 ? (
                    <EmptyState title="No rules yet">Add a rule to send part of your salary to a wallet or beneficiary.</EmptyState>
                  ) : (
                    <EmptyState title="Nothing matches">Try another search or filter.</EmptyState>
                  )}
                </td>
              </tr>
            ) : (
              visible.map((r) => (
                <tr key={r.id} className={`${table.tr} hover:bg-offwhite-50`}>
                  <td className={`${table.td} font-medium`}>{r.priority}</td>
                  <td className={table.td}>{r.name}</td>
                  <td className={table.td}>{r.destination}</td>
                  <td className={`${table.td} tabular-nums`}>{r.method}</td>
                  <td className={`${table.td} whitespace-nowrap`}>{r.created}</td>
                  <td className={`${table.td} font-semibold tabular-nums`}>{r.allocatedThisMonth}</td>
                  <td className={table.td}>
                    <StatusPill status={r.status} />
                  </td>
                  <td className={table.td}>
                    {r.status === "active" ? (
                      <ActionButton path={`/rules/${r.id}/pause`} busyLabel="Pausing…" variant="secondary">
                        Pause<span className="sr-only"> {r.name}</span>
                      </ActionButton>
                    ) : (
                      <button type="button" className={`${buttonClass.secondary} !px-3 !py-2`} onClick={() => setActivating(r)}>
                        <PlayIcon size={14} />
                        {r.status === "paused" ? "Resume" : "Activate"}
                        <span className="sr-only"> {r.name}</span>
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <div className="px-1 text-sm text-gray-700 sm:px-2">
        Showing {visible.length} of {rules.length} rules
      </div>
      <ActivateRuleModal rule={activating} onClose={() => setActivating(null)} />
    </section>
  );
}
