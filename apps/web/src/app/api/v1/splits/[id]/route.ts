import { getExecution, OpError } from "@paysplit/db";
import { currentUser, handle, ok, uuidParam } from "@/lib/api";
import { getDb } from "@/lib/db";

/** GET /api/v1/splits/:id: one run's full breakdown, with transfer attempts (FR-20, FR-28). */
export function GET(_request: Request, ctx: RouteContext<"/api/v1/splits/[id]">) {
  return handle("GET /splits/:id", async () => {
    const user = await currentUser();
    const id = uuidParam.parse((await ctx.params).id);
    const run = await getExecution(getDb(), id, user.id);
    if (!run) throw new OpError("not_found", "Split not found.");
    return ok(run);
  });
}
