/**
 * Form rules shared by the browser (live hints) and the server (enforcement).
 * The server always re-validates: the browser checks are only for feedback.
 */
import { z } from "zod";

/** FR-01: shown on the sign-up and reset forms, and enforced on the server. */
export const PASSWORD_RULES = [
  { id: "length", label: "8 to 72 characters", test: (p: string) => p.length >= 8 && p.length <= 72 },
  { id: "lower", label: "A lowercase letter", test: (p: string) => /[a-z]/.test(p) },
  { id: "upper", label: "An uppercase letter", test: (p: string) => /[A-Z]/.test(p) },
  { id: "digit", label: "A number", test: (p: string) => /\d/.test(p) },
  { id: "symbol", label: "A symbol, such as ! or #", test: (p: string) => /[^A-Za-z0-9]/.test(p) },
] as const;

const password = z
  .string()
  .refine((p) => PASSWORD_RULES.every((rule) => rule.test(p)), "Your password does not meet every requirement below.");

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, "That email address is too long.")
  .pipe(z.email("Enter a valid email address, like name@example.com."));

const personName = (label: string) =>
  z
    .string()
    .trim()
    .min(1, { message: `Enter your ${label}.`, abort: true })
    .max(60, `Your ${label} must be 60 characters or fewer.`)
    .regex(/^\p{L}[\p{L}\p{M}' .-]*$/u, `Your ${label} can only use letters, spaces, hyphens and apostrophes.`);

export const registrationDetails = z
  .object({
    firstName: personName("first name"),
    lastName: personName("last name"),
    email,
  });

export const signUpSchema = registrationDetails.extend({
    password,
    confirmPassword: z.string().min(1, "Confirm your password."),
  })
  .refine((v) => v.password === v.confirmPassword, { path: ["confirmPassword"], message: "The passwords do not match." });

export const signInSchema = z.object({
  email,
  password: z.string().min(1, "Enter your password."),
});

export const emailOnlySchema = z.object({ email });

export const verifyCodeSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6,10}$/, "Enter the code from the email: 6 to 10 digits."),
});

export const newPasswordSchema = z
  .object({ password, confirmPassword: z.string().min(1, "Confirm your new password.") })
  .refine((v) => v.password === v.confirmPassword, { path: ["confirmPassword"], message: "The passwords do not match." });

/** State returned by every form action, for useActionState. */
export type FormState = {
  status: "idle" | "error" | "success";
  message?: string;
  fieldErrors?: Record<string, string[] | undefined>;
  /** Non-secret values to put back in the form after an error. Never passwords. */
  values?: Record<string, string>;
};

export const idleState: FormState = { status: "idle" };

/** Turns a Zod error into FormState field errors. */
export function fieldErrorsOf(error: z.ZodError): FormState["fieldErrors"] {
  return z.flattenError(error).fieldErrors as FormState["fieldErrors"];
}

/** Reads a FormData field as a string ("" when missing or a file). */
export function field(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

/** Only same-site paths are allowed as post-login redirects, never another origin. */
export function safeNextPath(next: string | null | undefined, fallback = "/dashboard"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return fallback;
  return next;
}
