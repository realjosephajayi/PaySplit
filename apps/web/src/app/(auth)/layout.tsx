import Link from "next/link";
import type { ReactNode } from "react";
import { CloseIcon } from "@/components/icons";
import { LandingBackdrop, LandingScene } from "@/components/landing";

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <LandingBackdrop>
      <div className="fixed inset-0 flex overflow-hidden" aria-hidden="true" inert>
        <LandingScene background />
      </div>
      <div aria-hidden="true" className="fixed inset-0 bg-black/25 backdrop-blur-[4px]" />
      <main className="relative flex min-h-dvh items-center justify-center px-4 py-6">
        <div className="ps-auth relative w-full max-w-[540px] rounded-modal bg-white p-6 text-gray-850 shadow-xl">
          <Link href="/" aria-label="Close and go to the home page"
            className="absolute top-5 right-5 rounded-lg p-2 text-gray-700 hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-primary-500">
            <CloseIcon />
          </Link>
          {children}
        </div>
      </main>
    </LandingBackdrop>
  );
}
