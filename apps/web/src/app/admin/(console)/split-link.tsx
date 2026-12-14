import Link from "next/link";
import { linkClass } from "@/components/ui";

export function AdminSplitLink({ userId, runId, reference }: { userId: string; runId: string; reference: string }) {
  return (
    <div>
      <Link
        href={`/admin/users/${userId}/splits/${runId}`}
        prefetch={false}
        className={`${linkClass} whitespace-nowrap`}
        aria-label={`View split for payment ${reference}`}
      >
        View split
      </Link>
    </div>
  );
}
