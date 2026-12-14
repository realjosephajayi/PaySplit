import { formatNaira, formatPercent, planSplit, summarizeRuleSet } from "@paysplit/core";
import { getUserBalances, listAllocationActivity, listBeneficiaries, listRules, listSalaryPayments, listWallets, toEngineRule } from "@paysplit/db";
import type { Metadata } from "next";
import { PageBody } from "@/components/app-shell";
import { Notice } from "@/components/form";
import { PageHeader, formatDayTime } from "@/components/ui";
import { getOrCreateProfile, requireVerifiedUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { maskAccountNumber } from "@/lib/views";
import { categoryLabel } from "@/lib/wallet-style";
import type { DestinationOption } from "./rule-form";
import { BaselineCard } from "./baseline-card";
import { AddRule, RulesTable, type RuleRow } from "./rules-view";

export const metadata: Metadata = { title: "Split rules · PaySplit" };

const SEGMENTS = ["bg-primary-500", "bg-cyan", "stripe-fill", "bg-primary-850", "bg-royal", "bg-primary-300", "bg-purple", "bg-warning", "bg-success", "bg-gray-600"];
const lagosMonth = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "Africa/Lagos", year: "numeric", month: "2-digit" });

/**
 * FR-14 to FR-17 as the Figma "Split Rules" frame: the salary baseline with
 * the allocation bar, the rules in execution order, and the Create Split Rule
 * modal. Activation runs the KYC gate and the 100% check on the server.
 */
export default async function RulesPage(props: PageProps<"/rules">) {
  const params = await props.searchParams;
  const user = await requireVerifiedUser("/rules");
  const profile = await getOrCreateProfile(user);
  const db = getDb();
  const [rules, wallets, beneficiaries, payments, activity, balances] = await Promise.all([
    listRules(db, user.id),
    listWallets(db, user.id),
    listBeneficiaries(db, user.id),
    listSalaryPayments(db, user.id, 1),
    listAllocationActivity(db, user.id, 200),
    getUserBalances(db, user.id),
  ]);
  const kycApproved = profile.kycStatus === "approved";
  const walletById = new Map(wallets.map((w) => [w.id, w]));
  const benById = new Map(beneficiaries.map((b) => [b.id, b]));
  const used = new Set(rules.map((r) => r.walletId ?? r.beneficiaryId));
  const engineRules = rules.map(toEngineRule);
  const summary = summarizeRuleSet(engineRules);
  const baseline = payments[0]?.payment.amountKobo ?? null;
  const plan = baseline ? planSplit({ salaryKobo: baseline, rules: engineRules }) : null;

  const thisMonth = lagosMonth(new Date());
  const allocatedThisMonth = new Map<string, bigint>();
  for (const { allocation: a, startedAt } of activity) {
    if (a.status === "skipped" || lagosMonth(startedAt) !== thisMonth) continue;
    allocatedThisMonth.set(a.ruleId, (allocatedThisMonth.get(a.ruleId) ?? 0n) + a.allocatedKobo);
  }

  const destinationOf = (r: (typeof rules)[number]) => {
    if (r.walletId) {
      const w = walletById.get(r.walletId);
      return { label: w ? `${w.name} (wallet)` : "Removed wallet", category: w ? categoryLabel(w.category) : "—" };
    }
    const b = benById.get(r.beneficiaryId!);
    return { label: b ? `${b.name} (${b.bankName})` : "Removed beneficiary", category: b ? categoryLabel(b.category) : "—" };
  };

  const rows: RuleRow[] = rules.map((r) => {
    const dest = destinationOf(r);
    const method = r.method === "fixed" ? formatNaira(r.amountKobo ?? 0n, { kobo: "auto" }) : formatPercent(r.percentBps ?? 0);
    return {
      id: r.id,
      name: r.name,
      destination: dest.label,
      category: dest.category,
      allocation: r.method === "fixed" ? `${method} fixed` : `${method} of salary`,
      priority: r.priority,
      status: r.status,
      method,
      created: formatDayTime(r.createdAt),
      allocatedThisMonth: formatNaira(allocatedThisMonth.get(r.id) ?? 0n, { kobo: "auto" }),
    };
  });

  const walletOptions: DestinationOption[] = wallets
    .filter((w) => !used.has(w.id))
    .map((w) => ({ id: w.id, name: w.name, category: categoryLabel(w.category), detail: `current bal: ${formatNaira(balances.wallets.find((b) => b.walletId === w.id)?.balanceKobo ?? 0n)}` }));
  const beneficiaryOptions: DestinationOption[] = beneficiaries
    .filter((b) => !used.has(b.id))
    .map((b) => ({ id: b.id, name: b.name, category: categoryLabel(b.category), detail: `${b.bankName} ${maskAccountNumber(b.accountNumber)}` }));

  const type = params.type === "beneficiary" ? "beneficiary" : "wallet";
  const destination = typeof params.destination === "string" ? params.destination : "";
  const initial = params.create === "1" ? { type, destinationId: [...walletOptions, ...beneficiaryOptions].some((o) => o.id === destination) ? destination : "" } as const : null;

  const segments = plan
    ? plan.allocations.filter((a) => a.outcome === "allocated").map((a) => ({ name: a.ruleName, kobo: a.requestedKobo }))
    : [];
  const allocated = plan?.totalAllocatedKobo ?? 0n;
  const percent = baseline ? Number((allocated * 100n) / baseline) : 0;

  return (
    <PageBody>
      <PageHeader
        title="Split Rules"
        crumbs={[{ href: "/dashboard", label: "Dashboard" }, { label: "Split Rules" }]}
        actions={<AddRule wallets={walletOptions} beneficiaries={beneficiaryOptions} initial={initial} />}
      />
      {!kycApproved ? <Notice tone="info">You can save draft rules now. Activating them unlocks once your identity is verified.</Notice> : null}

      <div className="flex flex-col gap-4 rounded-3xl border border-gray-100 bg-white p-3 shadow-xs sm:p-4">
        <BaselineCard
          baseline={baseline ? formatNaira(baseline, { kobo: "auto" }) : null}
          allocated={formatNaira(allocated, { kobo: "auto" })}
          remainder={formatNaira(plan?.remainderKobo ?? 0n, { kobo: "auto" })}
          percent={percent}
          segments={segments.map((seg, i) => ({
            name: seg.name,
            amount: formatNaira(seg.kobo, { kobo: "auto" }),
            width: baseline ? Number((seg.kobo * 10_000n) / baseline) / 100 : 0,
            className: SEGMENTS[i % SEGMENTS.length]!,
          }))}
          note={
            !baseline && rules.length > 0
              ? `Active percentages total ${formatPercent(Math.min(summary.totalPercentBps, 10_000))}${summary.percentExceedsWhole ? " (over 100%)" : ""}; active fixed amounts total ${formatNaira(summary.totalFixedKobo, { kobo: "auto" })}.`
              : null
          }
        />

        <RulesTable rules={rows} />
      </div>
    </PageBody>
  );
}
