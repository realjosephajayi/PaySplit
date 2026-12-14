import type { Metadata } from "next";
import Link from "next/link";
import { AuthHeader, authLink } from "@/components/auth-ui";
import { Notice } from "@/components/form";
import { safeNextPath } from "@/lib/validation";
import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = { title: "Sign in · PaySplit" };

const LINK_ERRORS: Record<string, string> = {
  link_expired: "That link has expired. Sign in, or request a new email.",
  link_invalid: "That link is not valid or was already used. Sign in, or request a new email.",
  link_other_browser:
    "Your email is verified, but the link opened in a different browser from the one you signed up in. Sign in here to continue.",
};

export default async function SignInPage(props: PageProps<"/sign-in">) {
  const params = await props.searchParams;
  const one = (key: string) => (typeof params[key] === "string" ? params[key] : undefined);
  const error = one("error");
  const next = safeNextPath(one("next"));

  return (
    <div className="flex flex-col gap-5">
      <AuthHeader title="Welcome back!">Please enter your details, to log in to your account</AuthHeader>
      {error && LINK_ERRORS[error] ? <Notice tone="error">{LINK_ERRORS[error]}</Notice> : null}
      {one("signed_out") ? <Notice tone="info">You have signed out.</Notice> : null}
      {one("reset") ? <Notice tone="success">Your password was updated. Sign in with your new password.</Notice> : null}
      <SignInForm next={next} />
      <p className="-mt-2 text-center text-base text-gray-700">
        Don&apos;t have an account?{" "}
        <Link href="/sign-up" className={authLink}>
          Create One
        </Link>
      </p>
    </div>
  );
}
