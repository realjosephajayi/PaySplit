import { formatNaira, formatPercent } from "@paysplit/core";
import { getAdminSalaryHistory, getExecution, getPayinTarget, listAdminPayins } from "@paysplit/db";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/auto-refresh";
import { SplitBreakdown } from "@/components/split-breakdown";
import { EmptyState, Money, PageHeader, Panel, StatTile, StatusPill, formatDay, formatDayTime, linkClass, table } from "@/components/ui";
import { requireAdmin } from "@/lib/admin";
import { getDb } from "@/lib/db";
import { DEMO_BANK } from "@/lib/providers";
import { countryName, fullName, payDayLabel } from "../../rows";
import { AdminSplitLink } from "../../split-link";
import { PayinForm } from "./payin-form";
import { CancelPayin } from "./cancel-payin";

export const metadata: Metadata = { title: "User · PaySplit Admin" };

/**
 * FR-30, FR-32 as the Figma "Manage Users › user" frame: profile header,
 * totals, then the test pay-in, active rules, the latest split and salary
 * history. Nothing is shown as received or split until Paystack's webhook
 * has been processed.
 */
export default async function AdminUserPage(props: PageProps<"/admin/users/[id]">) {
  const { id } = await props.params;
  await requireAdmin(`/admin/users/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = getDb();
  const target = await getPayinTarget(db, id);
  if (!target) notFound();
  const { salaryPage } = await props.searchParams;
  const [payins, history] = await Promise.all([
    listAdminPayins(db, id),
    getAdminSalaryHistory(db, id, typeof salaryPage === "string" ? Number(salaryPage) : 1),
  ]);
  const { rows: salary, page, pages, receivedKobo, confirmedCount } = history;
  const historyHref = (n: number) => `/admin/users/${id}?salaryPage=${n}#salary-transactions`;
  const open = payins.find((p) => p.payin.status === "awaiting_payment");
  const latestRun = payins.find((p) => p.execution)?.execution;
  const run = latestRun ? await getExecution(db, latestRun.id, id) : null;
  const { profile, account } = target;
  const name = fullName(profile);
  const fixedKobo = target.activeRules.reduce((sum, r) => sum + (r.method === "fixed" ? (r.amountKobo ?? 0n) : 0n), 0n);
  const percentBps = target.activeRules.reduce((sum, r) => sum + (r.method === "percentage" ? (r.percentBps ?? 0) : 0), 0);

  return (
    <>
      <PageHeader title="Users" crumbs={[{ href: "/admin", label: "Dashboard" }, { href: "/admin/users", label: "Manage Users" }, { label: name }]} />

      <section aria-label="Profile" className="flex flex-wrap items-center gap-5 rounded-2xl bg-offwhite-100 p-5 sm:p-7">
        <span aria-hidden="true" className="flex size-16 shrink-0 items-center justify-center rounded-full bg-primary-800 text-2xl font-semibold text-white sm:size-18">
          {(profile.firstName || profile.email).slice(0, 1).toUpperCase()}
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="flex flex-wrap items-center gap-3 text-2xl font-normal text-gray-850 sm:text-[1.75rem]">
            {name}
            <StatusPill status={profile.kycStatus} label={profile.kycStatus === "approved" ? "Verified" : undefined} />
          </h2>
          <p className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-gray-850">
            <span className="text-lg break-all">{profile.email}</span>
            <span className="text-sm">Country: {countryName(profile.country)}</span>
            <span className="text-sm">Joined: {formatDay(profile.createdAt)}</span>
          </p>
        </div>
      </section>

      <section aria-label="Totals" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Active Split Rule" value={target.activeRules.length}>
          <span>
            {target.activeRules.length === 0 ? "Salary stays in the salary account" : `${formatNaira(fixedKobo)} fixed · ${formatPercent(percentBps)} of salary`}
          </span>
        </StatTile>
        <StatTile label="Salary Account" value={account?.accountNumber ?? <StatusPill status={account?.status ?? "none"} />}>
          <span>
            {account?.accountNumber
              ? `${account.bankName ?? "Paystack"} · ${account.accountName ?? ""}`
              : target.route === "test_checkout"
                ? "No dedicated account from Paystack; test salaries use Paystack checkout"
                : "Created after identity approval"}
          </span>
        </StatTile>
        <StatTile label="Expected Salary Date" value={payDayLabel(profile.expectedSalaryDay) ?? "Not set"}>
          <span>Informational only; salary arrival starts a split</span>
        </StatTile>
        <StatTile label="Salary Received" value={<Money kobo={receivedKobo} />}>
          <span>
            {confirmedCount} confirmed {confirmedCount === 1 ? "payment" : "payments"}
          </span>
        </StatTile>
      </section>

      <Panel title="Test salary pay-in" id="test-pay-in">
        <div className="rounded-xl border border-gray-100 bg-white p-4 sm:p-6">
          {!target.eligible ? (
            <p role="status" className="text-gray-800">
              Not eligible: {profile.kycStatus !== "approved" ? "the user's identity is not verified." : "the user has no salary account yet."}
            </p>
          ) : open ? (
            <div className="flex flex-col gap-3">
              <p className="font-medium text-gray-850">
                Waiting for Paystack to confirm <Money kobo={open.payin.amountKobo} />.
              </p>
              {target.route === "test_checkout" ? (
                <p className="text-sm text-gray-800">
                  This test payment uses Paystack checkout. If you closed checkout without paying, cancel this request before starting another.
                </p>
              ) : (
              <ol className="list-decimal space-y-1 pl-5 text-sm text-gray-800">
                <li>
                  Open the Paystack demo bank:{" "}
                  <a href={DEMO_BANK.url} target="_blank" rel="noreferrer" className="font-medium text-primary-700 underline">
                    {DEMO_BANK.url}
                  </a>
                </li>
                <li>
                  Sign in with demo account <strong>{DEMO_BANK.accountNumber}</strong> and PIN <strong>{DEMO_BANK.pin}</strong> (Paystack&apos;s public test values).
                </li>
                <li>
                  Transfer <strong>{formatNaira(open.payin.amountKobo)}</strong> to <strong>{account?.accountNumber}</strong> ({account?.bankName}).
                </li>
                <li>Paystack sends charge.success to PaySplit. The split appears below once it is processed.</li>
              </ol>
              )}
              <CancelPayin
                key={open.payin.id}
                payinId={open.payin.id}
                amount={formatNaira(open.payin.amountKobo)}
                recipient={name}
                isCheckout={target.route === "test_checkout"}
              />
              <AutoRefresh label="Waiting for the payment." />
              <PayinForm userId={id} route={target.route ?? "demo_bank"} />
            </div>
          ) : (
            <PayinForm userId={id} route={target.route ?? "demo_bank"} />
          )}
        </div>
      </Panel>

      <Panel title="Active split rules">
        {target.activeRules.length === 0 ? (
          <div className={`${table.wrap} p-6`}>
            <EmptyState title="No active rules">A pay-in will be recorded, and the salary stays in the salary account.</EmptyState>
          </div>
        ) : (
          <div className={table.wrap}>
            <table className={`${table.table} min-w-[520px]`}>
              <caption className="sr-only">Active split rules in the order they are funded</caption>
              <thead>
                <tr>
                  <th scope="col" className={table.th}>Priority</th>
                  <th scope="col" className={table.th}>Rule name</th>
                  <th scope="col" className={table.th}>Destination</th>
                  <th scope="col" className={table.th}>Amount</th>
                </tr>
              </thead>
              <tbody>
                {target.activeRules.map((r) => (
                  <tr key={r.id} className={table.tr}>
                    <td className={table.td}>{r.priority}</td>
                    <td className={table.td}>{r.name}</td>
                    <td className={`${table.td} capitalize`}>{r.destinationType}</td>
                    <td className={`${table.td} whitespace-nowrap tabular-nums`}>
                      {r.method === "fixed" ? formatNaira(r.amountKobo ?? 0n) : `${formatPercent(r.percentBps ?? 0)} of salary`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {run ? <SplitBreakdown run={run} /> : null}

      <Panel
        title="Salary transactions"
        className="[&_h2]:scroll-mt-36 md:[&_h2]:scroll-mt-24"
        id="salary-transactions"
        footer={pages > 1 ? (
          <nav aria-label="Salary history pages" className="flex items-center gap-4">
            {page > 1 ? <Link href={historyHref(page - 1)} className={linkClass}>Newer payments</Link> : null}
            <span>Page {page} of {pages}</span>
            {page < pages ? <Link href={historyHref(page + 1)} className={linkClass}>Older payments</Link> : null}
          </nav>
        ) : null}
      >
        {salary.length === 0 ? (
          <div className={`${table.wrap} p-6`}>
            <EmptyState title="No salary received yet" />
          </div>
        ) : (
          <div className={table.wrap}>
            <table className={`${table.table} min-w-[720px]`}>
              <caption className="sr-only">Salary payments, newest first</caption>
              <thead>
                <tr>
                  <th scope="col" className={table.th}>Reference</th>
                  <th scope="col" className={table.th}>Date</th>
                  <th scope="col" className={table.th}>Amount</th>
                  <th scope="col" className={table.th}>Split</th>
                  <th scope="col" className={table.th}>Trigger</th>
                </tr>
              </thead>
              <tbody>
                {salary.map(({ payment, execution }) => (
                  <tr key={payment.id} className={table.tr}>
                    <td className={`${table.td} max-w-48 truncate`} title={payment.providerReference}>{payment.providerReference}</td>
                    <td className={`${table.td} whitespace-nowrap`}>{formatDayTime(payment.paidAt)}</td>
                    <td className={`${table.td} whitespace-nowrap text-success-700`}>
                      +<Money kobo={payment.amountKobo} />
                      {payment.livemode ? null : <span className="block text-xs text-gray-700">Test mode</span>}
                    </td>
                    <td className={table.td}>
                      {payment.status !== "confirmed" ? (
                        <StatusPill status={payment.status} />
                      ) : execution ? (
                        <StatusPill status={execution.status} />
                      ) : (
                        <StatusPill status="awaiting_payment" label="Not split: same pay cycle, waits for Run Now" />
                      )}
                      {execution ? <AdminSplitLink userId={id} runId={execution.id} reference={payment.providerReference} /> : null}
                    </td>
                    <td className={table.td}>{execution ? (execution.trigger === "automatic" ? "Automatic" : "Run Now") : "None"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel title="Pay-in history">
        {payins.length === 0 ? (
          <div className={`${table.wrap} p-6`}>
            <EmptyState title="No test pay-ins for this user" />
          </div>
        ) : (
          <div className={table.wrap}>
            <table className={`${table.table} min-w-[720px]`}>
              <caption className="sr-only">Admin test pay-ins for this user, newest first</caption>
              <thead>
                <tr>
                  <th scope="col" className={table.th}>Requested</th>
                  <th scope="col" className={table.th}>Submitted</th>
                  <th scope="col" className={table.th}>Confirmed</th>
                  <th scope="col" className={table.th}>By</th>
                  <th scope="col" className={table.th}>Pay-in</th>
                  <th scope="col" className={table.th}>Split</th>
                </tr>
              </thead>
              <tbody>
                {payins.map(({ payin, payment, execution, admin }) => (
                  <tr key={payin.id} className={table.tr}>
                    <td className={`${table.td} whitespace-nowrap`}>{formatDayTime(payin.createdAt)}</td>
                    <td className={`${table.td} whitespace-nowrap`}><Money kobo={payin.amountKobo} /></td>
                    <td className={table.td}>
                      {payment ? (
                        <>
                          <Money kobo={payment.amountKobo} />
                          <span className="block max-w-40 truncate text-xs text-gray-700" title={payment.providerReference}>ref {payment.providerReference}</span>
                        </>
                      ) : (
                        "Not yet"
                      )}
                    </td>
                    <td className={table.td}>{admin?.firstName || "Admin"}</td>
                    <td className={table.td}><StatusPill status={payin.status} /></td>
                    <td className={table.td}>
                      {execution ? <StatusPill status={execution.status} /> : <span className="text-gray-700">None yet</span>}
                      {execution && payment ? <AdminSplitLink userId={id} runId={execution.id} reference={payment.providerReference} /> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  );
}
