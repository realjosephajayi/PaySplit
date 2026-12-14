import { adminOverview, getAdminUserPage } from "@paysplit/db";
import type { Metadata } from "next";
import Link from "next/link";
import { SearchIcon } from "@/components/icons";
import { PageHeader, Panel, StatTile } from "@/components/ui";
import { requireAdmin } from "@/lib/admin";
import { getDb } from "@/lib/db";
import { EmployeesTable } from "../admin-tables";
import { VerificationTiles } from "../verification-tiles";
import { toUserRow } from "../rows";

export const metadata: Metadata = { title: "Manage Users · PaySplit Admin" };

const FILTERS = [
  { id: "all", label: "All" },
  { id: "verified", label: "Verified" },
  { id: "unverified", label: "Unverified" },
  { id: "pending_review", label: "Pending review" },
] as const;

/**
 * FR-30 user list as the Figma "Manage Users" frame: totals, then every user
 * with verification, salary account, salary received and pay-in eligibility.
 * Only verified users with an active salary account get Pay salary (FR-32).
 */
export default async function ManageUsersPage(props: PageProps<"/admin/users">) {
  await requireAdmin("/admin/users");
  const params = await props.searchParams;
  const q = typeof params.q === "string" ? params.q.trim().replace(/\s+/g, " ").slice(0, 254) : "";
  const kyc = params.kyc === "verified" || params.kyc === "unverified" || params.kyc === "pending_review" ? params.kyc : undefined;
  const page = typeof params.page === "string" ? Number(params.page) : 1;
  const db = getDb();
  const [overview, users] = await Promise.all([adminOverview(db), getAdminUserPage(db, q, kyc, page)]);
  const filterQuery = (id: string) => {
    const sp = new URLSearchParams();
    if (q) sp.set("q", q);
    if (id !== "all") sp.set("kyc", id);
    return sp.toString();
  };
  const active = kyc ?? "all";
  const empty = {
    all: "No users yet",
    verified: "No verified users yet",
    unverified: "No unverified users",
    pending_review: "No users are waiting for review",
  };

  return (
    <>
      <PageHeader title="Users" crumbs={[{ href: "/admin", label: "Dashboard" }, { label: "Manage Users" }]} />

      <section aria-label="Totals" className="grid gap-4 md:grid-cols-3">
        <StatTile label="Total Users" value={overview.totalUsers} href="/admin/users">
          <span>Enrolled employees</span>
        </StatTile>
        <VerificationTiles overview={overview} />
      </section>

      <div className="rounded-3xl border border-gray-100 bg-white p-2 sm:p-3">
        <Panel
          title="All Employees"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <form role="search" action="/admin/users" className="relative">
                {kyc ? <input type="hidden" name="kyc" value={kyc} /> : null}
                <label htmlFor="admin-search" className="sr-only">
                  Search users by name or email
                </label>
                <SearchIcon size={18} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-gray-700" />
                <input
                  id="admin-search"
                  name="q"
                  type="search"
                  key={q}
                  defaultValue={q}
                  placeholder="Name or email"
                  className="h-10 w-48 rounded-xl border border-gray-150 bg-white pr-3 pl-9 text-sm text-gray-850 placeholder:text-gray-600 focus-visible:border-primary-500 focus-visible:ring-2 focus-visible:ring-primary-500/40 focus-visible:outline-none"
                />
              </form>
              <nav aria-label="Filter by verification" className="flex flex-wrap rounded-xl border border-gray-150 bg-gray-50 p-1">
                {FILTERS.map((f) => (
                  <Link
                    key={f.id}
                    href={{ pathname: "/admin/users", query: filterQuery(f.id) }}
                    aria-current={active === f.id ? "page" : undefined}
                    className={`rounded-lg px-2.5 py-1 text-sm whitespace-nowrap transition focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none ${
                      active === f.id ? "bg-white text-gray-850 shadow-xs" : "text-gray-800 hover:text-gray-850"
                    }`}
                  >
                    {f.label}
                  </Link>
                ))}
              </nav>
            </div>
          }
        >
          <EmployeesTable
            rows={users.rows.map(toUserRow)}
            page={users.page}
            pages={users.pages}
            total={users.total}
            query={filterQuery(active)}
            empty={q ? `No users match "${q}"` : empty[active]}
          />
        </Panel>
      </div>
    </>
  );
}
