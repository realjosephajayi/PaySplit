import { currentUser, handle, ok } from "@/lib/api";
import { getPayments } from "@/lib/providers";

/** GET /api/v1/banks: Nigerian banks for the beneficiary form. */
export function GET() {
  return handle("GET /banks", async () => {
    await currentUser();
    return ok(await getPayments().listBanks());
  });
}
