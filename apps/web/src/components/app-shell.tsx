import Link from "next/link";
import type { ReactNode } from "react";
import { BellIcon, LogoMark } from "@/components/icons";
import { AccountMenu, NavLinks } from "@/components/app-shell-client";
import type { NavAccount } from "@/lib/auth";

export const NAV_ITEMS = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/splits", label: "Transactions" },
  { href: "/destinations", label: "Destination" },
  { href: "/rules", label: "Split Rules" },
] as const;

const iconButton =
  "flex size-10 items-center justify-center rounded-xl border border-gray-150 bg-white text-gray-850 transition hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none";

/** The Figma top navigation: logo, four sections, then the bell and the account menu. */
export function TopNav({ account }: { account: NavAccount | null }) {
  return (
    <header className="sticky top-0 z-30 border-b border-gray-100 bg-white/95 backdrop-blur">
      <div className="mx-auto flex h-16 w-full max-w-[90rem] items-center justify-between gap-4 px-4 sm:px-8">
        <Link href="/dashboard" className="flex items-center gap-2 rounded-lg text-lg font-semibold text-gray-850 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none">
          <LogoMark />
          Paysplit
        </Link>
        <NavLinks items={NAV_ITEMS} className="hidden h-full md:flex" />
        <div className="flex items-center gap-3">
          <Link href="/splits" className={iconButton} aria-label="Recent activity">
            <BellIcon />
          </Link>
          <AccountMenu account={account} />
        </div>
      </div>
      <NavLinks items={NAV_ITEMS} className="flex h-12 overflow-x-auto border-t border-gray-100 px-2 md:hidden" />
    </header>
  );
}

/** Signed-in frame used by every user page. */
export function AppShell({ account, children }: { account: NavAccount | null; children: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:shadow-xl">
        Skip to content
      </a>
      <TopNav account={account} />
      <main id="main" className="flex flex-1 flex-col">
        {children}
      </main>
    </div>
  );
}

/** Standard page body under the nav (the dashboard draws its own full-width hero first). */
export function PageBody({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`mx-auto flex w-full max-w-[90rem] flex-1 flex-col gap-6 px-4 py-6 sm:px-8 sm:py-8 ${className}`}>{children}</div>;
}
