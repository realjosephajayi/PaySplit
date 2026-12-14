/**
 * Dojah adapter for the VerificationProvider port (FR-04).
 *
 * Step 1, identity: GET /api/v1/kyc/nin?nin=… or /api/v1/kyc/bvn/full?bvn=…
 * Step 2, liveness: POST /api/v1/ml/liveness (is this a live face?) and
 *   POST /api/v1/kyc/{nin|bvn}/verify (does the selfie match the record?).
 *   Both must pass. Any provider error is reported as an error, never a pass.
 *
 * Headers: `AppId` and `Authorization: <secret key>` (no "Bearer").
 * Sandbox: https://sandbox.dojah.io, test NIN 70123456789, test BVN 22222222222.
 * Responses can carry personal data (names, photos); this adapter returns
 * none of it, only the outcome.
 */
import type { IdentityCheckResult, KycIdType, LivenessCheckResult, VerificationProvider } from "@paysplit/core";
import { pick, pickString, providerMessage, requestJson, type HttpOptions } from "./http";

export interface DojahConfig extends HttpOptions {
  baseUrl: string;
  appId: string;
  secretKey: string;
  /** Face match threshold, 50 to 100. Dojah's default is 90. */
  matchThreshold?: number;
}

const ID_PATTERN = /^\d{11}$/;

export function createDojahProvider(config: DojahConfig): VerificationProvider {
  const baseUrl = config.baseUrl.replace(/\/+$/, "");
  const headers = { AppId: config.appId, Authorization: config.secretKey };
  const http = { fetch: config.fetch, timeoutMs: config.timeoutMs ?? 30_000 } satisfies HttpOptions;
  const threshold = config.matchThreshold ?? 90;

  const errorFor = (status: number, body: unknown): string => {
    if (status === 401 || status === 403) return "Dojah rejected PaySplit's credentials. Check DOJAH_APP_ID and DOJAH_SECRET_KEY.";
    if (status === 402) return "The Dojah wallet has no balance for this check.";
    if (status === 429) return "Too many verification attempts. Wait a minute and try again.";
    return providerMessage(body, `Dojah answered ${status}.`);
  };

  return {
    name: "dojah",

    async startKyc({ idType, idNumber }): Promise<IdentityCheckResult> {
      if (!ID_PATTERN.test(idNumber)) return { outcome: "not_found", message: `A ${idType.toUpperCase()} is 11 digits.` };
      const path = idType === "nin" ? `/api/v1/kyc/nin?nin=${idNumber}` : `/api/v1/kyc/bvn/full?bvn=${idNumber}`;
      const result = await requestJson(`${baseUrl}${path}`, { method: "GET", headers }, http);
      if (result.kind === "network_error") return { outcome: "error", message: `Dojah ${result.message}. Try again.` };
      if (result.status === 404 || (result.status === 400 && /not found|no record|invalid/i.test(providerMessage(result.body, "")))) {
        return { outcome: "not_found", message: `We could not find that ${idType.toUpperCase()}. Check the number and try again.` };
      }
      if (result.status < 200 || result.status >= 300) return { outcome: "error", message: errorFor(result.status, result.body) };
      const entity = pick(result.body, "entity");
      if (!entity || typeof entity !== "object") {
        return { outcome: "not_found", message: `We could not find that ${idType.toUpperCase()}. Check the number and try again.` };
      }
      return { outcome: "found", providerReference: pickString(result.body, "reference_id") ?? pickString(entity, "reference_id") };
    },

    async submitLiveness({ idType, idNumber, selfieBase64 }): Promise<LivenessCheckResult> {
      const image = selfieBase64.replace(/^data:image\/[a-z]+;base64,/i, "");

      const liveness = await requestJson(`${baseUrl}/api/v1/ml/liveness`, { method: "POST", headers, body: { image } }, http);
      if (liveness.kind === "network_error") return { outcome: "error", message: `Dojah ${liveness.message}. Try again.` };
      if (liveness.status < 200 || liveness.status >= 300) return { outcome: "error", message: errorFor(liveness.status, liveness.body) };
      const livenessPassed = pick(liveness.body, "entity", "liveness", "liveness_check") === true;
      const faceDetected = pick(liveness.body, "entity", "face", "face_detected");

      const path = idType === "nin" ? "/api/v1/kyc/nin/verify" : "/api/v1/kyc/bvn/verify";
      const match = await requestJson(
        `${baseUrl}${path}`,
        { method: "POST", headers, body: { [idType]: idNumber, selfie_image: image, threshold } },
        http,
      );
      if (match.kind === "network_error") return { outcome: "error", message: `Dojah ${match.message}. Try again.` };
      if (match.status < 200 || match.status >= 300) return { outcome: "error", message: errorFor(match.status, match.body) };
      const faceMatched = pick(match.body, "entity", "selfie_verification", "match") === true;
      const confidence = pick(match.body, "entity", "selfie_verification", "confidence_value");
      const matchConfidenceBps = typeof confidence === "number" && Number.isFinite(confidence) ? Math.round(confidence * 100) : null;

      const passed = livenessPassed && faceMatched;
      let message: string | null = null;
      if (faceDetected === false) message = "We could not see a face. Face the camera in good light and try again.";
      else if (!livenessPassed) message = "The liveness check did not pass. Use a live photo, not a picture of a screen or print.";
      else if (!faceMatched) message = `The selfie did not match your ${idType.toUpperCase()} record. Try again in good light.`;
      return { outcome: passed ? "passed" : "failed", matchConfidenceBps, livenessPassed, faceMatched, message };
    },
  };
}

export const KYC_ID_TYPES: readonly KycIdType[] = ["bvn", "nin"];
