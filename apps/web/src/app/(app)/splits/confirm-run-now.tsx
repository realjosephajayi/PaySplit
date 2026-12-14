"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { buttonClass } from "@/components/ui";
import { api } from "@/lib/client-api";

/** Confirms exactly the plan on screen: the server refuses if it changed (FR-18). */
export function ConfirmRunNow({ salaryPaymentId, planHash }: { salaryPaymentId: string; planHash: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    const r = await api<{ executionId: string }>("/splits/run-now", { body: { salaryPaymentId, planHash } });
    setBusy(false);
    if (r.ok) return router.push(`/splits/${r.data.executionId}`);
    setError(r.error.message);
    if (r.error.code === "plan_changed" || r.error.code === "conflict") router.refresh();
  }

  return (
    <div className="flex flex-col gap-2">
      {error ? <p role="alert" className="text-sm text-danger-700">{error}</p> : null}
      <button type="button" className={`${buttonClass.primary} w-fit`} onClick={confirm} disabled={busy}>
        {busy ? "Running split…" : "Confirm and run split"}
      </button>
    </div>
  );
}
