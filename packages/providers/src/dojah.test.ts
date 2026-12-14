import { describe, expect, it } from "vitest";
import { createDojahProvider } from "./dojah";
import { createSecretBox } from "./secret-box";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

function dojah(handler: (url: string, init?: RequestInit) => Response) {
  const seen: { url: string; headers: Headers; body: unknown }[] = [];
  const fake: typeof fetch = async (url, init) => {
    seen.push({ url: String(url), headers: new Headers(init?.headers), body: init?.body ? JSON.parse(String(init.body)) : null });
    return handler(String(url), init);
  };
  return { provider: createDojahProvider({ baseUrl: "https://sandbox.dojah.io/", appId: "app", secretKey: "secret", fetch: fake }), seen };
}

describe("Dojah identity lookup", () => {
  it("looks a NIN up with AppId and the raw secret key", async () => {
    const { provider, seen } = dojah(() => json(200, { entity: { first_name: "John" } }));
    expect(await provider.startKyc({ idType: "nin", idNumber: "70123456789" })).toEqual({ outcome: "found", providerReference: null });
    expect(seen[0]?.url).toBe("https://sandbox.dojah.io/api/v1/kyc/nin?nin=70123456789");
    expect(seen[0]?.headers.get("AppId")).toBe("app");
    expect(seen[0]?.headers.get("Authorization")).toBe("secret");
  });

  it("uses the full BVN lookup", async () => {
    const { provider, seen } = dojah(() => json(200, { entity: { bvn: "22222222222" } }));
    await provider.startKyc({ idType: "bvn", idNumber: "22222222222" });
    expect(seen[0]?.url).toBe("https://sandbox.dojah.io/api/v1/kyc/bvn/full?bvn=22222222222");
  });

  it("reports not found without calling Dojah for a malformed number", async () => {
    const { provider, seen } = dojah(() => json(200, {}));
    expect((await provider.startKyc({ idType: "nin", idNumber: "123" })).outcome).toBe("not_found");
    expect(seen).toHaveLength(0);
  });

  it("treats an outage as an error, never as found", async () => {
    const { provider } = dojah(() => json(424, { error: "upstream unavailable" }));
    expect((await provider.startKyc({ idType: "nin", idNumber: "70123456789" })).outcome).toBe("error");
  });
});

describe("Dojah liveness and face match", () => {
  const pass = (url: string) =>
    url.endsWith("/ml/liveness")
      ? json(200, { entity: { liveness: { liveness_check: true, liveness_probability: 98 }, face: { face_detected: true } } })
      : json(200, { entity: { selfie_verification: { confidence_value: 99.81, match: true } } });

  it("passes only when both liveness and face match pass", async () => {
    const { provider, seen } = dojah(pass);
    const result = await provider.submitLiveness({ idType: "nin", idNumber: "70123456789", selfieBase64: "data:image/jpeg;base64,AAAA" });
    expect(result).toMatchObject({ outcome: "passed", matchConfidenceBps: 9981, livenessPassed: true, faceMatched: true });
    expect(seen[1]?.body).toMatchObject({ nin: "70123456789", selfie_image: "AAAA" });
  });

  it("fails when the face does not match", async () => {
    const { provider } = dojah((url) =>
      url.endsWith("/ml/liveness") ? pass(url) : json(200, { entity: { selfie_verification: { confidence_value: 40, match: false } } }),
    );
    const result = await provider.submitLiveness({ idType: "bvn", idNumber: "22222222222", selfieBase64: "AAAA" });
    expect(result.outcome).toBe("failed");
  });

  it("fails when liveness does not pass, even if the face matches", async () => {
    const { provider } = dojah((url) => (url.endsWith("/ml/liveness") ? json(200, { entity: { liveness: { liveness_check: false } } }) : pass(url)));
    expect((await provider.submitLiveness({ idType: "nin", idNumber: "70123456789", selfieBase64: "AAAA" })).outcome).toBe("failed");
  });

  it("reports a credentials problem as an error", async () => {
    const { provider } = dojah(() => json(401, { error: "unauthorized" }));
    const result = await provider.submitLiveness({ idType: "nin", idNumber: "70123456789", selfieBase64: "AAAA" });
    expect(result.outcome).toBe("error");
  });
});

describe("secret box", () => {
  const key = Buffer.alloc(32, 7).toString("base64");

  it("round-trips and never stores the plain number", () => {
    const box = createSecretBox(key);
    const sealed = box.seal("70123456789");
    expect(sealed).not.toContain("70123456789");
    expect(box.open(sealed)).toBe("70123456789");
  });

  it("refuses a tampered value", () => {
    const box = createSecretBox(key);
    const [v, iv, tag, ct] = box.seal("70123456789").split(".");
    const flipped = `${v}.${iv}.${tag}.${ct?.startsWith("A") ? `B${ct.slice(1)}` : `A${ct?.slice(1)}`}`;
    expect(() => box.open(flipped)).toThrow();
  });

  it("refuses a short key", () => {
    expect(() => createSecretBox(Buffer.alloc(16).toString("base64"))).toThrow(/32 bytes/);
  });
});
