import { dispatchTransfers, retryTransfer } from "@paysplit/db";
import { z } from "zod";
import { currentUser, handle, ok, readJson, uuidParam } from "@/lib/api";
import { getDb } from "@/lib/db";
import { getPayments } from "@/lib/providers";

/**
 * POST /api/v1/transfers/:id/retry: a new attempt with a new idempotency key,
 * only after the last attempt definitely failed (FR-28). Pending or uncertain
 * transfers are reconciled by the sweep instead, never retried by hand.
 */
export function POST(request: Request, ctx: RouteContext<"/api/v1/transfers/[id]/retry">) {
  return handle("POST /transfers/:id/retry", async () => {
    const user = await currentUser();
    await readJson(request, z.object({}).loose());
    const id = uuidParam.parse((await ctx.params).id);
    const db = getDb();
    const retry = await retryTransfer(db, user.id, id);
    await dispatchTransfers(db, getPayments(), [retry.transferId]);
    return ok(retry, 201);
  });
}
