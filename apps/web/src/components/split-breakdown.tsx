import { formatNaira, formatPercent, SKIP_REASON_LABEL } from "@paysplit/core";
import type { getExecution } from "@paysplit/db";
import { ActionButton } from "@/components/action-button";
import { StatusPill, formatDayTime, table } from "@/components/ui";

type Run = NonNullable<Awaited<ReturnType<typeof getExecution>>>;

/**
 * A run's breakdown (FR-20, FR-32): each rule's requested and allocated
 * amount, status or skip reason, and the remaining salary. Pending and failed
 * transfers show their latest status, never "successful" before it is.
 */
export function SplitBreakdown({ run, retry = false }: { run: Run; retry?: boolean }) {
  const { execution: e, payment: p, allocations } = run;
  const settled = (status: string) => allocations.filter((a) => a.allocation.status === status).reduce((s, a) => s + a.allocation.allocatedKobo, 0n);
  const totals: [string, string][] = [
    ["Trigger", e.trigger === "automatic" ? "Automatic (salary received)" : "Run Now"],
    ["Salary received", `${formatNaira(p.amountKobo)}${p.livemode ? "" : " (test mode)"}`],
    ["Available to split", formatNaira(e.availableKobo)],
    ["Allocated successfully", formatNaira(settled("successful"))],
    ["Pending confirmation", formatNaira(settled("pending"))],
    ["Remaining in salary account", formatNaira(e.remainderKobo + settled("failed"))],
  ];
  return (
    <section aria-labelledby="breakdown-heading" className="flex flex-col gap-4 rounded-3xl border border-gray-100 bg-white p-3 shadow-xs sm:p-4">
      <div className="stat-wash flex flex-col gap-5 rounded-2xl p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="breakdown-heading" className="text-sm text-gray-800">
              Split of {formatDayTime(e.startedAt)}
            </h2>
            <p className="text-3xl font-medium text-gray-850 tabular-nums">{formatNaira(e.totalAllocatedKobo)}</p>
            <p className="text-sm text-gray-700">allocated from {formatNaira(p.amountKobo)}</p>
          </div>
          <StatusPill status={e.status} />
        </div>
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
          {totals.map(([k, v]) => (
            <div key={k} className="rounded-xl bg-white/70 p-3">
              <dt className="text-gray-700">{k}</dt>
              <dd className="font-semibold text-gray-850 tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="text-xs text-gray-700">
          Provider reference {p.providerReference} · run {e.reference}
        </p>
      </div>
      <div className="flex flex-col gap-3 rounded-2xl border border-gray-100 bg-offwhite-100 p-3 sm:p-4">
        <h3 className="px-1 text-lg font-medium text-gray-850 sm:px-2">Allocation breakdown</h3>
        <div className={table.wrap}>
          <table className={`${table.table} min-w-[760px]`}>
            <caption className="sr-only">Allocation breakdown in execution order</caption>
            <thead>
              <tr>
                <th scope="col" className={table.th}>Priority</th>
                <th scope="col" className={table.th}>Rule</th>
                <th scope="col" className={table.th}>Destination</th>
                <th scope="col" className={`${table.th} text-right`}>Requested</th>
                <th scope="col" className={`${table.th} text-right`}>Allocated</th>
                <th scope="col" className={table.th}>Status</th>
              </tr>
            </thead>
            <tbody>
              {allocations.map(({ allocation: a, transfers }) => {
                const latest = transfers.at(-1);
                return (
                  <tr key={a.id} className={`${table.tr} align-top`}>
                    <td className={table.td}>{a.priority}</td>
                    <td className={table.td}>
                      {a.ruleName}
                      <span className="block text-xs text-gray-700">{a.method === "fixed" ? "Fixed" : `${formatPercent(a.percentBps ?? 0)} of salary`}</span>
                    </td>
                    <td className={table.td}>
                      {a.destinationName} <span className="text-gray-700">({a.destinationType})</span>
                    </td>
                    <td className={`${table.td} text-right tabular-nums`}>{formatNaira(a.requestedKobo)}</td>
                    <td className={`${table.td} text-right tabular-nums`}>{a.status === "skipped" ? formatNaira(0n) : formatNaira(a.allocatedKobo)}</td>
                    <td className={table.td}>
                      <div className="flex flex-col gap-1">
                        <StatusPill status={a.status} label={a.status === "skipped" ? SKIP_REASON_LABEL[a.skipReason ?? "insufficient_funds"] : undefined} />
                        {a.status === "skipped" ? <span className="text-xs text-gray-700">Available when its turn came: {formatNaira(a.availableKobo)}</span> : null}
                        {transfers.map((t) => (
                          <span key={t.id} className="text-xs text-gray-700">
                            Attempt {t.attempt}: {t.status}
                            {t.failureReason ? ` · ${t.failureReason}` : ""} · ref {t.idempotencyKey}
                          </span>
                        ))}
                        {retry && latest && (latest.status === "failed" || latest.status === "reversed") ? (
                          <ActionButton path={`/transfers/${latest.id}/retry`} busyLabel="Retrying…" variant="secondary" confirmText={`Send ${formatNaira(latest.amountKobo)} again to ${a.destinationName} as a new transfer?`}>
                            Retry transfer
                          </ActionButton>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
