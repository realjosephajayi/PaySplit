import { pauseRule } from "@paysplit/db";
import { z } from "zod";
import { currentUser, handle, ok, readJson, uuidParam } from "@/lib/api";
import { getDb } from "@/lib/db";

/** POST /api/v1/rules/:id/pause: stops future runs of this rule (FR-17). */
export function POST(request: Request, ctx: RouteContext<"/api/v1/rules/[id]/pause">) {
  return handle("POST /rules/:id/pause", async () => {
    const user = await currentUser();
    await readJson(request, z.object({}).loose());
    const id = uuidParam.parse((await ctx.params).id);
    return ok(await pauseRule(getDb(), user.id, id));
  });
}
