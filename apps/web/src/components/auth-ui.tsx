import type { ReactNode } from "react";
import { LogoMark } from "@/components/icons";

/** Centred modal header from the Figma auth modals: dark mark, title, one line under it. */
export function AuthHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="flex flex-col items-center gap-1 text-center">
      <LogoMark size={40} tone="dark" />
      <h1 className="mt-4 text-2xl leading-7 font-medium text-black">{title}</h1>
      {children ? <div className="text-sm text-gray-700">{children}</div> : null}
    </header>
  );
}

export const authLink = "rounded font-semibold text-primary-700 underline underline-offset-2 hover:text-primary-800 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none";
