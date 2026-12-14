import type { adminOverview } from "@paysplit/db";
import { StatTile } from "@/components/ui";

type Counts = Pick<Awaited<ReturnType<typeof adminOverview>>, "totalUsers" | "verifiedUsers" | "unverifiedUsers" | "pendingReviewUsers">;

/** The cards show platform totals, so their links start with a clear search. */
export function VerificationTiles({ overview }: { overview: Counts }) {
  const { totalUsers, verifiedUsers, unverifiedUsers, pendingReviewUsers } = overview;
  const rate = totalUsers === 0 ? 0 : Math.round((verifiedUsers / totalUsers) * 100);
  return (
    <>
      <StatTile label="Verified Users" value={verifiedUsers} href="/admin/users?kyc=verified">
        <span>{rate}% verified · {unverifiedUsers} unverified</span>
      </StatTile>
      <StatTile label="Pending Verification" value={pendingReviewUsers} href="/admin/users?kyc=pending_review">
        <span>Waiting for ID review</span>
      </StatTile>
    </>
  );
}
