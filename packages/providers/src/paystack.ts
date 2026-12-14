/**
 * Paystack test-mode adapter for the PaymentProvider port.
 *
 * - Salary account (FR-07): a customer plus a dedicated virtual account.
 *   Test mode uses preferred_bank "test-bank"; pay into it from Paystack's
 *   demo bank app, which fires `charge.success` with channel `dedicated_nuban`.
 *   Paystack only gives dedicated accounts to registered businesses that have
 *   gone live, so a business without them gets a test-mode fallback: the admin
 *   test pay-in opens a Paystack checkout (test card), tagged in metadata, and
 *   its `charge.success` counts as the salary (matched by customer code).
 * - Transfers (FR-28): our idempotency key is sent as Paystack's transfer
 *   `reference`. Paystack treats a repeated reference as the same transfer, so
 *   a resend after a timeout cannot pay twice.
 * - Webhooks: `Paystack-Signature: t=<unix>,v1=<key id>:<hex>` is an
 *   HMAC-SHA512 of `${t}.${raw body}` keyed with the whole `whsec_…` secret,
 *   and `t` must be within 5 minutes. The deprecated `X-Paystack-Signature`
 *   (HMAC-SHA512 of the raw body, keyed with the secret key) is accepted too,
 *   while Paystack still sends it. Paystack sends no event id, so one is
 *   derived as `<event>:<data.id>`.
 */
import type {
  Bank,
  HeaderReader,
  CreateRecipientResult,
  PaymentEvent,
  PaymentProvider,
  ProviderTransferStatus,
  ProvisionResult,
  ResolveAccountResult,
  TestCheckoutResult,
  TransferLookupResult,
  TransferRequestResult,
  WebhookResult,
} from "@paysplit/core";
import { toKobo } from "@paysplit/core";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { pick, pickString, providerMessage, requestJson, type HttpOptions } from "./http";

export interface PaystackConfig extends HttpOptions {
  /** sk_test_… Server only. */
  secretKey: string;
  /** whsec_… for the Paystack-Signature header. Optional while the legacy header is still sent. */
  webhookSecret?: string | undefined;
  /** Bank slug for dedicated accounts. "test-bank" in test mode. */
  preferredBank: string;
  baseUrl?: string;
}

export const SIGNATURE_TOLERANCE_SECONDS = 300;

const TRANSFER_FAILED = new Set(["failed", "abandoned", "rejected", "blocked"]);

function mapTransferStatus(status: string | null): ProviderTransferStatus {
  if (status === "success") return "success";
  if (status === "reversed") return "reversed";
  if (status && TRANSFER_FAILED.has(status)) return "failed";
  return "pending";
}

function hmacHex(key: string, payload: string): string {
  return createHmac("sha512", key).update(payload, "utf8").digest("hex");
}

function safeEqualHex(expectedHex: string, givenHex: string): boolean {
  if (!/^[0-9a-f]+$/i.test(givenHex) || givenHex.length !== expectedHex.length) return false;
  return timingSafeEqual(Buffer.from(expectedHex, "hex"), Buffer.from(givenHex.toLowerCase(), "hex"));
}

/** Parses `t=…,v1=whk_id:sig,v1=…`. Unknown fields are ignored, as Paystack asks. */
export function parseSignatureHeader(header: string): { timestamp: number | null; signatures: string[] } {
  let timestamp: number | null = null;
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const [rawKey, ...rest] = part.trim().split("=");
    const value = rest.join("=");
    if (rawKey === "t" && /^\d+$/.test(value)) timestamp = Number(value);
    if (rawKey === "v1" && value) {
      const colon = value.lastIndexOf(":");
      signatures.push(colon >= 0 ? value.slice(colon + 1) : value);
    }
  }
  return { timestamp, signatures };
}

type SignatureCheck = "valid" | "missing" | "bad" | "stale";

export function verifyPaystackSignature(input: {
  rawBody: string;
  headers: HeaderReader;
  webhookSecret?: string | undefined;
  secretKey: string;
  now: Date;
}): SignatureCheck {
  const modern = input.headers.get("paystack-signature");
  const legacy = input.headers.get("x-paystack-signature");
  if (!modern && !legacy) return "missing";

  let result: SignatureCheck = "bad";
  if (modern && input.webhookSecret) {
    const { timestamp, signatures } = parseSignatureHeader(modern);
    if (timestamp !== null && signatures.length > 0) {
      const expected = hmacHex(input.webhookSecret, `${timestamp}.${input.rawBody}`);
      if (signatures.some((sig) => safeEqualHex(expected, sig))) {
        const skew = Math.abs(Math.floor(input.now.getTime() / 1000) - timestamp);
        if (skew <= SIGNATURE_TOLERANCE_SECONDS) return "valid";
        result = "stale";
      }
    }
  }
  if (legacy && input.secretKey) {
    if (safeEqualHex(hmacHex(input.secretKey, input.rawBody), legacy.trim())) return "valid";
  }
  return result;
}

function parseDate(value: unknown): Date | null {
  if (typeof value !== "string") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Tags a checkout transaction as an admin test salary (see createTestCheckout). */
export const TEST_SALARY_PURPOSE = "paysplit_test_salary";

/** Paystack returns metadata as an object, or as a JSON string when it was sent as one. */
function metadataOf(data: unknown): unknown {
  const metadata = pick(data, "metadata");
  if (typeof metadata !== "string") return metadata;
  try {
    return JSON.parse(metadata) as unknown;
  } catch {
    return null;
  }
}

/** Normalises a verified Paystack event. Exported for tests. */
export function normalizePaystackEvent(payload: unknown, rawBody: string): PaymentEvent | null {
  const event = pickString(payload, "event");
  const data = pick(payload, "data");
  if (!event || data === null || typeof data !== "object") return null;
  const objectId = pickString(data, "id");
  const eventId = `${event}:${objectId ?? `sha256-${createHash("sha256").update(rawBody).digest("hex").slice(0, 32)}`}`;

  if (event === "charge.success") {
    const dedicated = pickString(data, "channel") === "dedicated_nuban";
    // An admin test salary paid on Paystack's checkout: only in test mode, and only
    // when our own initialize call tagged it (the metadata comes back in the signed body).
    const testCheckout =
      !dedicated && pickString(data, "domain") === "test" && pickString(metadataOf(data), "paysplit_purpose") === TEST_SALARY_PURPOSE;
    if (!dedicated && !testCheckout) {
      return { type: "ignored", eventId, providerEventType: event, reason: "Not a payment into a dedicated salary account." };
    }
    const reference = pickString(data, "reference");
    const amount = pick(data, "amount");
    const paidAt = parseDate(pick(data, "paid_at")) ?? parseDate(pick(data, "paidAt")) ?? parseDate(pick(data, "created_at"));
    if (!reference || typeof amount !== "number" || !paidAt) return null;
    let amountKobo: bigint;
    try {
      amountKobo = toKobo(amount);
    } catch {
      return null;
    }
    return {
      type: "salary.received",
      eventId,
      providerReference: reference,
      providerTransactionId: objectId,
      amountKobo,
      currency: pickString(data, "currency") ?? "NGN",
      accountNumber: dedicated
        ? (pickString(data, "authorization", "receiver_bank_account_number") ?? pickString(data, "metadata", "receiver_account_number"))
        : null,
      customerCode: pickString(data, "customer", "customer_code"),
      paidAt,
      senderName: dedicated ? pickString(data, "authorization", "sender_name") : "Paystack test checkout",
      senderBank: dedicated ? pickString(data, "authorization", "sender_bank") : pickString(data, "authorization", "bank"),
      livemode: pickString(data, "domain") === "live",
      ...(testCheckout ? { source: "test_checkout" as const } : {}),
    };
  }

  if (event === "transfer.success" || event === "transfer.failed" || event === "transfer.reversed") {
    const reference = pickString(data, "reference");
    if (!reference) return null;
    const type = event === "transfer.success" ? "transfer.succeeded" : event === "transfer.failed" ? "transfer.failed" : "transfer.reversed";
    return {
      type,
      eventId,
      reference,
      transferCode: pickString(data, "transfer_code"),
      reason: event === "transfer.success" ? null : (pickString(data, "gateway_response") ?? pickString(data, "message") ?? `Paystack sent ${event}.`),
    };
  }

  if (event === "dedicatedaccount.assign.success") {
    const account = pick(data, "dedicated_account");
    const customerCode = pickString(data, "customer", "customer_code");
    const accountNumber = pickString(account, "account_number");
    const accountName = pickString(account, "account_name");
    const bankName = pickString(account, "bank", "name");
    if (!customerCode || !accountNumber || !accountName || !bankName) return null;
    return {
      type: "salary_account.assigned",
      eventId: `${event}:${pickString(account, "id") ?? customerCode}`,
      providerCustomerCode: customerCode,
      providerAccountId: pickString(account, "id"),
      accountNumber,
      accountName,
      bankName,
      bankSlug: pickString(account, "bank", "slug"),
    };
  }

  if (event === "dedicatedaccount.assign.failed") {
    const customerCode = pickString(data, "customer", "customer_code");
    return {
      type: "salary_account.assign_failed",
      eventId: `${event}:${customerCode ?? objectId ?? "unknown"}`,
      customerCode,
      reason: pickString(data, "reason") ?? pickString(data, "message") ?? "Paystack could not assign the account.",
    };
  }

  return { type: "ignored", eventId, providerEventType: event, reason: "PaySplit does not act on this event." };
}

export function createPaystackProvider(config: PaystackConfig): PaymentProvider {
  const baseUrl = (config.baseUrl ?? "https://api.paystack.co").replace(/\/+$/, "");
  const headers = { Authorization: `Bearer ${config.secretKey}` };
  const http = { fetch: config.fetch, timeoutMs: config.timeoutMs } satisfies HttpOptions;
  const get = (path: string) => requestJson(`${baseUrl}${path}`, { method: "GET", headers }, http);
  const post = (path: string, body: unknown) => requestJson(`${baseUrl}${path}`, { method: "POST", headers, body }, http);
  const ok = (r: Awaited<ReturnType<typeof get>>) => r.kind === "response" && r.status >= 200 && r.status < 300 && pick(r.body, "status") === true;

  async function getTransfer(idempotencyKey: string): Promise<TransferLookupResult> {
    const result = await get(`/transfer/verify/${encodeURIComponent(idempotencyKey)}`);
    if (result.kind === "network_error") return { found: "unknown", reason: `Paystack ${result.message}` };
    if (result.status === 404 || (result.status === 400 && /not found/i.test(providerMessage(result.body, "")))) {
      return { found: false };
    }
    if (!ok(result)) return { found: "unknown", reason: providerMessage(result.body, `Paystack answered ${result.status}`) };
    const status = pickString(result.body, "data", "status");
    return {
      found: true,
      status: mapTransferStatus(status),
      transferCode: pickString(result.body, "data", "transfer_code"),
      reason: TRANSFER_FAILED.has(status ?? "") ? `Paystack status: ${status}` : null,
    };
  }

  return {
    name: "paystack",

    async provisionSalaryAccount(input): Promise<ProvisionResult> {
      const customer = await post("/customer", {
        email: input.email,
        first_name: input.firstName,
        last_name: input.lastName,
        ...(input.phoneE164 ? { phone: input.phoneE164 } : {}),
        metadata: { paysplit_user_id: input.userId },
      });
      if (customer.kind === "network_error") return { status: "failed", providerCustomerCode: null, reason: `Paystack ${customer.message}. Try again.` };
      const customerCode = pickString(customer.body, "data", "customer_code");
      if (!ok(customer) || !customerCode) {
        return { status: "failed", providerCustomerCode: null, reason: providerMessage(customer.body, "Paystack could not create the customer.") };
      }

      const fromAccount = (account: unknown): ProvisionResult | null => {
        const accountNumber = pickString(account, "account_number");
        const accountName = pickString(account, "account_name");
        const bankName = pickString(account, "bank", "name");
        if (!accountNumber || !accountName || !bankName) return null;
        return {
          status: "active",
          providerCustomerCode: customerCode,
          providerAccountId: pickString(account, "id"),
          accountNumber,
          accountName,
          bankName,
          bankSlug: pickString(account, "bank", "slug"),
        };
      };

      const created = await post("/dedicated_account", {
        customer: customerCode,
        preferred_bank: config.preferredBank,
        first_name: input.firstName,
        last_name: input.lastName,
        ...(input.phoneE164 ? { phone: input.phoneE164 } : {}),
      });
      if (created.kind === "response" && ok(created)) {
        return fromAccount(pick(created.body, "data")) ?? { status: "pending", providerCustomerCode: customerCode };
      }

      // The customer may already have an account (a retry after a lost response): read it back.
      const existing = await get(`/customer/${encodeURIComponent(customerCode)}`);
      if (existing.kind === "response" && ok(existing)) {
        const accounts = pick(existing.body, "data", "dedicated_accounts");
        const account = Array.isArray(accounts) ? accounts.find((a) => pick(a, "active") !== false) : pick(existing.body, "data", "dedicated_account");
        const found = account ? fromAccount(account) : null;
        if (found) return found;
      }
      const reason =
        created.kind === "network_error" ? `Paystack ${created.message}. Try again.` : providerMessage(created.body, "Paystack could not create the account.");
      return { status: "failed", providerCustomerCode: customerCode, reason };
    },

    async listBanks(): Promise<Bank[]> {
      const result = await get("/bank?country=nigeria&currency=NGN&perPage=100");
      if (!ok(result) || result.kind !== "response") throw new Error("Paystack bank list is unavailable.");
      const rows = pick(result.body, "data");
      if (!Array.isArray(rows)) return [];
      return rows
        .filter((row) => pick(row, "active") !== false && pickString(row, "code"))
        .map((row) => ({ name: pickString(row, "name") ?? "", code: pickString(row, "code") ?? "", slug: pickString(row, "slug") }))
        .filter((bank) => bank.name)
        .sort((a, b) => a.name.localeCompare(b.name));
    },

    async resolveAccount({ bankCode, accountNumber }): Promise<ResolveAccountResult> {
      const query = new URLSearchParams({ account_number: accountNumber, bank_code: bankCode });
      const result = await get(`/bank/resolve?${query.toString()}`);
      if (result.kind === "network_error") return { ok: false, reason: `Paystack ${result.message}. Try again.` };
      const accountName = pickString(result.body, "data", "account_name");
      if (!ok(result) || !accountName) return { ok: false, reason: providerMessage(result.body, "We could not find that account.") };
      return { ok: true, accountName, accountNumber: pickString(result.body, "data", "account_number") ?? accountNumber };
    },

    async createRecipient({ name, accountNumber, bankCode }): Promise<CreateRecipientResult> {
      const result = await post("/transferrecipient", { type: "nuban", name, account_number: accountNumber, bank_code: bankCode, currency: "NGN" });
      if (result.kind === "network_error") return { ok: false, reason: `Paystack ${result.message}. Try again.` };
      const recipientCode = pickString(result.body, "data", "recipient_code");
      if (!ok(result) || !recipientCode) return { ok: false, reason: providerMessage(result.body, "Paystack could not save this recipient.") };
      return { ok: true, recipientCode };
    },

    async transfer({ idempotencyKey, amountKobo, recipientCode, reason }): Promise<TransferRequestResult> {
      if (amountKobo <= 0n || amountKobo > BigInt(Number.MAX_SAFE_INTEGER)) {
        return { outcome: "failed", transferCode: null, reason: "Amount is out of range." };
      }
      const result = await post("/transfer", {
        source: "balance",
        amount: Number(amountKobo),
        recipient: recipientCode,
        reference: idempotencyKey,
        reason: reason.slice(0, 100),
        currency: "NGN",
      });
      if (result.kind === "network_error") return { outcome: "uncertain", reason: `Paystack ${result.message}` };
      if (result.status >= 500 || result.status === 429) {
        return { outcome: "uncertain", reason: providerMessage(result.body, `Paystack answered ${result.status}`) };
      }
      if (ok(result)) {
        const status = pickString(result.body, "data", "status");
        const transferCode = pickString(result.body, "data", "transfer_code");
        if (status === "success") return { outcome: "success", transferCode };
        if (status && TRANSFER_FAILED.has(status)) return { outcome: "failed", transferCode, reason: `Paystack status: ${status}` };
        const note = status === "otp" ? "Paystack is waiting for an OTP. Turn off transfer OTP in the Paystack dashboard." : null;
        return { outcome: "pending", transferCode, note };
      }
      // A 4xx usually means nothing was sent. Confirm with Paystack before saying so,
      // because a resend of an existing reference can also be refused.
      const message = providerMessage(result.body, `Paystack answered ${result.status}`);
      const lookup = await getTransfer(idempotencyKey);
      if (lookup.found === true) {
        if (lookup.status === "success") return { outcome: "success", transferCode: lookup.transferCode };
        if (lookup.status === "pending") return { outcome: "pending", transferCode: lookup.transferCode, note: null };
        return { outcome: "failed", transferCode: lookup.transferCode, reason: lookup.reason ?? message };
      }
      if (lookup.found === false) return { outcome: "failed", transferCode: null, reason: message };
      return { outcome: "uncertain", reason: `${message}; ${lookup.reason}` };
    },

    getTransfer,

    async createTestCheckout({ email, amountKobo, reference, metadata, callbackUrl }): Promise<TestCheckoutResult> {
      // Never on a live key: this path exists only to simulate a salary in test mode.
      if (!config.secretKey.startsWith("sk_test_")) return { ok: false, reason: "Test checkout needs a Paystack test key (sk_test_…)." };
      if (amountKobo <= 0n || amountKobo > BigInt(Number.MAX_SAFE_INTEGER)) return { ok: false, reason: "Amount is out of range." };
      const result = await post("/transaction/initialize", {
        email,
        amount: Number(amountKobo),
        currency: "NGN",
        reference,
        channels: ["card"],
        metadata: { ...metadata, paysplit_purpose: TEST_SALARY_PURPOSE },
        ...(callbackUrl ? { callback_url: callbackUrl } : {}),
      });
      if (result.kind === "network_error") return { ok: false, reason: `Paystack ${result.message}. Try again.` };
      const checkoutUrl = pickString(result.body, "data", "authorization_url");
      if (!ok(result) || !checkoutUrl) return { ok: false, reason: providerMessage(result.body, "Paystack could not start the checkout.") };
      return { ok: true, checkoutUrl, reference: pickString(result.body, "data", "reference") ?? reference };
    },

    handleWebhook({ rawBody, headers, now = new Date() }): WebhookResult {
      const check = verifyPaystackSignature({ rawBody, headers, webhookSecret: config.webhookSecret, secretKey: config.secretKey, now });
      if (check === "missing") return { ok: false, reason: "missing_signature" };
      if (check === "stale") return { ok: false, reason: "stale_timestamp" };
      if (check !== "valid") return { ok: false, reason: "bad_signature" };
      let payload: unknown;
      try {
        payload = JSON.parse(rawBody);
      } catch {
        return { ok: false, reason: "bad_payload" };
      }
      const event = normalizePaystackEvent(payload, rawBody);
      if (!event) return { ok: false, reason: "bad_payload" };
      return { ok: true, event, providerEventType: pickString(payload, "event") ?? "unknown", payload };
    },
  };
}
