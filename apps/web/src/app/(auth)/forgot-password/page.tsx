import type { Metadata } from "next";
import Link from "next/link";
import { AuthHeader, authLink } from "@/components/auth-ui";
import { ForgotPasswordForm } from "./forgot-password-form";

export const metadata: Metadata = { title: "Reset your password · PaySplit" };

export default function ForgotPasswordPage() {
  return (
    <div className="flex flex-col gap-6">
      <AuthHeader title="Reset your password">Enter the email you signed up with and we will send you a reset link.</AuthHeader>
      <ForgotPasswordForm />
      <p className="text-center text-sm">
        <Link href="/sign-in" className={authLink}>
          Back to sign in
        </Link>
      </p>
    </div>
  );
}
