import { OpError } from "@paysplit/db";
import { z } from "zod";
import { currentUser, handle, ok } from "@/lib/api";
import { getPayments } from "@/lib/providers";

const query = z.object({ bankCode: z.string().min(1).max(10), accountNumber: z.string().regex(/^\d{10}$/, "An account number is 10 digits.") });

/** GET /api/v1/banks/resolve?bankCode=&accountNumber=: the account holder's name, before saving (FR-12). */
export function GET(request: Request) {
  return handle("GET /banks/resolve", async () => {
    await currentUser();
    const params = new URL(request.url).searchParams;
    const input = query.parse({ bankCode: params.get("bankCode") ?? "", accountNumber: params.get("accountNumber") ?? "" });
    const result = await getPayments().resolveAccount(input);
    if (!result.ok) throw new OpError("validation", result.reason);
    return ok({ accountName: result.accountName });
  });
}
