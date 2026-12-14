import { getKycState } from "@paysplit/db";
import { currentUser, handle, ok } from "@/lib/api";
import { getDb } from "@/lib/db";

/** GET /api/v1/kyc: the user's verification status, with the identifier masked (FR-05). */
export function GET() {
  return handle("GET /kyc", async () => {
    const user = await currentUser();
    return ok(await getKycState(getDb(), user.id));
  });
}
