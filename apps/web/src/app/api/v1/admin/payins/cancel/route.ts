import { cancelAdminPayin } from "@paysplit/db";
import { z } from "zod";
import { currentAdmin, handle, ok, readJson } from "@/lib/api";
import { getDb } from "@/lib/db";

const cancelPayinSchema = z.object({
  payinId: z.uuid(),
});

export function POST(request: Request) {
  return handle("POST /admin/payins/cancel", async () => {
    const admin = await currentAdmin();
    const input = await readJson(request, cancelPayinSchema);

    const payin = await cancelAdminPayin(
      getDb(),
      admin.id,
      input.payinId,
    );

    return ok({ payin });
  });
}
