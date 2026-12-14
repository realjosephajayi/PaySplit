import { createBeneficiary, listBeneficiaries } from "@paysplit/db";
import { currentUser, handle, ok, readJson } from "@/lib/api";
import { getDb } from "@/lib/db";
import { getPayments } from "@/lib/providers";
import { beneficiarySchema } from "@/lib/schemas";
import { maskBeneficiary } from "@/lib/views";

export function GET() {
  return handle("GET /beneficiaries", async () => {
    const user = await currentUser();
    return ok((await listBeneficiaries(getDb(), user.id)).map(maskBeneficiary));
  });
}

/** POST /api/v1/beneficiaries: resolves the account name and creates the Paystack recipient first. */
export function POST(request: Request) {
  return handle("POST /beneficiaries", async () => {
    const user = await currentUser();
    const input = await readJson(request, beneficiarySchema);
    return ok(maskBeneficiary(await createBeneficiary(getDb(), getPayments(), user.id, input)), 201);
  });
}
