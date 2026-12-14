import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createPaystackProvider, parseSignatureHeader } from "./paystack";

const SECRET_KEY = "sk_test_unit";
const WEBHOOK_SECRET = "whsec_unit";
const NOW = new Date("2026-12-14T09:00:00Z");
const T = Math.floor(NOW.getTime() / 1000);

const sign = (body: string, t = T, secret = WEBHOOK_SECRET) =>
  `t=${t},v1=whk_abc:${createHmac("sha512", secret).update(`${t}.${body}`).digest("hex")}`;
const legacy = (body: string) => createHmac("sha512", SECRET_KEY).update(body).digest("hex");

function provider(fetchImpl?: typeof fetch) {
  return createPaystackProvider({ secretKey: SECRET_KEY, webhookSecret: WEBHOOK_SECRET, preferredBank: "test-bank", ...(fetchImpl ? { fetch: fetchImpl } : {}) });
}

const charge = {
  event: "charge.success",
  data: {
    id: 4099260516,
    domain: "test",
    status: "success",
    reference: "1234567890abcdef",
    amount: 60_000_000,
    currency: "NGN",
    channel: "dedicated_nuban",
    paid_at: "2026-12-14T08:59:00.000Z",
    customer: { customer_code: "CUS_abc" },
    authorization: { receiver_bank_account_number: "9930000902", sender_name: "DEMO SENDER", sender_bank: "Demo Bank" },
  },
};

describe("Paystack webhook signatures", () => {
  const body = JSON.stringify(charge);

  it("accepts a valid Paystack-Signature and derives the event id", () => {
    const result = provider().handleWebhook({ rawBody: body, headers: new Headers({ "paystack-signature": sign(body) }), now: NOW });
    expect(result.ok).toBe(true);
    if (!result.ok || result.event.type !== "salary.received") throw new Error("expected a salary event");
    expect(result.event.eventId).toBe("charge.success:4099260516");
    expect(result.event.amountKobo).toBe(60_000_000n);
    expect(result.event.accountNumber).toBe("9930000902");
    expect(result.event.livemode).toBe(false);
  });

  it("accepts any v1 during secret rotation", () => {
    const header = `t=${T},v1=whk_old:${"0".repeat(128)},${sign(body).split(",")[1]}`;
    expect(provider().handleWebhook({ rawBody: body, headers: new Headers({ "paystack-signature": header }), now: NOW }).ok).toBe(true);
  });

  it("rejects a body changed after signing", () => {
    const result = provider().handleWebhook({
      rawBody: body.replace("60000000", "90000000"),
      headers: new Headers({ "paystack-signature": sign(body) }),
      now: NOW,
    });
    expect(result).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("rejects a signature made with another secret", () => {
    const headers = new Headers({ "paystack-signature": sign(body, T, "whsec_other") });
    expect(provider().handleWebhook({ rawBody: body, headers, now: NOW })).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("rejects a replay older than 5 minutes", () => {
    const headers = new Headers({ "paystack-signature": sign(body, T - 301) });
    expect(provider().handleWebhook({ rawBody: body, headers, now: NOW })).toEqual({ ok: false, reason: "stale_timestamp" });
  });

  it("rejects a missing signature", () => {
    expect(provider().handleWebhook({ rawBody: body, headers: new Headers(), now: NOW })).toEqual({ ok: false, reason: "missing_signature" });
  });

  it("accepts the legacy x-paystack-signature keyed with the secret key", () => {
    const result = provider().handleWebhook({ rawBody: body, headers: new Headers({ "x-paystack-signature": legacy(body) }), now: NOW });
    expect(result.ok).toBe(true);
  });

  it("parses t and v1 values and ignores unknown fields", () => {
    expect(parseSignatureHeader("t=10,v1=whk_a:ab,v2=zz,v1=whk_b:cd")).toEqual({ timestamp: 10, signatures: ["ab", "cd"] });
  });
});

describe("Paystack event normalisation", () => {
  const verify = (payload: unknown) => {
    const body = JSON.stringify(payload);
    return provider().handleWebhook({ rawBody: body, headers: new Headers({ "paystack-signature": sign(body) }), now: NOW });
  };

  it("ignores a card charge that is not a salary account payment", () => {
    const result = verify({ ...charge, data: { ...charge.data, channel: "card" } });
    expect(result.ok && result.event.type).toBe("ignored");
  });

  it("maps transfer events to our idempotency key", () => {
    const result = verify({ event: "transfer.failed", data: { id: 77, reference: "ps_tr_0123456789abcdef", transfer_code: "TRF_1" } });
    expect(result.ok && result.event).toMatchObject({ type: "transfer.failed", eventId: "transfer.failed:77", reference: "ps_tr_0123456789abcdef" });
  });

  it("gives success and reversal of the same transfer different event ids", () => {
    const a = verify({ event: "transfer.success", data: { id: 77, reference: "ps_tr_0123456789abcdef" } });
    const b = verify({ event: "transfer.reversed", data: { id: 77, reference: "ps_tr_0123456789abcdef" } });
    expect(a.ok && b.ok && a.event.eventId !== b.event.eventId).toBe(true);
  });

  it("refuses a salary amount that is not a whole number of kobo", () => {
    expect(verify({ ...charge, data: { ...charge.data, amount: 100.5 } })).toEqual({ ok: false, reason: "bad_payload" });
  });

  const checkoutCharge = {
    ...charge,
    data: {
      ...charge.data,
      channel: "card",
      reference: "paysplit-payin-1",
      authorization: { bank: "TEST BANK", last4: "4081" },
      metadata: { paysplit_purpose: "paysplit_test_salary", paysplit_payin_id: "1" },
    },
  };

  it("treats a tagged test-mode checkout charge as a test salary, matched by customer code", () => {
    const result = verify(checkoutCharge);
    expect(result.ok && result.event).toMatchObject({
      type: "salary.received",
      source: "test_checkout",
      accountNumber: null,
      customerCode: "CUS_abc",
      amountKobo: 60_000_000n,
      livemode: false,
    });
  });

  it("reads the tag when Paystack returns metadata as a JSON string", () => {
    const result = verify({ ...checkoutCharge, data: { ...checkoutCharge.data, metadata: JSON.stringify(checkoutCharge.data.metadata) } });
    expect(result.ok && result.event.type).toBe("salary.received");
  });

  it("never treats a live checkout charge as a test salary", () => {
    const result = verify({ ...checkoutCharge, data: { ...checkoutCharge.data, domain: "live" } });
    expect(result.ok && result.event.type).toBe("ignored");
  });

  it("keeps a dedicated-account payment's source unset", () => {
    const result = verify(charge);
    expect(result.ok && result.event.type === "salary.received" && result.event.source).toBeUndefined();
  });
});

describe("Paystack test checkout (FR-32 fallback)", () => {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

  it("initialises a card checkout tagged as a test salary", async () => {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    const fake: typeof fetch = async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
      return json(200, { status: true, data: { authorization_url: "https://checkout.paystack.com/abc", reference: "paysplit-payin-1" } });
    };
    const result = await provider(fake).createTestCheckout({
      email: "ada@example.com",
      amountKobo: 60_000_000n,
      reference: "paysplit-payin-1",
      metadata: { paysplit_payin_id: "1" },
      callbackUrl: "https://app.example/admin/users/1",
    });
    expect(result).toEqual({ ok: true, checkoutUrl: "https://checkout.paystack.com/abc", reference: "paysplit-payin-1" });
    expect(calls[0]?.url).toContain("/transaction/initialize");
    expect(calls[0]?.body).toMatchObject({
      email: "ada@example.com",
      amount: 60_000_000,
      reference: "paysplit-payin-1",
      channels: ["card"],
      metadata: { paysplit_payin_id: "1", paysplit_purpose: "paysplit_test_salary" },
      callback_url: "https://app.example/admin/users/1",
    });
  });

  it("refuses to run on a live key", async () => {
    const live = createPaystackProvider({ secretKey: "sk_live_x", preferredBank: "test-bank", fetch: async () => json(200, {}) });
    const result = await live.createTestCheckout({ email: "a@b.c", amountKobo: 100n, reference: "r", metadata: {} });
    expect(result.ok).toBe(false);
  });

  it("passes Paystack's refusal on", async () => {
    const fake: typeof fetch = async () => json(400, { status: false, message: "Duplicate Transaction Reference" });
    const result = await provider(fake).createTestCheckout({ email: "a@b.c", amountKobo: 100n, reference: "r", metadata: {} });
    expect(result).toEqual({ ok: false, reason: "Duplicate Transaction Reference" });
  });
});

describe("Paystack transfers", () => {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

  it("sends the idempotency key as the transfer reference", async () => {
    const calls: { url: string; body: unknown }[] = [];
    const fake: typeof fetch = async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return json(200, { status: true, data: { status: "pending", transfer_code: "TRF_x" } });
    };
    const result = await provider(fake).transfer({ idempotencyKey: "ps_tr_0123456789abcdef", amountKobo: 10_000_000n, recipientCode: "RCP_1", reason: "Mum" });
    expect(result).toEqual({ outcome: "pending", transferCode: "TRF_x", note: null });
    expect(calls[0]?.body).toMatchObject({ reference: "ps_tr_0123456789abcdef", amount: 10_000_000, recipient: "RCP_1", source: "balance" });
  });

  it("calls a timeout uncertain, never failed", async () => {
    const fake: typeof fetch = async () => {
      throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
    };
    const result = await provider(fake).transfer({ idempotencyKey: "ps_tr_0123456789abcdef", amountKobo: 100n, recipientCode: "RCP_1", reason: "x" });
    expect(result.outcome).toBe("uncertain");
  });

  it("calls a 5xx uncertain", async () => {
    const fake: typeof fetch = async () => json(502, { status: false, message: "Bad gateway" });
    const result = await provider(fake).transfer({ idempotencyKey: "ps_tr_0123456789abcdef", amountKobo: 100n, recipientCode: "RCP_1", reason: "x" });
    expect(result.outcome).toBe("uncertain");
  });

  it("checks Paystack's record before calling a 4xx a failure", async () => {
    const urls: string[] = [];
    const fake: typeof fetch = async (url) => {
      urls.push(String(url));
      if (String(url).endsWith("/transfer")) return json(400, { status: false, message: "Duplicate Transfer Reference" });
      return json(200, { status: true, data: { status: "success", transfer_code: "TRF_y" } });
    };
    const result = await provider(fake).transfer({ idempotencyKey: "ps_tr_0123456789abcdef", amountKobo: 100n, recipientCode: "RCP_1", reason: "x" });
    expect(result).toEqual({ outcome: "success", transferCode: "TRF_y" });
    expect(urls[1]).toContain("/transfer/verify/ps_tr_0123456789abcdef");
  });

  it("reports failed when Paystack has no record of a refused transfer", async () => {
    const fake: typeof fetch = async (url) =>
      String(url).endsWith("/transfer")
        ? json(400, { status: false, message: "Your balance is not enough to fulfil this request" })
        : json(404, { status: false, message: "Transfer not found" });
    const result = await provider(fake).transfer({ idempotencyKey: "ps_tr_0123456789abcdef", amountKobo: 100n, recipientCode: "RCP_1", reason: "x" });
    expect(result).toEqual({ outcome: "failed", transferCode: null, reason: "Your balance is not enough to fulfil this request" });
  });
});
