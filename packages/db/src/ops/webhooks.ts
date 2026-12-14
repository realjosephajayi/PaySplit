/**
 * Processes a verified payment webhook exactly once (FR-28).
 *
 * The event row (unique on source + event id) is written in the SAME
 * transaction as everything the event causes. So:
 *   - a repeat delivery finds the row already processed and changes nothing;
 *   - two deliveries at once queue on the unique index, and the second sees
 *     the first's commit;
 *   - if processing fails, the whole transaction rolls back, the error is
 *     recorded separately, and the provider's retry processes it cleanly.
 */
import type { PaymentEvent } from "@paysplit/core";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "../client";
import { webhookEvents } from "../schema";
import { applyAccountAssignmentInTx, receiveSalaryInTx } from "./salary";
import { applyTransferOutcomeInTx, findTransferByKey } from "./transfers";

export type WebhookOutcome = {
  status: "processed" | "duplicate" | "ignored";
  detail: string;
  /** Transfers created by a split run, to send after the commit. */
  transferIds: string[];
  salaryPaymentId?: string;
  executionId?: string;
};

export async function processPaymentEvent(
  db: Db,
  input: { event: PaymentEvent; providerEventType: string; payload: unknown },
): Promise<WebhookOutcome> {
  const { event } = input;
  try {
    return await db.transaction(async (tx) => {
      await tx
        .insert(webhookEvents)
        .values({ source: "paystack", eventId: event.eventId, eventType: input.providerEventType, payload: input.payload as object })
        .onConflictDoNothing();
      const [stored] = await tx
        .select()
        .from(webhookEvents)
        .where(and(eq(webhookEvents.source, "paystack"), eq(webhookEvents.eventId, event.eventId)))
        .for("update");
      if (!stored) throw new Error("Webhook event row is missing.");
      if (stored.processedAt) return { status: "duplicate", detail: "Event already processed; nothing changed.", transferIds: [] };

      const outcome = await handle(tx, event);
      await tx.update(webhookEvents).set({ processedAt: new Date(), processingError: null }).where(eq(webhookEvents.id, stored.id));
      return outcome;
    });
  } catch (error) {
    // Keep a trace of the failure for operators, outside the rolled-back transaction.
    const message = (error instanceof Error ? error.message : "processing failed").slice(0, 500);
    await db
      .insert(webhookEvents)
      .values({ source: "paystack", eventId: event.eventId, eventType: input.providerEventType, payload: input.payload as object, processingError: message })
      .onConflictDoUpdate({ target: [webhookEvents.source, webhookEvents.eventId], set: { processingError: message }, where: sql`${webhookEvents.processedAt} IS NULL` })
      .catch(() => undefined);
    throw error;
  }
}

async function handle(tx: Db, event: PaymentEvent): Promise<WebhookOutcome> {
  switch (event.type) {
    case "salary.received": {
      const receipt = await receiveSalaryInTx(tx, event);
      if (receipt.outcome === "ignored") return { status: "ignored", detail: receipt.reason, transferIds: [] };
      if (receipt.outcome === "duplicate_payment") {
        return {
          status: "duplicate",
          detail: "This salary payment was already recorded under another event.",
          transferIds: [],
          ...(receipt.salaryPaymentId ? { salaryPaymentId: receipt.salaryPaymentId } : {}),
        };
      }
      const run = receipt.run;
      return {
        status: "processed",
        detail: run.ran ? "Salary recorded and split." : `Salary recorded; split not run (${run.reason}).`,
        transferIds: run.ran ? run.transferIds : [],
        salaryPaymentId: receipt.salaryPaymentId,
        ...(run.executionId ? { executionId: run.executionId } : {}),
      };
    }
    case "transfer.succeeded":
    case "transfer.failed":
    case "transfer.reversed": {
      const transfer = await findTransferByKey(tx, event.reference);
      if (!transfer) return { status: "ignored", detail: "No PaySplit transfer has this reference.", transferIds: [] };
      const status = event.type === "transfer.succeeded" ? "success" : event.type === "transfer.failed" ? "failed" : "reversed";
      const changed = await applyTransferOutcomeInTx(
        tx,
        transfer.id,
        { status, transferCode: event.transferCode, reason: event.reason },
        { type: "provider" },
      );
      return { status: changed ? "processed" : "ignored", detail: changed ? `Transfer marked ${status}.` : `Transfer already ${transfer.status}.`, transferIds: [] };
    }
    case "salary_account.assigned":
    case "salary_account.assign_failed": {
      const detail = await applyAccountAssignmentInTx(tx, event);
      return { status: detail === "applied" ? "processed" : "ignored", detail, transferIds: [] };
    }
    case "ignored":
      return { status: "ignored", detail: event.reason, transferIds: [] };
  }
}
