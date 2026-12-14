"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { signOut } from "@/app/actions/auth";
import { CloseIcon } from "@/components/icons";
import { CopyButton } from "@/components/copy-button";
import type { NavAccount } from "@/lib/auth";

/** Section links; the current one gets the Figma blue underline and aria-current. */
export function NavLinks({ items, className }: { items: readonly { href: string; label: string; exact?: boolean }[]; className: string }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className={className}>
      <ul className="flex h-full items-stretch gap-1">
        {items.map((item) => {
          const current = pathname === item.href || (!item.exact && pathname.startsWith(`${item.href}/`));
          return (
            <li key={item.href} className="flex">
              <Link
                href={item.href}
                aria-current={current ? "page" : undefined}
                className={`relative flex items-center px-3 text-[0.9375rem] whitespace-nowrap transition focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none focus-visible:ring-inset ${
                  current ? "font-semibold text-gray-850" : "text-gray-800 hover:text-gray-850"
                }`}
              >
                {item.label}
                {current ? <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-[3px] rounded-t bg-primary-500" /> : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function initials(account: NavAccount | null) {
  if (!account) return "?";
  const letters = `${account.firstName.slice(0, 1)}${account.lastName.slice(0, 1)}`.toUpperCase();
  return letters || account.email.slice(0, 1).toUpperCase() || "?";
}

/** Avatar button and the Figma account card: salary account details, Log Out and View Profile. */
export function AccountMenu({ account }: { account: NavAccount | null }) {
  const pathname = usePathname();
  // Remembers the page it was opened on, so it closes itself after navigation.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;
  const setOpen = (next: boolean | ((v: boolean) => boolean)) => setOpenOn((typeof next === "function" ? next(open) : next) ? pathname : null);
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenOn(null);
        button.current?.focus();
      }
    };
    const onClick = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpenOn(null);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
  }, [open]);

  const name = account ? `${account.firstName} ${account.lastName}`.trim() || account.email : "Account";

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className="flex h-10 items-center gap-2 rounded-xl border border-gray-150 bg-white pr-3 pl-1.5 text-sm text-gray-850 transition hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none"
      >
        <span aria-hidden="true" className="flex size-7 items-center justify-center rounded-full bg-primary-800 text-xs font-semibold text-white">
          {initials(account)}
        </span>
        <span className="max-w-24 truncate">{account?.firstName || "Account"}</span>
        <span className="sr-only">: account menu</span>
      </button>
      {open ? (
        <div id={panelId} role="dialog" aria-label="Account" className="absolute top-12 right-0 z-40 w-[19rem] overflow-hidden rounded-modal bg-white shadow-xl ring-1 ring-gray-100">
          <div className="flex items-center gap-3 border-b border-gray-100 p-4">
            <span aria-hidden="true" className="flex size-10 items-center justify-center rounded-full bg-primary-800 text-sm font-semibold text-white">
              {initials(account)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold text-gray-850">{name}</p>
              <p className="text-xs text-gray-700">{account?.verified ? "Identity verified" : "Identity not verified yet"}</p>
            </div>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close account menu" className="rounded-lg p-1 text-gray-700 hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none">
              <CloseIcon />
            </button>
          </div>
          <div className="flex flex-col gap-3 border-b border-gray-100 p-4 text-sm">
            {account?.account ? (
              <>
                <dl className="flex flex-col gap-2.5">
                  <div>
                    <dt className="text-gray-700">Account Number:</dt>
                    <dd className="text-2xl font-medium tracking-wide text-gray-850 tabular-nums">{account.account.number}</dd>
                  </div>
                  <div>
                    <dt className="text-gray-700">Account Name:</dt>
                    <dd className="font-medium text-gray-850">{account.account.name}</dd>
                  </div>
                  <div>
                    <dt className="text-gray-700">Bank Name:</dt>
                    <dd className="font-medium text-gray-850">{account.account.bank}</dd>
                  </div>
                </dl>
                <CopyButton text={`${account.account.name}\n${account.account.number}\n${account.account.bank}`} label="Copy account details" />
              </>
            ) : (
              <p className="text-gray-800">Your dedicated salary account appears here once your identity is verified.</p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3 p-4">
            <form action={signOut}>
              <button
                type="submit"
                className="h-12 w-full rounded-xl border border-gray-200 bg-white text-sm font-medium text-gray-850 hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none"
              >
                Log Out
              </button>
            </form>
            <Link
              href="/onboarding/profile"
              className="flex h-12 items-center justify-center rounded-xl bg-primary-700 text-sm font-medium text-white hover:bg-primary-800 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 focus-visible:outline-none"
            >
              View Profile
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
