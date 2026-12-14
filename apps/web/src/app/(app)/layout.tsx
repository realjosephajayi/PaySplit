import type { ReactNode } from "react";
import { AppShell } from "@/components/app-shell";
import { getNavAccount } from "@/lib/auth";

/** Signed-in frame: the Figma top navigation. Each page draws its own body. */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const account = await getNavAccount();
  return <AppShell account={account}>{children}</AppShell>;
}
