import { getExecution } from "@paysplit/db";
import type { Metadata } from "next";
import { PageBody } from "@/components/app-shell";
import { PageHeader } from "@/components/ui";
import { notFound } from "next/navigation";
import { requireVerifiedUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { SplitBreakdown } from "@/components/split-breakdown";

export const metadata: Metadata = { title: "Split details · PaySplit" };

/** FR-20: one run's breakdown, with each transfer attempt and its latest status (FR-28). */
export default async function SplitDetailPage(props: PageProps<"/splits/[id]">) {
  const { id } = await props.params;
  const user = await requireVerifiedUser(`/splits/${id}`);
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const run = await getExecution(getDb(), id, user.id);
  if (!run) notFound();
  return (
    <PageBody>
      <PageHeader title="Split details" crumbs={[{ href: "/dashboard", label: "Dashboard" }, { href: "/splits", label: "Transactions" }, { label: "Split details" }]} />
      <SplitBreakdown run={run} retry />
    </PageBody>
  );
}

