import { adminOverview, listAdminPayins, listRecentSalaryPayments, listUsersForAdmin } from "@paysplit/db";
import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState, Money, Panel, StatTile, StatusPill, formatDayTime, linkClass, table } from "@/components/ui";
import { requireAdmin } from "@/lib/admin";
import { getDb } from "@/lib/db";
import { greetingFor } from "@/lib/lagos-time";
import { RecentPayments, RecentUsers } from "./admin-tables";
import { toPaymentRow, toUserRow } from "./rows";
import { VerificationTiles } from "./verification-tiles";
import { AdminSplitLink } from "./split-link";

export const metadata: Metadata = { title: "Admin · PaySplit" };

/**
 * FR-30 overview as the Figma "Admin Overview" frame: user and salary totals,
 * recent users and recent salary payments. FR-32 admin test pay-ins stay
 * listed underneath. Totals count confirmed salary only.
 */
export default async function AdminHome() {
  const user = await requireAdmin("/admin");
  const db = getDb();
  const [overview, users, payments, runs] = await Promise.all([
    adminOverview(db),
    listUsersForAdmin(db),
    listRecentSalaryPayments(db, 50),
    listAdminPayins(db),
  ]);
  const meta = (user.user_metadata ?? {}) as { first_name?: unknown };
  const firstName = typeof meta.first_name === "string" && meta.first_name ? meta.first_name : "Admin";
  const g = greetingFor(new Date());

  return (
    <>
      <header className="flex flex-col gap-2 pt-2">
        <h1 className="text-3xl font-normal tracking-tight text-gray-850 sm:text-[2.5rem]">
          {g.greeting}, {firstName}!
        </h1>
        <p className="text-lg text-gray-700">
          <span className="font-medium text-gray-850">{g.weekday},</span> {g.date}
        </p>
      </header>

      <section aria-label="Totals" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Total Users" value={overview.totalUsers} href="/admin/users">
          <span>Enrolled employees</span>
          <span className="text-primary-700 underline underline-offset-2">Browse/view all</span>
        </StatTile>
        <VerificationTiles overview={overview} />
        <StatTile label="Total Salary Paid" value={<Money kobo={overview.totalConfirmedSalaryKobo} />}>
          <span>
            Received by {overview.paidUsers} {overview.paidUsers === 1 ? "employee" : "employees"}
            {overview.testModeSalaryKobo > 0n ? (
              <span className="block text-xs">
                Test mode: <Money kobo={overview.testModeSalaryKobo} />
              </span>
            ) : null}
          </span>
        </StatTile>
      </section>

      <div className="grid grid-cols-1 gap-4 rounded-3xl border border-gray-100 bg-white p-2 sm:p-3 xl:grid-cols-2">
        <RecentUsers rows={users.map(toUserRow)} />
        <RecentPayments rows={payments.map(toPaymentRow)} />
      </div>

      <Panel title="Admin test pay-ins">
        {runs.length === 0 ? (
          <div className={`${table.wrap} p-6`}>
            <EmptyState title="No test pay-ins yet">Open a verified user and choose Pay salary to send one.</EmptyState>
          </div>
        ) : (
          <div className={table.wrap}>
            <table className={`${table.table} min-w-[760px]`}>
              <caption className="sr-only">Admin test pay-ins, newest first</caption>
              <thead>
                <tr>
                  <th scope="col" className={table.th}>Requested</th>
                  <th scope="col" className={table.th}>Submitted</th>
                  <th scope="col" className={table.th}>Confirmed</th>
                  <th scope="col" className={table.th}>By</th>
                  <th scope="col" className={table.th}>Pay-in</th>
                  <th scope="col" className={table.th}>Split</th>
                  <th scope="col" className={`${table.th} text-right`}>Action</th>
                </tr>
              </thead>
              <tbody>
                {runs.map(({ payin, payment, execution, admin }) => (
                  <tr key={payin.id} className={table.tr}>
                    <td className={`${table.td} whitespace-nowrap`}>{formatDayTime(payin.createdAt)}</td>
                    <td className={`${table.td} whitespace-nowrap`}><Money kobo={payin.amountKobo} /></td>
                    <td className={`${table.td} whitespace-nowrap`}>{payment ? <Money kobo={payment.amountKobo} /> : "Not yet"}</td>
                    <td className={table.td}>{admin?.firstName || "Admin"}</td>
                    <td className={table.td}><StatusPill status={payin.status} /></td>
                    <td className={table.td}>{execution ? <StatusPill status={execution.status} /> : <span className="text-gray-700">None yet</span>}</td>
                    <td className={`${table.td} text-right`}>
                      {execution && payment ? <AdminSplitLink userId={payin.userId} runId={execution.id} reference={payment.providerReference} /> : null}
                      <Link href={`/admin/users/${payin.userId}`} className={linkClass}>Open user</Link>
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
