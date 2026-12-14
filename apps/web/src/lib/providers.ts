import "server-only";
import type { PaymentProvider, SecretBox, VerificationProvider } from "@paysplit/core";
import { createDojahProvider, createPaystackProvider, createSecretBox } from "@paysplit/providers";
import { MissingEnvError } from "@/lib/env";

/**
 * Provider adapters, built from server-only environment variables. Secrets
 * never reach the browser: none of these names start with NEXT_PUBLIC_.
 */
function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new MissingEnvError(name);
  return value;
}

let payments: PaymentProvider | undefined;
let verifier: VerificationProvider | undefined;
let box: SecretBox | undefined;

export function isPaystackTestMode(): boolean {
  return process.env.PAYSTACK_SECRET_KEY?.startsWith("sk_test_") === true;
}

export function getPayments(): PaymentProvider {
  payments ??= createPaystackProvider({
    secretKey: required("PAYSTACK_SECRET_KEY"),
    webhookSecret: process.env.PAYSTACK_WEBHOOK_SECRET || undefined,
    preferredBank: process.env.PAYSTACK_DVA_PREFERRED_BANK || "test-bank",
  });
  return payments;
}

export function getVerifier(): VerificationProvider {
  verifier ??= createDojahProvider({
    baseUrl: process.env.DOJAH_BASE_URL || "https://sandbox.dojah.io",
    appId: required("DOJAH_APP_ID"),
    secretKey: required("DOJAH_SECRET_KEY"),
  });
  return verifier;
}

export function getSecretBox(): SecretBox {
  box ??= createSecretBox(required("KYC_ENCRYPTION_KEY"));
  return box;
}

/** Paystack's demo bank for paying test salaries into a test-bank account (Paystack docs, test payments). */
export const DEMO_BANK = {
  url: "https://demobank.paystackintegrations.com/",
  accountNumber: "1230001644",
  pin: "0000",
} as const;
