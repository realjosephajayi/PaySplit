/**
 * Request schemas for /api/v1, shared by the route handlers and the forms.
 * Money comes in as a naira string ("100,000" or "1250.50") and is parsed to
 * kobo with string arithmetic (parseNaira), never through a float.
 */
import { MoneyError, parseNaira, parsePercent } from "@paysplit/core";
import { z } from "zod";

export const nairaAmount = z
  .string()
  .trim()
  .min(1, "Enter an amount.")
  .transform((value, ctx) => {
    try {
      const kobo = parseNaira(value);
      if (kobo <= 0n) {
        ctx.addIssue({ code: "custom", message: "Enter an amount above ₦0." });
        return z.NEVER;
      }
      return kobo;
    } catch (error) {
      ctx.addIssue({ code: "custom", message: error instanceof MoneyError ? "Enter an amount like 100,000 or 1250.50." : "Invalid amount." });
      return z.NEVER;
    }
  });

const percent = z
  .string()
  .trim()
  .transform((value, ctx) => {
    try {
      const bps = Number(parsePercent(value));
      if (bps <= 0) {
        ctx.addIssue({ code: "custom", message: "Enter a percentage above 0." });
        return z.NEVER;
      }
      return bps;
    } catch {
      ctx.addIssue({ code: "custom", message: "Enter a percentage from 0.01 to 100, like 10 or 12.5." });
      return z.NEVER;
    }
  });

export const identitySchema = z.object({
  idType: z.enum(["bvn", "nin"], "Choose BVN or NIN."),
  idNumber: z.string().trim().regex(/^\d{11}$/, "Enter the 11-digit number."),
});

/** A JPEG or PNG data URL, at most about 3 MB. */
export const livenessSchema = z.object({
  selfie: z
    .string()
    .max(4_000_000, "That photo is too large. Try again with the camera.")
    .regex(/^data:image\/(jpeg|png);base64,[A-Za-z0-9+/=]+$/, "Take a photo with the camera, or upload a JPEG or PNG."),
});

export const walletSchema = z.object({
  name: z.string().trim().min(1, "Enter a wallet name.").max(60),
  category: z.enum(["savings", "emergency", "rent", "bills", "education", "travel", "investment", "other"], "Choose a category."),
  target: z.string().trim().optional().transform((v, ctx) => {
    if (!v) return null;
    const parsed = nairaAmount.safeParse(v);
    if (!parsed.success) {
      ctx.addIssue({ code: "custom", message: "Enter a target like 500,000, or leave it empty." });
      return z.NEVER;
    }
    return parsed.data;
  }),
  description: z.string().trim().max(280).optional().transform((v) => v || null),
});

export const beneficiarySchema = z.object({
  nickname: z.string().trim().max(60).optional().transform((v) => v || null),
  category: z.enum(["family", "personal", "rent", "utilities", "education", "bills", "other"], "Choose a category."),
  bankCode: z.string().trim().min(1, "Choose a bank.").max(10),
  accountNumber: z.string().trim().regex(/^\d{10}$/, "An account number is 10 digits."),
  narration: z.string().trim().max(100).optional().transform((v) => v || null),
});

export const ruleSchema = z
  .object({
    name: z.string().trim().min(1, "Enter a rule name.").max(60),
    destinationType: z.enum(["wallet", "beneficiary"]),
    destinationId: z.uuid("Choose a destination."),
    method: z.enum(["fixed", "percentage"]),
    value: z.string().trim().min(1, "Enter an amount or percentage."),
    priority: z.coerce.number().int("Priority is a whole number.").min(1, "Priority is 1 to 10.").max(10, "Priority is 1 to 10."),
  })
  .transform((input, ctx) => {
    const parsed = input.method === "fixed" ? nairaAmount.safeParse(input.value) : percent.safeParse(input.value);
    if (!parsed.success) {
      ctx.addIssue({ code: "custom", path: ["value"], message: parsed.error.issues[0]?.message ?? "Invalid value." });
      return z.NEVER;
    }
    return {
      name: input.name,
      destinationType: input.destinationType,
      destinationId: input.destinationId,
      method: input.method,
      amountKobo: input.method === "fixed" ? (parsed.data as bigint) : null,
      percentBps: input.method === "percentage" ? (parsed.data as number) : null,
      priority: input.priority,
    };
  });

export const runNowSchema = z.object({
  salaryPaymentId: z.uuid(),
  planHash: z.string().regex(/^[0-9a-f]{64}$/),
});

export const adminPayinSchema = z.object({
  userId: z.uuid(),
  amount: nairaAmount,
});
