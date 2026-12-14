import { formatNaira, SKIP_REASON_LABEL } from "@paysplit/core";
import { getUserBalances, listAllocationActivity, listBeneficiaries, listRules, listWallets } from "@paysplit/db";
import type { Metadata } from "next";
import { PageBody } from "@/components/app-shell";
import { PageHeader, formatDay, formatDayTime } from "@/components/ui";
import { requireVerifiedUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { maskAccountNumber } from "@/lib/views";
import { categoryLabel } from "@/lib/wallet-style";
import { DestinationsView, type BeneficiaryRow, type WalletActivityRow, type WalletCard } from "./destinations-view";

export const metadata: Metadata = { title: "Destinations · PaySplit" };

const WALLET_CATEGORIES = ["savings", "emergency", "rent", "bills", "education", "travel", "investment", "other"] as const;
const BENEFICIARY_CATEGORIES = ["family", "personal", "rent", "utilities", "education", "bills", "other"] as const;

/** FR-09 to FR-12: wallets (balances from the ledger) and beneficiaries (masked), as in the Figma Destinations frames. */
export default async function DestinationsPage(props: PageProps<"/destinations">) {
  const params = await props.searchParams;
  const user = await requireVerifiedUser("/destinations");
  const db = getDb();
  const [wallets, beneficiaries, balances, rules, activity] = await Promise.all([
    listWallets(db, user.id),
    listBeneficiaries(db, user.id),
    getUserBalances(db, user.id),
    listRules(db, user.id),
    listAllocationActivity(db, user.id, 200),
  ]);
  const balanceOf = new Map(balances.wallets.map((w) => [w.walletId, w.balanceKobo]));
  const ruleFor = new Map(rules.map((r) => [r.walletId ?? r.beneficiaryId, r]));

  const walletCards: WalletCard[] = wallets.map((w) => {
    const balance = balanceOf.get(w.id) ?? 0n;
    const percent = w.targetKobo ? Number(balance >= w.targetKobo ? 100n : (balance * 100n) / w.targetKobo) : null;
    return {
      id: w.id,
      name: w.name,
      category: w.category,
      categoryLabel: categoryLabel(w.category),
      balance: formatNaira(balance, { kobo: "auto" }),
      target: w.targetKobo ? formatNaira(w.targetKobo, { kobo: "auto" }) : null,
      percent,
      created: formatDay(w.createdAt),
    };
  });

  const walletActivity: WalletActivityRow[] = activity
    .filter((r) => r.allocation.destinationType === "wallet" && r.allocation.walletId)
    .map(({ allocation: a, startedAt, executionReference, category }) => ({
      id: a.id,
      walletId: a.walletId!,
      reference: executionReference,
      name: `${a.destinationName} Wallet`,
      category: categoryLabel(category ?? "other"),
      date: formatDayTime(startedAt),
      status: a.status,
      ...(a.status === "skipped" ? { statusLabel: SKIP_REASON_LABEL[a.skipReason ?? "insufficient_funds"] } : {}),
      amount: a.status === "skipped" ? formatNaira(0n, { kobo: "auto" }) : `+${formatNaira(a.allocatedKobo, { kobo: "auto" })}`,
      href: `/splits/${a.executionId}`,
    }));

  const beneficiaryRows: BeneficiaryRow[] = beneficiaries.map((b) => {
    const rule = ruleFor.get(b.id);
    return {
      id: b.id,
      name: b.name,
      accountName: b.accountName,
      bankName: b.bankName,
      accountMasked: maskAccountNumber(b.accountNumber).replace(/•/g, "*"),
      category: categoryLabel(b.category),
      ruleStatus: rule ? rule.status : null,
      nextSplit: rule?.status === "active" ? "Next salary" : "—",
    };
  });

  return (
    <PageBody>
      <PageHeader title="Destinations" crumbs={[{ href: "/dashboard", label: "Dashboard" }, { label: "Destinations" }]} />
      <DestinationsView
        wallets={walletCards}
        activity={walletActivity}
        beneficiaries={beneficiaryRows}
        walletCategories={[...WALLET_CATEGORIES]}
        beneficiaryCategories={[...BENEFICIARY_CATEGORIES]}
        initialTab={params.tab === "beneficiaries" ? "beneficiaries" : "wallets"}
        initialCreate={params.create === "wallet" ? "wallet" : params.create === "beneficiary" ? "beneficiary" : null}
      />
    </PageBody>
  );
}
