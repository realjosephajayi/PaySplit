/**
 * Provider ports (Scope, Appendix B). The split engine, ledger and the money
 * operations depend only on these interfaces; packages/providers implements
 * them for Dojah and Paystack. Nothing here imports a vendor SDK.
 *
 * Statuses are normalised so the rest of the system never sees a provider's
 * own vocabulary:
 *   KYC checks:  passed | failed (with a reason)  →  profile KYC status (FR-05)
 *   Transfers:   pending | success | failed | reversed, plus "uncertain" for a
 *                request whose outcome is unknown (timeout, 5xx). An uncertain
 *                transfer is reconciled with `getTransfer` before any resend.
 */
import type { Kobo } from "./money";

// ── Verification (FR-04, FR-05) ──

export type KycIdType = "bvn" | "nin";

/** Step 1: is this BVN or NIN a real record? */
export type IdentityCheckResult =
  | { outcome: "found"; providerReference: string | null }
  | { outcome: "not_found"; message: string }
  /** The provider could not answer (outage, auth, rate limit). Never treated as a pass. */
  | { outcome: "error"; message: string };

/** Step 2: does a live selfie match the identity record? */
export type LivenessCheckResult =
  | {
      outcome: "passed" | "failed";
      /** Face match confidence in basis points (99.81% = 9,981). */
      matchConfidenceBps: number | null;
      livenessPassed: boolean;
      faceMatched: boolean;
      message: string | null;
    }
  | { outcome: "error"; message: string };

export interface VerificationProvider {
  readonly name: "dojah";
  /** Looks the identifier up. Synchronous: Dojah answers in the response, so there is no webhook. */
  startKyc(input: { idType: KycIdType; idNumber: string }): Promise<IdentityCheckResult>;
  /** Runs the liveness check and the selfie-to-identity face match. */
  submitLiveness(input: { idType: KycIdType; idNumber: string; selfieBase64: string }): Promise<LivenessCheckResult>;
}

// ── Payments (FR-07, FR-12, FR-18, FR-28) ──

export interface SalaryAccountDetails {
  providerCustomerCode: string;
  providerAccountId: string | null;
  accountNumber: string;
  accountName: string;
  bankName: string;
  bankSlug: string | null;
}

export type ProvisionResult =
  | ({ status: "active" } & SalaryAccountDetails)
  /** Accepted but not assigned yet: a webhook finishes it. */
  | { status: "pending"; providerCustomerCode: string }
  | { status: "failed"; providerCustomerCode: string | null; reason: string };

export interface Bank {
  name: string;
  code: string;
  slug: string | null;
}

export type ResolveAccountResult =
  | { ok: true; accountName: string; accountNumber: string }
  | { ok: false; reason: string };

export type CreateRecipientResult = { ok: true; recipientCode: string } | { ok: false; reason: string };

export type TransferRequestResult =
  /** The provider took the request; the final answer comes by webhook or `getTransfer`. */
  | { outcome: "pending"; transferCode: string | null; note: string | null }
  | { outcome: "success"; transferCode: string | null }
  /** The provider definitely did not send the money. Safe to return the funds. */
  | { outcome: "failed"; transferCode: string | null; reason: string }
  /** Timeout, network error or 5xx: the money may or may not have moved. Reconcile first. */
  | { outcome: "uncertain"; reason: string };

export type ProviderTransferStatus = "pending" | "success" | "failed" | "reversed";

export type TransferLookupResult =
  | { found: true; status: ProviderTransferStatus; transferCode: string | null; reason: string | null }
  | { found: false }
  | { found: "unknown"; reason: string };

/** The one thing a webhook check needs from request headers (a Fetch `Headers` fits). */
export interface HeaderReader {
  get(name: string): string | null;
}

/** A webhook after signature checks, in PaySplit's own terms. */
export type PaymentEvent =
  | {
      type: "salary.received";
      eventId: string;
      providerReference: string;
      providerTransactionId: string | null;
      amountKobo: Kobo;
      currency: string;
      /** The dedicated account that was paid. */
      accountNumber: string | null;
      customerCode: string | null;
      paidAt: Date;
      senderName: string | null;
      senderBank: string | null;
      livemode: boolean;
      /**
       * How the money arrived. Omitted for a transfer into the dedicated
       * account; "test_checkout" for an admin test salary paid on the
       * provider's test checkout, used when the provider will not create
       * dedicated accounts for the business (test mode only).
       */
      source?: "test_checkout";
    }
  | {
      type: "transfer.succeeded" | "transfer.failed" | "transfer.reversed";
      eventId: string;
      /** Our idempotency key, echoed back as the provider's transfer reference. */
      reference: string;
      transferCode: string | null;
      reason: string | null;
    }
  | ({ type: "salary_account.assigned"; eventId: string } & SalaryAccountDetails)
  | { type: "salary_account.assign_failed"; eventId: string; customerCode: string | null; reason: string }
  /** Authentic, but not something PaySplit acts on (for example a card charge). Stored and acknowledged. */
  | { type: "ignored"; eventId: string; providerEventType: string; reason: string };

export type TestCheckoutResult = { ok: true; checkoutUrl: string; reference: string } | { ok: false; reason: string };

export type WebhookResult =
  | { ok: true; event: PaymentEvent; providerEventType: string; payload: unknown }
  | { ok: false; reason: "missing_signature" | "bad_signature" | "stale_timestamp" | "bad_payload" };

export interface PaymentProvider {
  readonly name: "paystack";
  provisionSalaryAccount(input: {
    userId: string;
    email: string;
    firstName: string;
    lastName: string;
    phoneE164: string | null;
  }): Promise<ProvisionResult>;
  listBanks(): Promise<Bank[]>;
  resolveAccount(input: { bankCode: string; accountNumber: string }): Promise<ResolveAccountResult>;
  createRecipient(input: { name: string; accountNumber: string; bankCode: string }): Promise<CreateRecipientResult>;
  /** Sends money. `idempotencyKey` is sent as the provider's reference, so a resend cannot pay twice. */
  transfer(input: { idempotencyKey: string; amountKobo: Kobo; recipientCode: string; reason: string }): Promise<TransferRequestResult>;
  /** The provider's record of a transfer, by our idempotency key. Used to reconcile before any retry. */
  getTransfer(idempotencyKey: string): Promise<TransferLookupResult>;
  /**
   * Test mode only (FR-32 fallback): a hosted checkout page an admin pays with
   * a test card, for a business the provider will not give dedicated accounts.
   * The payment comes back as `salary.received` with source "test_checkout".
   */
  createTestCheckout(input: {
    email: string;
    amountKobo: Kobo;
    reference: string;
    metadata: Record<string, string>;
    callbackUrl?: string;
  }): Promise<TestCheckoutResult>;
  /** Verifies the signature and normalises the event. Never trusts an unsigned body. */
  handleWebhook(input: { rawBody: string; headers: HeaderReader; now?: Date }): WebhookResult;
}

/** Encrypts identity numbers at rest. Implemented outside core (node:crypto). */
export interface SecretBox {
  seal(plaintext: string): string;
  open(sealed: string): string;
}
