import "server-only";
import { profiles, salaryAccounts } from "@paysplit/db";
import { eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getDb } from "@/lib/db";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/** Remembers which address is waiting for verification, so it never goes in a URL. */
export const PENDING_EMAIL_COOKIE = "ps_pending_email";

export async function setPendingEmail(email: string) {
  (await cookies()).set(PENDING_EMAIL_COOKIE, email, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60,
  });
}

export async function getPendingEmail(): Promise<string | null> {
  return (await cookies()).get(PENDING_EMAIL_COOKIE)?.value ?? null;
}

export async function clearPendingEmail() {
  (await cookies()).delete(PENDING_EMAIL_COOKIE);
}

/** "ada.obi@gmail.com" → "a•••@gmail.com", for showing an address without exposing it in full. */
export function maskEmail(email: string): string {
  const [local = "", domain = ""] = email.split("@");
  return `${local.slice(0, 1)}•••@${domain}`;
}

/** The Supabase user for this request, fetched once per render (layout and page share it). */
const getSessionUser = cache(async () => {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  return { user: data.user, error };
});

/**
 * The signed-in user, verified with the Supabase Auth server. Redirects to
 * sign-in when there is no session, and to email verification when the
 * address is not confirmed yet (FR-01: no profile setup before verification).
 */
export async function requireVerifiedUser(nextPath: string) {
  const { user, error } = await getSessionUser();
  if (error || !user) redirect(`/sign-in?next=${encodeURIComponent(nextPath)}`);
  if (!user.email_confirmed_at) {
    if (user.email) await setPendingEmail(user.email).catch(() => undefined);
    redirect("/verify-email");
  }
  return user;
}

export type VerifiedUser = Awaited<ReturnType<typeof requireVerifiedUser>>;

/**
 * The user's profile row. It is normally created by the sign-up trigger; if it
 * is missing (for example the user signed up before migrations ran) it is
 * created here from the auth metadata, so onboarding can always resume.
 */
export async function getOrCreateProfile(user: VerifiedUser) {
  const db = getDb();
  const [existing] = await db.select().from(profiles).where(eq(profiles.id, user.id));
  if (existing) return existing;
  const meta = (user.user_metadata ?? {}) as { first_name?: unknown; last_name?: unknown };
  const [created] = await db
    .insert(profiles)
    .values({
      id: user.id,
      email: user.email ?? "",
      firstName: typeof meta.first_name === "string" ? meta.first_name.slice(0, 60) : "",
      lastName: typeof meta.last_name === "string" ? meta.last_name.slice(0, 60) : "",
    })
    .onConflictDoNothing()
    .returning();
  if (created) return created;
  const [row] = await db.select().from(profiles).where(eq(profiles.id, user.id));
  if (!row) throw new Error("Profile could not be loaded.");
  return row;
}

/**
 * What the top navigation shows: the name, KYC state and salary account.
 * Returns null when signed out or when it can't load; the page itself
 * redirects or shows its error state.
 */
export async function getNavAccount() {
  try {
    const { user } = await getSessionUser();
    if (!user?.email_confirmed_at) return null;
    const db = getDb();
    const [[profile], [account]] = await Promise.all([
      db.select().from(profiles).where(eq(profiles.id, user.id)),
      db.select().from(salaryAccounts).where(eq(salaryAccounts.userId, user.id)),
    ]);
    const meta = (user.user_metadata ?? {}) as { first_name?: unknown; last_name?: unknown };
    const firstName = profile?.firstName || (typeof meta.first_name === "string" ? meta.first_name : "");
    const lastName = profile?.lastName || (typeof meta.last_name === "string" ? meta.last_name : "");
    return {
      firstName,
      lastName,
      email: user.email ?? "",
      verified: profile?.kycStatus === "approved",
      account:
        account?.status === "active" && account.accountNumber
          ? { number: account.accountNumber, name: account.accountName ?? "", bank: account.bankName ?? "" }
          : null,
    };
  } catch {
    return null;
  }
}

export type NavAccount = NonNullable<Awaited<ReturnType<typeof getNavAccount>>>;
