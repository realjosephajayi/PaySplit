import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { clearPendingEmail } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/validation";

const OTP_TYPES: readonly EmailOtpType[] = ["signup", "email", "recovery", "invite", "magiclink", "email_change"];

/**
 * Lands every link Supabase emails (sign-up verification and password reset)
 * and turns it into a session, then continues to `next`.
 * - `?code=` comes from the default email templates (PKCE). It works in the
 *   browser that asked for the email.
 * - `?token_hash=&type=` comes from custom templates and works in any browser.
 * Expired or reused links never verify anything (FR-01).
 */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;
  const fallbackNext = type === "recovery" ? "/reset-password" : "/welcome";
  const next = safeNextPath(searchParams.get("next"), fallbackNext);

  const fail = (reason: string) => NextResponse.redirect(new URL(`/sign-in?error=${reason}`, request.url));

  if (searchParams.get("error_code") === "otp_expired") return fail("link_expired");
  if (searchParams.get("error")) return fail("link_invalid");

  const supabase = await createSupabaseServerClient();
  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    // Supabase has already verified the email before it sends the user here, so
    // a failed exchange (for example a different browser) just means "sign in".
    if (error) return fail("link_other_browser");
  } else if (tokenHash && type && OTP_TYPES.includes(type)) {
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
    if (error) return fail(error.code === "otp_expired" ? "link_expired" : "link_invalid");
  } else {
    return fail("link_invalid");
  }

  await clearPendingEmail();
  return NextResponse.redirect(new URL(next, request.url));
}
