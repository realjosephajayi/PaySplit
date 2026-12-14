import type { Metadata } from "next";
import Link from "next/link";
import { AuthHeader } from "@/components/auth-ui";
import { buttonClass } from "@/components/ui";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { ResetPasswordForm } from "./reset-password-form";

export const metadata: Metadata = { title: "Choose a new password · PaySplit" };

/** Reached from the reset email via /auth/confirm, which signs the user in for this step. */
export default async function ResetPasswordPage() {
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getUser();

  if (!data.user) {
    return (
      <div className="flex flex-col gap-4">
        <AuthHeader title="This reset link has expired">Reset links work once, for one hour, in the browser that asked for them. Request a new one.</AuthHeader>
        <Link href="/forgot-password" className={`${buttonClass.primary} h-12 w-full`}>
          Request a new link
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <AuthHeader title="Choose a new password">You will stay signed in on this device after you save it.</AuthHeader>
      <ResetPasswordForm />
    </div>
  );
}
