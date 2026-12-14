import "server-only";
import { isAdmin } from "@paysplit/db";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { createSupabaseServerClient } from "@/lib/supabase/server";

/**
 * FR-29: the admin area is only for accounts listed in admin_users. A
 * customer session is sent to the admin sign-in page with an explanation,
 * never shown admin data. Checked on the server for every admin page.
 */
export async function requireAdmin(nextPath: string) {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) redirect(`/admin/sign-in?next=${encodeURIComponent(nextPath)}`);
  if (!(await isAdmin(getDb(), data.user.id))) redirect("/admin/sign-in?error=not_admin");
  return data.user;
}
