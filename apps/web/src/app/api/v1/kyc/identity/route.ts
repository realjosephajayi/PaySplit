import { submitIdentity } from "@paysplit/db";
import { currentUser, handle, ok, readJson } from "@/lib/api";
import { getDb } from "@/lib/db";
import { getSecretBox, getVerifier } from "@/lib/providers";
import { identitySchema } from "@/lib/schemas";

/** POST /api/v1/kyc/identity: BVN or NIN lookup with Dojah (FR-04, step 1). */
export function POST(request: Request) {
  return handle("POST /kyc/identity", async () => {
    const user = await currentUser();
    const input = await readJson(request, identitySchema);
    return ok(await submitIdentity(getDb(), getVerifier(), getSecretBox(), { userId: user.id, ...input }));
  });
}
