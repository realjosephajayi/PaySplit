"use server";

import { audit, isAdmin } from "@paysplit/db";
import { redirect } from "next/navigation";
import { authErrorMessage } from "@/lib/auth-errors";
import { getDb } from "@/lib/db";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { field, fieldErrorsOf, signInSchema, type FormState } from "@/lib/validation";

/**
 * FR-29: admin sign-in with the same Supabase credentials, then a check
 * against admin_users. A customer account is signed straight back out, and
 * both outcomes are written to the audit log.
 */
export async function adminSignIn(_prev: FormState, formData: FormData): Promise<FormState> {
  const input = { email: field(formData, "email"), password: field(formData, "password") };
  const parsed = signInSchema.safeParse(input);
  if (!parsed.success) return { status: "error", fieldErrors: fieldErrorsOf(parsed.error), values: { email: input.email } };

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error || !data.user) {
    return { status: "error", message: authErrorMessage(error, "We couldn't sign you in. Please try again."), values: { email: input.email } };
  }
  const db = getDb();
  if (!(await isAdmin(db, data.user.id))) {
    await audit(db, { type: "user", id: data.user.id }, "admin.sign_in_refused", { type: "admin_area" });
    await supabase.auth.signOut();
    return { status: "error", message: "This account does not have admin access.", values: { email: input.email } };
  }
  await audit(db, { type: "admin", id: data.user.id }, "admin.signed_in", { type: "admin_area" });
  redirect("/admin");
}

export async function adminSignOut(): Promise<void> {
  const supabase = await createSupabaseServerClient();
  await supabase.auth.signOut();
  redirect("/admin/sign-in?signed_out=1");
}
