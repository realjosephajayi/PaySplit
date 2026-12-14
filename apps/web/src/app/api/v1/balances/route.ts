import { getUserBalances } from "@paysplit/db";
import { currentUser, handle, ok } from "@/lib/api";
import { getDb } from "@/lib/db";

/** GET /api/v1/balances: salary, in transit and wallet balances, summed from ledger postings (FR-27). */
export function GET() {
  return handle("GET /balances", async () => {
    const user = await currentUser();
    return ok(await getUserBalances(getDb(), user.id));
  });
}
