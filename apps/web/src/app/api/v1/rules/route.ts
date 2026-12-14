import { createRule, listRules } from "@paysplit/db";
import { currentUser, handle, ok, readJson } from "@/lib/api";
import { getDb } from "@/lib/db";
import { ruleSchema } from "@/lib/schemas";

/** GET /api/v1/rules: in execution order, priority then created time (FR-15, FR-17). */
export function GET() {
  return handle("GET /rules", async () => {
    const user = await currentUser();
    return ok(await listRules(getDb(), user.id));
  });
}

/** POST /api/v1/rules: saves a draft (FR-14). Activation is a separate, checked call (FR-16). */
export function POST(request: Request) {
  return handle("POST /rules", async () => {
    const user = await currentUser();
    const input = await readJson(request, ruleSchema);
    return ok(await createRule(getDb(), user.id, input), 201);
  });
}
