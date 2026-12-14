import { provisionSalaryAccount, salaryAccounts } from "@paysplit/db";
import { eq } from "drizzle-orm";
import { currentUser, handle, ok, readJson } from "@/lib/api";
import { getDb } from "@/lib/db";
import { getPayments } from "@/lib/providers";
import { z } from "zod";

const view = (a: typeof salaryAccounts.$inferSelect | undefined) =>
  a
    ? { status: a.status, accountNumber: a.accountNumber, accountName: a.accountName, bankName: a.bankName, failureReason: a.failureReason, activatedAt: a.activatedAt }
    : { status: "none" as const };

/** GET /api/v1/salary-account: the dedicated account details to share with an employer (FR-07). */
export function GET() {
  return handle("GET /salary-account", async () => {
    const user = await currentUser();
    const [account] = await getDb().select().from(salaryAccounts).where(eq(salaryAccounts.userId, user.id));
    return ok(view(account));
  });
}

/** POST /api/v1/salary-account: creates the account, or retries a failed one. KYC must be approved. */
export function POST(request: Request) {
  return handle("POST /salary-account", async () => {
    const user = await currentUser();
    await readJson(request, z.object({}).loose());
    return ok(view(await provisionSalaryAccount(getDb(), getPayments(), user.id)));
  });
}
