"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { buttonClass } from "@/components/ui";
import { api } from "@/lib/client-api";

/** A button that POSTs to the API, shows a busy state, announces errors and refreshes the page on success. */
export function ActionButton({
  path,
  body = {},
  children,
  busyLabel,
  variant = "primary",
  confirmText,
}: {
  path: string;
  body?: unknown;
  children: ReactNode;
  busyLabel: string;
  variant?: keyof typeof buttonClass;
  confirmText?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  async function run() {
    setBusy(true);
    setError(null);
    const result = await api(path, { body });
    setBusy(false);
    setConfirming(false);
    if (!result.ok) setError(result.error.message);
    else router.refresh();
  }

  return (
    <div className="flex flex-col gap-2">
      {confirming && confirmText ? (
        <div role="group" aria-label="Confirm" className="flex flex-wrap items-center gap-2 rounded-xl border border-gray-200 bg-offwhite-50 p-3">
          <p className="text-sm text-gray-800">{confirmText}</p>
          <button type="button" className={buttonClass.primary} disabled={busy} onClick={run}>
            {busy ? busyLabel : "Confirm"}
          </button>
          <button type="button" className={buttonClass.secondary} disabled={busy} onClick={() => setConfirming(false)}>
            Cancel
          </button>
        </div>
      ) : (
        <button type="button" className={buttonClass[variant]} disabled={busy} onClick={() => (confirmText ? setConfirming(true) : run())}>
          {busy ? busyLabel : children}
        </button>
      )}
      {error ? (
        <p role="alert" className="text-sm text-danger-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}
