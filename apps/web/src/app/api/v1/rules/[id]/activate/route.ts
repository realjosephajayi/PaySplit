import { activateRule } from "@paysplit/db";
import { currentUser, handle, ok, readJson, uuidParam } from "@/lib/api";
import { getDb } from "@/lib/db";
import { z } from "zod";

/** POST /api/v1/rules/:id/activate: KYC gate plus the 100% check (FR-06, FR-16). Also resumes a paused rule. */
export function POST(request: Request, ctx: RouteContext<"/api/v1/rules/[id]/activate">) {
  return handle("POST /rules/:id/activate", async () => {
    const user = await currentUser();
    await readJson(request, z.object({ confirm: z.literal(true, "Confirm activation explicitly.") }));
    const id = uuidParam.parse((await ctx.params).id);
    return ok(await activateRule(getDb(), user.id, id));
  });
}
