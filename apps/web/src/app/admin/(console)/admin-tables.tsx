"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useMemo, useState } from "react";
import { Pager, SearchBox } from "@/components/controls";
import { ChevronRight, EyeIcon, RefreshIcon } from "@/components/icons";
import { EmptyState, Money, Panel, STATUS_LABEL, SignedAmount, StatusPill, formatDay, formatDayTime, linkClass, table } from "@/components/ui";
import { AdminSplitLink } from "./split-link";

/** One user row for the admin tables. Kobo travels as digit strings. */
export type AdminUserRow = {
  id: string;
  name: string;
  email: string;
  country: string;
  joined: string;
  kycStatus: string;
  bank: string | null;
  accountMasked: string | null;
  accountStatus: string | null;
  totalPaidKobo: string;
  lastSalaryKobo: string | null;
  payDay: string | null;
  eligible: boolean;
  ineligibleReason: string | null;
};

/** One confirmed salary payment for the admin overview. */
export type AdminPaymentRow = {
  id: string;
  userId: string;
  name: string;
  email: string;
  reference: string;
  paidAt: string;
  amountKobo: string;
  splitStatus: string | null;
  executionId: string | null;
  testMode: boolean;
};

const normalize = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

const matches = (q: string, ...fields: string[]) => {
  const term = normalize(q);
  return !term || fields.some((f) => normalize(f).includes(term));
};

function Employee({ id, name, email, narrow = false }: { id: string; name: string; email: string; narrow?: boolean }) {
  return (
    <span className="flex min-w-0 flex-col">
      <Link
        href={`/admin/users/${id}`}
        prefetch={false}
        className="w-fit rounded font-medium text-primary-800 underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none"
      >
        {name}
      </Link>
      <span className={`${narrow ? "max-w-36" : "max-w-44"} truncate text-xs text-gray-700`} title={email}>{email}</span>
    </span>
  );
}

function ViewUser({ id, name }: { id: string; name: string }) {
  return (
    <Link
      href={`/admin/users/${id}`}
      aria-label={`View ${name}`}
      className="inline-flex rounded-lg p-1.5 text-gray-850 hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none"
    >
      <EyeIcon size={20} />
    </Link>
  );
}

/** Tighter cells for the two half-width overview tables. */
const th = table.th.replace("px-4", "px-3");
const td = table.td.replace("px-4", "px-3");

// Keep profile controls reachable while the wider financial columns scroll.
const actionCell = "sticky right-0 z-10 bg-white text-right shadow-[-1px_0_0_var(--color-gray-100)]";

const verificationText = (status: string) => (status === "approved" ? "Verified" : STATUS_LABEL[status] ?? status);

/** Figma Admin Overview "Recent Users": newest sign-ups, searchable, five at a time. */
export function RecentUsers({ rows }: { rows: AdminUserRow[] }) {
  const id = useId();
  const [q, setQ] = useState("");
  const filtered = useMemo(() => rows.filter((r) => matches(q, r.name, r.email)), [rows, q]);
  const shown = filtered.slice(0, 5);
  return (
    <Panel
      title="Recent Users"
      actions={<SearchBox id={`${id}-q`} value={q} onChange={setQ} label="Search recent users by name or email" />}
      footer={
        <>
          <span aria-live="polite">
            Showing {shown.length} of {filtered.length} {filtered.length === 1 ? "user" : "users"}
          </span>
          <Link href="/admin/users" className={linkClass}>
            View Full List <ChevronRight size={16} />
          </Link>
        </>
      }
    >
      {shown.length === 0 ? (
        <div className={`${table.wrap} p-6`}>
          <EmptyState title={rows.length === 0 ? "No users yet" : "No users match your search"} />
        </div>
      ) : (
        <div className={table.wrap}>
          <table className={`${table.table} min-w-[560px]`}>
            <caption className="sr-only">Recent users</caption>
            <thead>
              <tr>
                <th scope="col" className={th}>Employee</th>
                <th scope="col" className={th}>Joined</th>
                <th scope="col" className={th}>Verification</th>
                <th scope="col" className={th}>Status</th>
                <th scope="col" className={`${th} ${actionCell}`}>Action</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className={table.tr}>
                  <td className={td}><Employee id={r.id} name={r.name} email={r.email} /></td>
                  <td className={`${td} whitespace-nowrap`}>{formatDay(r.joined)}</td>
                  <td className={`${td} whitespace-nowrap`}>{verificationText(r.kycStatus)}</td>
                  <td className={td}><StatusPill status={r.accountStatus ?? "none"} /></td>
                  <td className={`${td} ${actionCell}`}><ViewUser id={r.id} name={r.name} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

/** Figma Admin Overview "Recent Salary payment": confirmed salary payments, newest first. */
export function RecentPayments({ rows }: { rows: AdminPaymentRow[] }) {
  const id = useId();
  const [q, setQ] = useState("");
  const filtered = useMemo(() => rows.filter((r) => matches(q, r.name, r.email, r.reference)), [rows, q]);
  const shown = filtered.slice(0, 5);
  return (
    <Panel
      title="Recent Salary payment"
      actions={<SearchBox id={`${id}-q`} value={q} onChange={setQ} label="Search salary payments by name, email or reference" />}
      footer={
        <span aria-live="polite">
          Showing {shown.length} of {filtered.length} {filtered.length === 1 ? "payment" : "payments"}
        </span>
      }
    >
      {shown.length === 0 ? (
        <div className={`${table.wrap} p-6`}>
          <EmptyState title={rows.length === 0 ? "No salary received yet" : "No payments match your search"}>
            {rows.length === 0 ? "Confirmed salary payments appear here once Paystack reports them." : null}
          </EmptyState>
        </div>
      ) : (
        <div className={table.wrap}>
          <table className={`${table.table} min-w-[600px]`}>
            <caption className="sr-only">Recent salary payments</caption>
            <thead>
              <tr>
                <th scope="col" className={th}>Employee</th>
                <th scope="col" className={th}>Pay ID</th>
                <th scope="col" className={th}>Split</th>
                <th scope="col" className={th}>Amount</th>
                <th scope="col" className={`${th} ${actionCell}`}>Action</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className={table.tr}>
                  <td className={td}>
                    <span className="flex items-center gap-3">
                      <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary-50 text-primary-700">
                        <RefreshIcon size={14} />
                      </span>
                      <Employee id={r.userId} name={r.name} email={r.email} narrow />
                    </span>
                  </td>
                  <td className={`${td} max-w-24 truncate`} title={r.reference}>{r.reference}</td>
                  <td className={td}>
                    <StatusPill status={r.splitStatus ?? "received"} label={r.splitStatus ? undefined : "Not split"} />
                    {r.executionId ? <AdminSplitLink userId={r.userId} runId={r.executionId} reference={r.reference} /> : null}
                  </td>
                  <td className={`${td} whitespace-nowrap`}>
                    <SignedAmount kobo={BigInt(r.amountKobo)} direction="in" />
                    {r.testMode ? <span className="block text-xs text-gray-700">Test mode</span> : null}
                  </td>
                  <td className={`${td} ${actionCell}`}><ViewUser id={r.userId} name={r.name} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

/** Search, verification and paging are applied together on the server. */
export function EmployeesTable({ rows, empty, page, pages, total, query }: {
  rows: AdminUserRow[];
  empty: string;
  page: number;
  pages: number;
  total: number;
  query: string;
}) {
  const router = useRouter();
  function changePage(index: number) {
    const params = new URLSearchParams(query);
    params.set("page", String(index + 1));
    router.push(`/admin/users?${params.toString()}`, { scroll: false });
  }
  if (rows.length === 0) {
    return (
      <div className={`${table.wrap} p-6`}>
        <EmptyState title={empty} />
      </div>
    );
  }
  return (
    <>
      <div className={table.wrap}>
        <table className={`${table.table} min-w-[1200px]`}>
          <caption className="sr-only">All employees</caption>
          <thead>
            <tr>
              <th scope="col" className={table.th}>Employee</th>
              <th scope="col" className={table.th}>Country</th>
              <th scope="col" className={table.th}>Date Joined</th>
              <th scope="col" className={table.th}>KYC Verification</th>
              <th scope="col" className={table.th}>Salary Account</th>
              <th scope="col" className={table.th}>Total Amount paid</th>
              <th scope="col" className={table.th}>Pay date</th>
              <th scope="col" className={table.th}>Salary Amount</th>
              <th scope="col" className={`${table.th} ${actionCell}`}>Action</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={table.tr}>
                <td className={table.td}><Employee id={r.id} name={r.name} email={r.email} /></td>
                <td className={table.td}>{r.country}</td>
                <td className={`${table.td} whitespace-nowrap`}>{formatDayTime(r.joined)}</td>
                <td className={table.td}>
                  <span className={`whitespace-nowrap ${r.kycStatus === "approved" ? "text-success-700" : "text-gray-850"}`}>{verificationText(r.kycStatus)}</span>
                  {r.kycStatus === "approved" ? <span className="block text-xs whitespace-nowrap text-gray-700">ID + liveness check</span> : null}
                </td>
                <td className={table.td}>
                  {r.accountMasked ? (
                    <>
                      <span className="block whitespace-nowrap">{r.bank ?? "Paystack"} / PaySplit</span>
                      <span className="block text-xs text-gray-700">{r.accountMasked} NGN</span>
                    </>
                  ) : (
                    <StatusPill status={r.accountStatus ?? "none"} />
                  )}
                </td>
                <td className={`${table.td} whitespace-nowrap font-medium`}><Money kobo={r.totalPaidKobo} /></td>
                <td className={`${table.td} whitespace-nowrap`}>{r.payDay ?? "Not set"}</td>
                <td className={`${table.td} whitespace-nowrap font-medium`}>{r.lastSalaryKobo ? <Money kobo={r.lastSalaryKobo} /> : "None yet"}</td>
                <td className={`${table.td} ${actionCell} max-sm:px-2`}>
                  <span className="flex flex-col items-center justify-end gap-2 sm:flex-row">
                    {r.eligible ? (
                      <Link
                        href={`/admin/users/${r.id}#test-pay-in`}
                        aria-label={`Pay salary to ${r.name}`}
                        className="rounded-lg bg-primary-700 px-3 py-1.5 text-sm font-medium whitespace-nowrap text-white hover:bg-primary-800 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 focus-visible:outline-none"
                      >
                        Pay salary
                      </Link>
                    ) : (
                      <span className="text-center text-xs text-gray-700 sm:text-right">
                        Not eligible
                        <span className="block max-sm:w-20 sm:whitespace-nowrap">{r.ineligibleReason}</span>
                      </span>
                    )}
                    <ViewUser id={r.id} name={r.name} />
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 px-1 text-sm text-gray-700 sm:px-2">
        <span aria-live="polite">
          Showing {rows.length} of {total} {total === 1 ? "employee" : "employees"}
        </span>
        {pages > 1 ? <div className="max-w-full overflow-x-auto"><Pager page={page - 1} pages={pages} onPage={changePage} /></div> : null}
      </div>
    </>
  );
}

