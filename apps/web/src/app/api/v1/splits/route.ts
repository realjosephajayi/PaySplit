import { listExecutions } from "@paysplit/db";
import { currentUser, handle, ok } from "@/lib/api";
import { getDb } from "@/lib/db";

/** GET /api/v1/splits: split history (FR-20). */
export function GET() {
  return handle("GET /splits", async () => {
    const user = await currentUser();
    return ok(await listExecutions(getDb(), user.id));
  });
}
