import { getExecution, profiles } from "@paysplit/db";
import { eq } from "drizzle-orm";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";
import { SplitBreakdown } from "@/components/split-breakdown";
import { PageHeader } from "@/components/ui";
import { requireAdmin } from "@/lib/admin";
import { getDb } from "@/lib/db";
import { fullName } from "../../../../rows";

export const metadata: Metadata = { title: "Split details · PaySplit Admin" };

const uuid = z.uuid();

/** FR-31, FR-32: read the historical run for this employee without enabling customer transfer controls. */
export default async function AdminSplitPage(props: PageProps<"/admin/users/[id]/splits/[runId]">) {
  const { id, runId } = await props.params;
  await requireAdmin(`/admin/users/${id}/splits/${runId}`);
  if (!uuid.safeParse(id).success || !uuid.safeParse(runId).success) notFound();

  const db = getDb();
  const run = await getExecution(db, runId, id);
  if (!run || run.payment.userId !== run.execution.userId) notFound();
  const [employee] = await db
    .select({ firstName: profiles.firstName, lastName: profiles.lastName, email: profiles.email })
    .from(profiles)
    .where(eq(profiles.id, id));
  if (!employee) notFound();

  return (
    <>
      <PageHeader
        title="Split details"
        crumbs={[
          { href: "/admin", label: "Dashboard" },
          { href: "/admin/users", label: "Manage Users" },
          { href: `/admin/users/${id}#salary-transactions`, label: fullName(employee) },
          { label: "Split details" },
        ]}
      />
      <SplitBreakdown run={run} />
    </>
  );
}
