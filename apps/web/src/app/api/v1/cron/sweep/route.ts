import { reconcileTransfers } from "@paysplit/db";
import { timingSafeEqual } from "node:crypto";
import { getDb } from "@/lib/db";
import { getPayments } from "@/lib/providers";

export const maxDuration = 120;

function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * The sweep (FR-28): reconciles pending and uncertain transfers with Paystack
 * and re-sends, with the same idempotency key, only those Paystack never
 * received. Vercel Cron calls it daily (GET); the GitHub Actions sweep can
 * call it every 15 minutes (POST). Both send `Authorization: Bearer CRON_SECRET`.
 */
async function sweep(request: Request) {
  if (!authorized(request)) return Response.json({ error: "unauthorized" }, { status: 401 });
  const results = await reconcileTransfers(getDb(), getPayments());
  const counts = Object.values(results).reduce<Record<string, number>>((acc, r) => ({ ...acc, [r]: (acc[r] ?? 0) + 1 }), {});
  console.info("[sweep] transfers", JSON.stringify(counts));
  return Response.json({ checked: Object.keys(results).length, ...counts });
}

export const GET = sweep;
export const POST = sweep;
