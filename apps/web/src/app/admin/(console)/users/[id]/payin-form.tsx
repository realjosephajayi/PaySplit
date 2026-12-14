"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { buttonClass, inputClass } from "@/components/ui";
import { api } from "@/lib/client-api";

/**
 * FR-32: the admin enters a salary amount; the server records it and returns
 * how to pay it. For a dedicated account that is the demo bank (shown on the
 * page). For a business Paystack gives no dedicated accounts, it is a Paystack
 * test checkout, which opens here and returns to this page when paid.
 */
export function PayinForm({ userId, route }: { userId: string; route: "demo_bank" | "test_checkout" }) {
  const router = useRouter();
  const id = useId();
  const [amount, setAmount] = useState("600,000");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await api<{ checkoutUrl?: string }>("/admin/payins", { body: { userId, amount } });
    if (!r.ok) {
      setBusy(false);
      return setError(r.error.message);
    }
    if (r.data.checkoutUrl) {
      window.location.assign(r.data.checkoutUrl);
      return;
    }
    setBusy(false);
    router.refresh();
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={id} className="text-sm font-medium text-gray-800">Salary amount (₦)</label>
        <input id={id} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-describedby={`${id}-hint`} className={inputClass} />
        <p id={`${id}-hint`} className="text-sm text-gray-700">
          {route === "test_checkout"
            ? "Opens Paystack's test checkout. Pay with test card 4084 0840 8408 4081, any future expiry (for example 12/27) and CVV 408. The split runs when Paystack confirms the payment."
            : "You will pay this from Paystack's demo bank. The split runs when Paystack confirms the payment."}
        </p>
      </div>
      {error ? <p role="alert" className="text-sm text-danger-700">{error}</p> : null}
      <button type="submit" className={`${buttonClass.primary} w-fit`} disabled={busy}>
        {busy ? (route === "test_checkout" ? "Opening Paystack…" : "Preparing…") : route === "test_checkout" ? "Pay test salary on Paystack" : "Start test pay-in"}
      </button>
    </form>
  );
}
