import Link from "next/link";
import { adminSignOut } from "@/app/actions/admin";
import { NavLinks } from "@/components/app-shell-client";
import { LogoMark } from "@/components/icons";

const ADMIN_NAV = [
  { href: "/admin", label: "Overview", exact: true },
  { href: "/admin/users", label: "Manage Users" },
] as const;

/** Admin top navigation from the Figma Admin frames: Overview and Manage Users, name and Log Out. */
export function AdminHeader({ name }: { name: string }) {
  return (
    <header className="sticky top-0 z-30 border-b border-gray-100 bg-white/95 backdrop-blur">
      <div className="mx-auto flex h-16 w-full max-w-[90rem] items-center justify-between gap-4 px-4 sm:px-8">
        <Link href="/admin" className="flex items-center gap-2 rounded-lg text-lg font-semibold text-gray-850 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none">
          <LogoMark />
          Paysplit <span className="rounded-md bg-gray-50 px-1.5 py-0.5 text-xs font-medium text-gray-700">Admin</span>
        </Link>
        <NavLinks items={ADMIN_NAV} className="hidden h-full md:flex" />
        <div className="flex items-center gap-3">
          <span className="hidden h-10 items-center gap-2 rounded-xl border border-gray-150 bg-white pr-3 pl-1.5 text-sm text-gray-850 sm:flex">
            <span aria-hidden="true" className="flex size-7 items-center justify-center rounded-full bg-primary-800 text-xs font-semibold text-white">
              {name.slice(0, 1).toUpperCase()}
            </span>
            {name}
          </span>
          <form action={adminSignOut}>
            <button
              type="submit"
              className="h-10 rounded-xl border border-gray-150 px-4 text-sm text-gray-850 hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none"
            >
              Log Out
            </button>
          </form>
        </div>
      </div>
      <NavLinks items={ADMIN_NAV} className="flex h-12 overflow-x-auto border-t border-gray-100 px-2 md:hidden" />
    </header>
  );
}
