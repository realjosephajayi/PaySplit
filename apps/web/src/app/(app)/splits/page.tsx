import { formatNaira, formatPercent, SKIP_REASON_LABEL } from "@paysplit/core";
import { listAllocationActivity, listExecutions, listSalaryPayments, previewRunNow } from "@paysplit/db";
import type { Metadata } from "next";
import Link from "next/link";
import { PageBody } from "@/components/app-shell";
import { ChevronRight } from "@/components/icons";
import { EmptyState, Panel, StatusPill, formatDayTime, table } from "@/components/ui";
import { requireVerifiedUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { categoryLabel } from "@/lib/wallet-style";
import { ConfirmRunNow } from "./confirm-run-now";
import { TransactionsView, type TxRow } from "./transactions-view";

export const metadata: Metadata = { title: "Transactions · PaySplit" };

const longTime = (d: Date) =>
  `${d.toLocaleDateString("en-US", { timeZone: "Africa/Lagos", month: "short", day: "numeric", year: "numeric" })} at ${d.toLocaleTimeString("en-US", { timeZone: "Africa/Lagos", hour: "2-digit", minute: "2-digit" })}`;

/**
 * The Figma "Transactions" frame (FR-22, FR-23): every salary received, wallet
 * allocation and beneficiary transfer, with the receipt panel and a CSV
 * statement. Run Now (FR-18) and the split history (FR-20) sit with it.
 */
export default async function TransactionsPage() {
  const user = await requireVerifiedUser("/splits");
  const db = getDb();
  const [preview, runs, payments, activity] = await Promise.all([
    previewRunNow(db, user.id),
    listExecutions(db, user.id, 50),
    listSalaryPayments(db, user.id, 100),
    listAllocationActivity(db, user.id, 300),
  ]);

  const rows: TxRow[] = [];
  for (const { payment: p, executionId } of payments) {
    rows.push({
      id: `salary-${p.id}`,
      type: "salary",
      reference: p.providerReference,
      description: `Transfer from ${p.senderName ?? "employer"}`,
      destination: "Your salary account",
      category: "Salary",
      date: formatDayTime(p.paidAt),
      timestamp: longTime(p.paidAt),
      iso: p.paidAt.toISOString(),
      status: p.status === "reversed" ? "reversed" : "received",
      amount: `+${formatNaira(p.amountKobo, { kobo: "auto" })}`,
      amountKobo: p.amountKobo.toString(),
      source: `${p.senderName ?? "Unknown sender"}${p.senderBank ? `, ${p.senderBank}` : ""}${p.livemode ? "" : " (test mode)"}`,
      rule: null,
      providerReference: p.providerTransactionId,
      failureReason: null,
      splitHref: executionId ? `/splits/${executionId}` : null,
    });
  }
  for (const { allocation: a, startedAt, executionReference, category, latestTransfer, beneficiaryBank, beneficiaryAccountLast4 } of activity) {
    if (a.status === "skipped") continue; // nothing moved; the split details show skipped rules and why
    const wallet = a.destinationType === "wallet";
    const at = latestTransfer?.createdAt ?? startedAt;
    rows.push({
      id: a.id,
      type: wallet ? "wallet" : "beneficiary",
      reference: wallet ? executionReference : (latestTransfer?.idempotencyKey ?? executionReference),
      description: wallet ? `${a.destinationName} Wallet` : `Transfer to ${a.destinationName}`,
      destination: wallet ? `${a.destinationName} (wallet)` : `${a.destinationName}${beneficiaryBank ? `, ${beneficiaryBank}` : ""}${beneficiaryAccountLast4 ? ` ••••${beneficiaryAccountLast4}` : ""}`,
      category: categoryLabel(category ?? "other"),
      date: formatDayTime(at),
      timestamp: longTime(at),
      iso: at.toISOString(),
      status: wallet ? a.status : (latestTransfer?.status ?? a.status),
      amount: `-${formatNaira(a.allocatedKobo, { kobo: "auto" })}`,
      amountKobo: (-a.allocatedKobo).toString(),
      source: "Your salary account",
      rule: `${a.ruleName} (priority ${a.priority}, ${a.method === "fixed" ? "fixed" : `${formatPercent(a.percentBps ?? 0)} of salary`})`,
      providerReference: latestTransfer?.providerTransferCode ?? null,
      failureReason:
        latestTransfer?.status === "failed" || latestTransfer?.status === "reversed"
          ? `${latestTransfer.failureReason ?? "The transfer did not go through."} The money is back in your salary account.`
          : latestTransfer?.status === "retrying"
            ? "We are confirming this transfer with the bank. It is not failed; nothing will be sent twice."
            : null,
      splitHref: `/splits/${a.executionId}`,
    });
  }
  rows.sort((x, y) => (x.iso < y.iso ? 1 : x.iso > y.iso ? -1 : 0)); // ISO times sort as text, newest first

  return (
    <PageBody>
      <TransactionsView rows={rows}>
      {preview.eligible ? (
        <Panel title="Run Now" id="run-now-heading" className="[&_h2]:scroll-mt-36 md:[&_h2]:scroll-mt-24">
          <div className="flex flex-col gap-4 rounded-xl border border-gray-100 bg-white p-4 sm:p-5">
            <p className="text-gray-800">
              Review this split of the salary payment of <strong>{formatNaira(preview.payment.amountKobo)}</strong> received {formatDayTime(preview.payment.paidAt)}. Nothing moves until you confirm.
            </p>
            <div className="overflow-x-auto">
              <table className={`${table.table} min-w-[640px]`}>
                <caption className="sr-only">Expected allocations</caption>
                <thead>
                  <tr>
                    <th scope="col" className={table.th}>Order</th>
                    <th scope="col" className={table.th}>Rule and destination</th>
                    <th scope="col" className={table.th}>Rule</th>
                    <th scope="col" className={`${table.th} text-right`}>Requested</th>
                    <th scope="col" className={`${table.th} text-right`}>Available</th>
                    <th scope="col" className={table.th}>Outcome</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.plan.allocations.map((a) => (
                    <tr key={a.ruleId} className={table.tr}>
                      <td className={table.td}>{a.position}</td>
                      <td className={table.td}>
                        {a.ruleName} → {preview.destinationNames[a.ruleId]} <span className="text-gray-700">({a.destinationType})</span>
                      </td>
                      <td className={table.td}>
                        P{a.priority} · {a.allocation.method === "fixed" ? "Fixed" : formatPercent(a.allocation.basisPoints)}
                      </td>
                      <td className={`${table.td} text-right tabular-nums`}>{formatNaira(a.requestedKobo)}</td>
                      <td className={`${table.td} text-right tabular-nums`}>{formatNaira(a.availableKobo)}</td>
                      <td className={table.td}>{a.outcome === "allocated" ? <StatusPill status="successful" label="Will allocate" /> : <StatusPill status="skipped" label={SKIP_REASON_LABEL[a.skipReason!]} />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              {(
                [
                  ["To wallets", preview.plan.totalToWalletsKobo],
                  ["To beneficiaries", preview.plan.totalToBeneficiariesKobo],
                  ["Total allocated", preview.plan.totalAllocatedKobo],
                  ["Stays in salary account", preview.plan.remainderKobo],
                ] as const
              ).map(([k, v]) => (
                <div key={k} className="rounded-xl bg-offwhite-100 p-3">
                  <dt className="text-gray-700">{k}</dt>
                  <dd className="text-lg font-semibold text-gray-850 tabular-nums">{formatNaira(v)}</dd>
                </div>
              ))}
            </dl>
            <ConfirmRunNow salaryPaymentId={preview.payment.id} planHash={preview.planHash} />
          </div>
        </Panel>
      ) : null}
      </TransactionsView>

      <Panel
        title="Split History"
        footer={!preview.eligible ? <span>Run Now: {preview.message} Free in your salary account: {formatNaira(preview.freeKobo)}.</span> : undefined}
      >
        <div className={table.wrap}>
          <table className={`${table.table} min-w-[820px]`}>
            <caption className="sr-only">Every split run with its totals (FR-20)</caption>
            <thead>
              <tr>
                <th scope="col" className={table.th}>Date</th>
                <th scope="col" className={table.th}>Trigger</th>
                <th scope="col" className={table.th}>Salary used</th>
                <th scope="col" className={table.th}>To wallets</th>
                <th scope="col" className={table.th}>To beneficiaries</th>
                <th scope="col" className={table.th}>Remaining</th>
                <th scope="col" className={table.th}>Status</th>
                <th scope="col" className={table.th}><span className="sr-only">Details</span></th>
              </tr>
            </thead>
            <tbody>
              {runs.length === 0 ? (
                <tr className={table.tr}>
                  <td colSpan={8}>
                    <EmptyState title="No splits yet">Your first split runs when your salary arrives.</EmptyState>
                  </td>
                </tr>
              ) : (
                runs.map(({ execution: e, payment: p }) => (
                  <tr key={e.id} className={`${table.tr} hover:bg-offwhite-50`}>
                    <td className={`${table.td} whitespace-nowrap`}>{formatDayTime(e.startedAt)}</td>
                    <td className={table.td}>{e.trigger === "automatic" ? "Automatic" : "Run Now"}</td>
                    <td className={`${table.td} tabular-nums`}>
                      {formatNaira(e.availableKobo, { kobo: "auto" })}
                      <span className="block text-xs text-gray-700">of {formatNaira(p.amountKobo, { kobo: "auto" })} received</span>
                    </td>
                    <td className={`${table.td} tabular-nums`}>{formatNaira(e.totalToWalletsKobo, { kobo: "auto" })}</td>
                    <td className={`${table.td} tabular-nums`}>{formatNaira(e.totalToBeneficiariesKobo, { kobo: "auto" })}</td>
                    <td className={`${table.td} tabular-nums`}>{formatNaira(e.remainderKobo, { kobo: "auto" })}</td>
                    <td className={table.td}>
                      <StatusPill status={e.status} />
                    </td>
                    <td className={`${table.td} w-10`}>
                      <Link href={`/splits/${e.id}`} aria-label={`Split details for ${formatDayTime(e.startedAt)}`} className="flex rounded p-1 hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none">
                        <ChevronRight size={18} />
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Panel>
    </PageBody>
  );
}
