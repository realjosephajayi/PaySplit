import type { AuthError } from "@supabase/supabase-js";

/**
 * Plain-language messages for Supabase Auth errors. Unknown errors get a
 * generic message; only the error code is logged, never the email.
 */
export function authErrorMessage(error: AuthError | null | undefined, fallback = "Something went wrong. Please try again."): string {
  switch (error?.code) {
    case "invalid_credentials":
      return "That email and password do not match an account.";
    case "email_not_confirmed":
      return "Verify your email address before you sign in.";
    case "weak_password":
      return "Choose a stronger password that meets every requirement.";
    case "same_password":
      return "Choose a password you have not used for this account before.";
    case "otp_expired":
      return "That code or link has expired. Request a new one.";
    case "over_email_send_rate_limit":
    case "over_request_rate_limit":
      return "Too many attempts. Wait a minute, then try again.";
    case "email_address_invalid":
      return "That email address can't receive mail. Use another one.";
    case "signup_disabled":
      return "Sign-ups are closed right now.";
    default:
      if (error) console.error("[auth] unexpected Supabase Auth error", { code: error.code, status: error.status });
      return fallback;
  }
}

export function isRateLimited(error: AuthError | null | undefined): boolean {
  return error?.code === "over_email_send_rate_limit" || error?.code === "over_request_rate_limit";
}
