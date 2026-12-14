import type { ReactNode } from "react";
import { requireAdmin } from "@/lib/admin";
import { AdminHeader } from "./admin-header";

/**
 * Admin frame from the Figma Admin section: Overview and Manage Users, kept
 * separate from the customer app (FR-29). Layouts can be skipped on client
 * navigation, so every admin page also calls requireAdmin.
 */
export default async function AdminLayout({ children }: { children: ReactNode }) {
  const user = await requireAdmin("/admin");
  const meta = (user.user_metadata ?? {}) as { first_name?: unknown };
  const name = typeof meta.first_name === "string" && meta.first_name ? meta.first_name : "Admin";
  return (
    <div className="flex flex-1 flex-col">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-white focus:px-4 focus:py-2 focus:shadow-xl">
        Skip to content
      </a>
      <AdminHeader name={name} />
      <main id="main" className="mx-auto flex w-full max-w-[90rem] flex-1 flex-col gap-6 px-4 py-6 sm:px-8 sm:py-8">
        {children}
      </main>
    </div>
  );
}
