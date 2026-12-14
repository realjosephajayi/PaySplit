import type { Metadata } from "next";
import Link from "next/link";
import { AuthHeader } from "@/components/auth-ui";
import { Notice } from "@/components/form";
import { buttonClass } from "@/components/ui";
import { getPendingEmail, maskEmail } from "@/lib/auth";
import { VerifyCodeForm } from "./verify-email-forms";

export const metadata: Metadata = { title: "Verify your email · PaySplit" };

export default async function VerifyEmailPage(props: PageProps<"/verify-email">) {
  const params = await props.searchParams;
  const email = await getPendingEmail();

  if (!email) {
    return (
      <div className="flex flex-col gap-4">
        <AuthHeader title="Verify your email">
          We could not tell which address to verify. Sign in with your email and password, and we will send a new link if you need one.
        </AuthHeader>
        <Link href="/sign-in" className={`${buttonClass.primary} h-12 w-full`}>
          Go to sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <AuthHeader title="Please check your email">
        Open the link or enter the code sent to <strong className="text-gray-850">{maskEmail(email)}</strong>.
      </AuthHeader>
      {params.reason === "unverified" ? <Notice tone="info">Verify your email address to finish signing in.</Notice> : null}
      <VerifyCodeForm />
    </div>
  );
}
