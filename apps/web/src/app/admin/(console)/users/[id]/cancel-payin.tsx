"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/modal";
import { buttonClass } from "@/components/ui";
import { api } from "@/lib/client-api";

type Props = {
  payinId: string;
  amount: string;
  recipient: string;
  isCheckout: boolean;
};

export function CancelPayin({ payinId, amount, recipient, isCheckout }: Props) {
  const router = useRouter();
  const [phase, setPhase] = useState<"idle" | "confirm" | "sending" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const busy = phase === "sending";

  function dismiss() {
    if (phase === "confirm") {
      setError(null);
      setPhase("idle");
    }
  }

  async function cancel() {
    if (phase !== "confirm") return;
    setPhase("sending");
    setError(null);
    const result = await api("/admin/payins/cancel", { body: { payinId } });

    if (!result.ok) {
      setError(result.error.message);
      setPhase("confirm");
      if (result.status === 409) router.refresh();
      return;
    }

    setPhase("done");
    router.refresh();
  }

  return (
    <>
      <div>
        {phase === "done" ? (
          <p role="status" className="text-sm font-medium text-gray-800">Pay-in cancelled.</p>
        ) : (
          <button
            type="button"
            className={buttonClass.danger}
            aria-haspopup="dialog"
            onClick={() => setPhase("confirm")}
            disabled={busy}
          >
            Cancel pay-in
          </button>
        )}
      </div>

      <Modal
        open={phase === "confirm" || busy}
        onClose={dismiss}
        title="Cancel pay-in?"
        description={<span className="block wrap-anywhere">Pending test salary for {recipient}</span>}
        width="max-w-[26rem]"
        footer={
          <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2">
            <button type="button" className={buttonClass.secondary} onClick={dismiss} disabled={busy}>
              Keep pay-in
            </button>
            <button
              type="button"
              className="rounded-xl bg-danger-700 px-4 py-2.5 text-sm font-medium text-white transition hover:brightness-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-danger-700 disabled:cursor-wait disabled:opacity-70"
              onClick={cancel}
              disabled={busy}
            >
              {busy ? "Cancelling…" : "Cancel pay-in"}
            </button>
          </div>
        }
      >
        <div className="text-center">
          <p className="wrap-anywhere text-2xl font-semibold tabular-nums text-gray-850">{amount}</p>
          <p className="mt-3 text-sm leading-5 text-gray-700">
            This closes the request in PaySplit. It won&apos;t reverse any payments.
            {isCheckout ? " If Paystack checkout is still open, close it without paying." : null}
          </p>
          {error ? (
            <p role="alert" className="mt-3 rounded-xl bg-danger/5 p-3 text-sm text-danger-700">{error}</p>
          ) : null}
        </div>
      </Modal>
    </>
  );
}
