import { provisionSalaryAccount, submitLiveness } from "@paysplit/db";
import { currentUser, handle, ok, readJson } from "@/lib/api";
import { getDb } from "@/lib/db";
import { getPayments, getSecretBox, getVerifier } from "@/lib/providers";
import { livenessSchema } from "@/lib/schemas";

export const maxDuration = 60;

/**
 * POST /api/v1/kyc/liveness: selfie liveness and face match (FR-04, step 2).
 * On approval it provisions the salary account straight away (FR-07); if
 * that fails, KYC stays approved and the dashboard offers a retry.
 */
export function POST(request: Request) {
  return handle("POST /kyc/liveness", async () => {
    const user = await currentUser();
    const { selfie } = await readJson(request, livenessSchema);
    const db = getDb();
    const kyc = await submitLiveness(db, getVerifier(), getSecretBox(), { userId: user.id, selfieBase64: selfie });
    let salaryAccount = null;
    if (kyc.status === "approved") {
      salaryAccount = await provisionSalaryAccount(db, getPayments(), user.id).catch(() => null);
    }
    return ok({ kyc, salaryAccount: salaryAccount && publicAccount(salaryAccount) });
  });
}

function publicAccount(a: { status: string; accountNumber: string | null; accountName: string | null; bankName: string | null; failureReason: string | null }) {
  return { status: a.status, accountNumber: a.accountNumber, accountName: a.accountName, bankName: a.bankName, failureReason: a.failureReason };
}
