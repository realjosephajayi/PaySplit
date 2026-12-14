import { createAdminPayin, getPayinTarget, listAdminPayins, OpError } from "@paysplit/db";
import { currentAdmin, handle, ok, readJson } from "@/lib/api";
import { getDb } from "@/lib/db";
import { appUrl } from "@/lib/env";
import { DEMO_BANK, getPayments } from "@/lib/providers";
import { adminPayinSchema } from "@/lib/schemas";

/** GET /api/v1/admin/payins?userId=: admin-initiated test pay-ins and their runs (FR-32). */
export function GET(request: Request) {
  return handle("GET /admin/payins", async () => {
    await currentAdmin();
    const userId = new URL(request.url).searchParams.get("userId") ?? undefined;
    return ok(await listAdminPayins(getDb(), userId));
  });
}

/**
 * POST /api/v1/admin/payins { userId, amount }: records the test pay-in and
 * returns how to pay it. Paystack test mode has no API to credit a dedicated
 * account, so the admin pays from Paystack's demo bank; the charge.success
 * webhook then runs the normal split (FR-32).
 *
 * Fallback: Paystack only creates dedicated accounts for registered businesses
 * that have gone live. When it refused, the user still has a Paystack customer,
 * so this returns a Paystack test checkout for that customer instead. Its
 * charge.success is tagged as a test salary and runs the same split.
 */
export function POST(request: Request) {
  return handle("POST /admin/payins", async () => {
    const admin = await currentAdmin();
    const input = await readJson(request, adminPayinSchema);
    const db = getDb();
    const payin = await createAdminPayin(db, admin.id, { userId: input.userId, amountKobo: input.amount });
    const target = await getPayinTarget(db, input.userId);

    if (target?.route === "test_checkout") {
      const checkout = await getPayments().createTestCheckout({
        email: target.profile.email,
        amountKobo: input.amount,
        reference: `paysplit-payin-${payin.id}`,
        metadata: { paysplit_user_id: input.userId, paysplit_payin_id: payin.id },
        callbackUrl: `${appUrl(new URL(request.url).origin)}/admin/users/${input.userId}`,
      });
      if (!checkout.ok) throw new OpError("provider_error", checkout.reason);
      return ok({ payin, route: "test_checkout", checkoutUrl: checkout.checkoutUrl }, 201);
    }

    return ok(
      {
        payin,
        route: "demo_bank",
        payTo: { accountNumber: target?.account?.accountNumber, bankName: target?.account?.bankName, accountName: target?.account?.accountName },
        demoBank: DEMO_BANK,
      },
      201,
    );
  });
}
