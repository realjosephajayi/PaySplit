import { dispatchTransfers, processPaymentEvent } from "@paysplit/db";
import { after } from "next/server";
import { getDb } from "@/lib/db";
import { getPayments } from "@/lib/providers";

export const maxDuration = 60;

/**
 * POST /api/v1/webhooks/paystack (FR-07, FR-18, FR-28).
 * 1. Verify Paystack's signature on the raw body; refuse anything unsigned (401).
 * 2. Store the event and apply it in one transaction. A repeat delivery
 *    (same event id) is acknowledged and changes nothing.
 * 3. charge.success into a salary account records the payment, posts the
 *    ledger entry and runs the split once.
 * 4. Answer 200 quickly; beneficiary transfers are sent after the response
 *    (the sweep picks up any that do not go out).
 * A processing error answers 500 so Paystack retries; the retry is safe.
 */
export async function POST(request: Request) {
  const rawBody = await request.text();
  let verified;
  try {
    verified = getPayments().handleWebhook({ rawBody, headers: request.headers });
  } catch (error) {
    console.error("[webhook] paystack not configured", error instanceof Error ? error.name : "unknown");
    return Response.json({ error: "not configured" }, { status: 503 });
  }
  if (!verified.ok) {
    console.warn(`[webhook] paystack rejected: ${verified.reason}`);
    return Response.json({ error: verified.reason }, { status: verified.reason === "bad_payload" ? 400 : 401 });
  }

  const db = getDb();
  try {
    const outcome = await processPaymentEvent(db, verified);
    console.info(`[webhook] paystack ${verified.event.eventId}: ${outcome.status} (${outcome.detail})`);
    if (outcome.transferIds.length) {
      after(() => dispatchTransfers(db, getPayments(), outcome.transferIds).then(() => undefined));
    }
    return Response.json({ status: outcome.status });
  } catch (error) {
    console.error(`[webhook] paystack ${verified.event.eventId} failed`, error instanceof Error ? error.name : "unknown");
    return Response.json({ error: "processing failed; retry" }, { status: 500 });
  }
}
