"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { clearPendingEmail, getPendingEmail, setPendingEmail } from "@/lib/auth";
import { authErrorMessage, isRateLimited } from "@/lib/auth-errors";
import { appUrl } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  emailOnlySchema,
  field,
  fieldErrorsOf,
  newPasswordSchema,
  safeNextPath,
  signInSchema,
  signUpSchema,
  verifyCodeSchema,
  type FormState,
} from "@/lib/validation";

async function origin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const proto = h.get("x-forwarded-proto") ?? "http";
  return appUrl(host ? `${proto}://${host}` : undefined);
}

/** Where the email link lands: /auth/confirm finishes sign-in, then goes to `next`. */
async function confirmUrl(next: string): Promise<string> {
  return `${await origin()}/auth/confirm?next=${encodeURIComponent(next)}`;
}

// ── FR-01: register ──

export async function signUp(_prev: FormState, formData: FormData): Promise<FormState> {
  const input = {
    firstName: field(formData, "firstName"),
    lastName: field(formData, "lastName"),
    email: field(formData, "email"),
    password: field(formData, "password"),
    confirmPassword: field(formData, "confirmPassword"),
  };
  const values = { firstName: input.firstName, lastName: input.lastName, email: input.email };
  const parsed = signUpSchema.safeParse(input);
  if (!parsed.success) {
    return { status: "error", message: "Check the highlighted fields.", fieldErrors: fieldErrorsOf(parsed.error), values };
  }

  const { firstName, lastName, email, password } = parsed.data;
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: await confirmUrl("/welcome"),
      data: { first_name: firstName, last_name: lastName },
    },
  });

  // An existing address gets the same answer as a new one, so the form never
  // reveals who has an account (duplicate registration handled safely).
  if (error && error.code !== "user_already_exists" && error.code !== "email_exists") {
    return { status: "error", message: authErrorMessage(error, "We couldn't create your account. Please try again."), values };
  }
  await setPendingEmail(email);
  redirect("/verify-email");
}

// ── FR-01: verify email ──

export async function verifyEmailCode(_prev: FormState, formData: FormData): Promise<FormState> {
  const email = await getPendingEmail();
  if (!email) return { status: "error", message: "Your session timed out. Sign in or sign up again to get a new code." };
  const parsed = verifyCodeSchema.safeParse({ code: field(formData, "code") });
  if (!parsed.success) return { status: "error", fieldErrors: fieldErrorsOf(parsed.error) };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.verifyOtp({ email, token: parsed.data.code, type: "email" });
  if (error) {
    const message = isRateLimited(error)
      ? authErrorMessage(error)
      : "That code is not valid or has expired. Check the latest email, or request a new code.";
    return { status: "error", fieldErrors: { code: [message] } };
  }
  await clearPendingEmail();
  redirect("/welcome");
}

export async function resendVerification(): Promise<FormState> {
  const email = await getPendingEmail();
  if (!email) return { status: "error", message: "Your session timed out. Sign in or sign up again to get a new email." };
  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.resend({
    type: "signup",
    email,
    options: { emailRedirectTo: await confirmUrl("/welcome") },
  });
  if (error) return { status: "error", message: authErrorMessage(error, "We couldn't send another email. Please try again.") };
  return { status: "success", message: "We sent a new email. It can take a minute to arrive. You can ask again in 60 seconds." };
}

// ── Sign in and out ──

export async function signIn(_prev: FormState, formData: FormData): Promise<FormState> {
  const input = { email: field(formData, "email"), password: field(formData, "password") };
  const next = safeNextPath(field(formData, "next"));
  const parsed = signInSchema.safeParse(input);
  if (!parsed.success) {
    return { status: "error", fieldErrors: fieldErrorsOf(parsed.error), values: { email: input.email } };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error?.code === "email_not_confirmed") {
    await setPendingEmail(parsed.data.email);
    redirect("/verify-email?reason=unverified");
  }
  if (error) {
    return { status: "error", message: authErrorMessage(error, "We couldn't sign you in. Please try again."), values: { email: input.email } };
  }
  redirect(next);
}

export async function signOut(): Promise<void> {
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut();
  redirect("/sign-in?signed_out=1");
}

// ── Password reset ──

export async function requestPasswordReset(_prev: FormState, formData: FormData): Promise<FormState> {
  const input = { email: field(formData, "email") };
  const parsed = emailOnlySchema.safeParse(input);
  if (!parsed.success) return { status: "error", fieldErrors: fieldErrorsOf(parsed.error), values: input };

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: await confirmUrl("/reset-password"),
  });
  if (isRateLimited(error)) return { status: "error", message: authErrorMessage(error), values: input };
  if (error) authErrorMessage(error); // Logged by code only; the answer stays the same.
  // Same answer whether or not the address has an account.
  return {
    status: "success",
    message: "If an account uses that email, we've sent a link to reset your password. Open it in this browser. It expires in one hour.",
  };
}

export async function updatePassword(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = newPasswordSchema.safeParse({
    password: field(formData, "password"),
    confirmPassword: field(formData, "confirmPassword"),
  });
  if (!parsed.success) return { status: "error", fieldErrors: fieldErrorsOf(parsed.error) };

  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) {
    return { status: "error", message: "Your reset link has expired. Request a new one from the sign-in page." };
  }
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) return { status: "error", message: authErrorMessage(error, "We couldn't update your password. Please try again.") };
  redirect("/dashboard?password=updated");
}
