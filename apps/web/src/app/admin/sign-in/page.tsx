import type { Metadata } from "next";
import Link from "next/link";
import { authLink, AuthHeader } from "@/components/auth-ui";
import { Notice } from "@/components/form";
import { CloseIcon } from "@/components/icons";
import { LandingBackdrop, LandingNav } from "@/components/landing";
import { AdminSignInForm } from "./sign-in-form";

export const metadata: Metadata = { title: "Admin sign in · PaySplit" };

/** FR-29: separate admin sign-in, styled as the Figma sign-in modal over the landing page. */
export default async function AdminSignInPage(props: PageProps<"/admin/sign-in">) {
  const params = await props.searchParams;
  return (
    <LandingBackdrop>
      <LandingNav />
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-black/40 backdrop-blur-[2px]" />
      <main className="relative z-10 flex flex-1 items-center justify-center px-4 pt-4 pb-16">
        <div className="relative flex w-full max-w-[480px] flex-col gap-6 rounded-modal bg-surface p-6 text-gray-850 shadow-xl sm:p-8">
          <Link
            href="/"
            aria-label="Close and go to the home page"
            className="absolute top-5 right-5 rounded-lg p-1 text-gray-800 hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none"
          >
            <CloseIcon />
          </Link>
          <AuthHeader title="Admin sign in">For PaySplit administrators only.</AuthHeader>
          {params.error === "not_admin" ? <Notice tone="error">This account does not have admin access.</Notice> : null}
          {params.signed_out ? <Notice tone="info">You have signed out.</Notice> : null}
          <AdminSignInForm />
          <p className="text-center text-sm">
            <Link href="/forgot-password" className={authLink}>
              Forgot your password?
            </Link>
          </p>
        </div>
      </main>
    </LandingBackdrop>
  );
}
