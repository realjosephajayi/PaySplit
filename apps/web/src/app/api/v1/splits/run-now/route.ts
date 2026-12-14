import { confirmRunNow, dispatchTransfers, previewRunNow } from "@paysplit/db";
import { after } from "next/server";
import { currentUser, handle, ok, readJson } from "@/lib/api";
import { getDb } from "@/lib/db";
import { getPayments } from "@/lib/providers";
import { runNowSchema } from "@/lib/schemas";

export const maxDuration = 60;

/** GET /api/v1/splits/run-now: the preview the user must review before confirming (FR-18). Moves no money. */
export function GET() {
  return handle("GET /splits/run-now", async () => {
    const user = await currentUser();
    return ok(await previewRunNow(getDb(), user.id));
  });
}

/**
 * POST /api/v1/splits/run-now { salaryPaymentId, planHash }: runs the split
 * the user reviewed. Refused if the plan changed (409 plan_changed) or the
 * payment was already split (409 conflict). Transfers go out after the commit.
 */
export function POST(request: Request) {
  return handle("POST /splits/run-now", async () => {
    const user = await currentUser();
    const input = await readJson(request, runNowSchema);
    const db = getDb();
    const result = await confirmRunNow(db, user.id, input);
    if (result.transferIds.length) after(() => dispatchTransfers(db, getPayments(), result.transferIds).then(() => undefined));
    return ok({ executionId: result.executionId }, 201);
  });
}
