"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { UserIcon, WalletIcon } from "@/components/icons";
import { Modal, ModalField, selectClass } from "@/components/modal";
import { EmptyState, buttonClass, inputClass } from "@/components/ui";
import { api } from "@/lib/client-api";

export type DestinationOption = { id: string; name: string; detail: string; category: string };

export interface RuleSummary {
  id: string;
  name: string;
  destination: string;
  category: string;
  allocation: string;
  priority: number;
  status: "draft" | "active" | "paused";
}

function Review({ rows }: { rows: [string, string][] }) {
  return (
    <dl className="divide-y divide-gray-100 rounded-xl border border-gray-100">
      {rows.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-4 px-4 py-3 text-sm">
          <dt className="text-gray-700">{k}</dt>
          <dd className="text-right font-medium text-gray-850">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Alert({ text, tone }: { text: string; tone: "error" | "success" }) {
  return (
    <p
      role={tone === "error" ? "alert" : "status"}
      className={`rounded-xl border px-4 py-3 text-sm ${tone === "error" ? "border-danger/40 bg-danger/5 text-danger-700" : "border-success/40 bg-success/5 text-success-700"}`}
    >
      {text}
    </p>
  );
}

/**
 * FR-14 to FR-16: the Figma "Create Split Rule" modal. "Activate Split Rule"
 * opens a review of the whole rule first (FR-16 needs an explicit
 * confirmation); confirming saves the draft and then activates it, and the
 * server still runs the KYC gate and the 100% check. "Save as draft" never
 * moves money.
 */
export function RuleModal({
  open,
  onClose,
  wallets,
  beneficiaries,
  initial,
}: {
  open: boolean;
  onClose: () => void;
  wallets: DestinationOption[];
  beneficiaries: DestinationOption[];
  initial?: { type: "wallet" | "beneficiary"; destinationId: string } | null;
}) {
  const router = useRouter();
  const ids = { name: useId(), destination: useId(), value: useId(), priority: useId() };
  const blank = { name: "", destinationType: initial?.type ?? ("wallet" as "wallet" | "beneficiary"), destinationId: initial?.destinationId ?? "", method: "fixed" as "fixed" | "percentage", value: "", priority: "1" };
  const [form, setForm] = useState(blank);
  const [step, setStep] = useState<"edit" | "review">("edit");
  const [busy, setBusy] = useState<"draft" | "activate" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const options = form.destinationType === "wallet" ? wallets : beneficiaries;
  const chosen = options.find((o) => o.id === form.destinationId);

  function close() {
    setStep("edit");
    setError(null);
    setDone(null);
    onClose();
  }

  function review(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!form.name.trim()) return setError("Enter a rule name.");
    if (!form.destinationId) return setError(`Choose a ${form.destinationType}.`);
    if (!form.value.trim()) return setError("Enter an amount or percentage.");
    setStep("review");
  }

  async function save(activate: boolean) {
    setBusy(activate ? "activate" : "draft");
    setError(null);
    const created = await api<{ id: string }>("/rules", { body: { ...form, priority: Number(form.priority) } });
    if (!created.ok) {
      setBusy(null);
      setStep("edit");
      return setError(created.error.message);
    }
    if (activate) {
      const activated = await api(`/rules/${created.data.id}/activate`, { body: { confirm: true } });
      setBusy(null);
      router.refresh();
      if (!activated.ok) {
        setForm(blank);
        setStep("edit");
        return setError(`Saved "${form.name}" as a draft, but it could not be activated: ${activated.error.message}`);
      }
      setDone(`"${form.name}" is active. It runs on your next confirmed salary.`);
    } else {
      setBusy(null);
      router.refresh();
      setDone(`Draft "${form.name}" saved. Activate it from the rules list when you are ready.`);
    }
    setForm(blank);
    setStep("edit");
  }

  const value = form.method === "fixed" ? `₦${form.value.replace(/^₦/, "")}` : `${form.value.replace(/%$/, "")}% of salary`;

  return (
    <Modal
      open={open}
      onClose={close}
      title={step === "review" ? "Review Split Rule" : "Create Split Rule"}
      description={step === "review" ? "Check every detail before you activate it." : "Configure automatic distribution of incoming funds."}
      footer={
        step === "review" ? (
          <div className="grid gap-3 sm:grid-cols-3">
            <button type="button" className={`${buttonClass.secondary} h-12`} onClick={() => setStep("edit")} disabled={busy !== null}>
              Edit
            </button>
            <button type="button" className={`${buttonClass.secondary} h-12`} onClick={() => save(false)} disabled={busy !== null}>
              {busy === "draft" ? "Saving…" : "Save as draft"}
            </button>
            <button type="button" className={`${buttonClass.primary} h-12`} onClick={() => save(true)} disabled={busy !== null}>
              {busy === "activate" ? "Activating…" : "Confirm and activate"}
            </button>
          </div>
        ) : wallets.length + beneficiaries.length === 0 ? null : (
          <button type="submit" form="rule-form" className={`${buttonClass.primary} h-12 w-full`}>
            Activate Split Rule
          </button>
        )
      }
    >
      {wallets.length + beneficiaries.length === 0 ? (
        <EmptyState title="Every destination already has a rule">Add a wallet or beneficiary on the Destinations page first. Each destination can have one rule.</EmptyState>
      ) : step === "review" ? (
        <div className="flex flex-col gap-4 pt-2">
          <Review
            rows={[
              ["Rule name", form.name],
              ["Destination", chosen ? `${chosen.name} (${form.destinationType})` : "—"],
              ["Category", chosen?.category ?? "—"],
              ["Allocation method", form.method === "fixed" ? "Fixed amount" : "Percentage of the original salary"],
              ["Allocation value", value],
              ["Priority", `${form.priority} (1 runs first)`],
            ]}
          />
          <p className="text-sm text-gray-800">If there is not enough left when its turn comes, the rule is skipped for that salary and the money stays in your salary account.</p>
          {error ? <Alert tone="error" text={error} /> : null}
        </div>
      ) : (
        <form id="rule-form" onSubmit={review} noValidate className="grid gap-5 pt-2 sm:grid-cols-2">
          <ModalField id={ids.name} label="Rule Name" required>
            <input id={ids.name} autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputClass} placeholder="e.g Mum's upkeep" />
          </ModalField>
          <ModalField id={ids.priority} label="Priority">
            <select id={ids.priority} value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} className={selectClass}>
              {Array.from({ length: 10 }, (_, i) => String(i + 1)).map((p) => (
                <option key={p} value={p}>
                  {p}
                  {p === "1" ? " (runs first)" : p === "10" ? " (runs last)" : ""}
                </option>
              ))}
            </select>
          </ModalField>
          <fieldset className="flex flex-col gap-1.5 sm:col-span-2">
            <legend className="mb-1.5 text-sm font-medium text-gray-800">
              Destination Type<span aria-hidden="true"> *</span>
            </legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {(
                [
                  ["wallet", "Move to Wallet", "Internal budget, savings account", WalletIcon],
                  ["beneficiary", "Send to Beneficiary", "External bank payout", UserIcon],
                ] as const
              ).map(([t, label, hint, Icon]) => (
                <label
                  key={t}
                  className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary-500 ${
                    form.destinationType === t ? "border-gray-850" : "border-gray-150 hover:border-gray-300"
                  }`}
                >
                  <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-gray-50 text-gray-850">
                    <Icon size={20} />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="text-sm font-medium text-gray-850">{label}</span>
                    <span className="truncate text-sm text-gray-700">{hint}</span>
                  </span>
                  <input
                    type="radio"
                    name="destinationType"
                    checked={form.destinationType === t}
                    onChange={() => setForm({ ...form, destinationType: t, destinationId: "" })}
                    className="size-5 accent-gray-850"
                  />
                </label>
              ))}
            </div>
          </fieldset>
          <div className="sm:col-span-2">
            <ModalField id={ids.destination} label={form.destinationType === "wallet" ? "Select Wallet" : "Select Beneficiary"} required>
              <select id={ids.destination} value={form.destinationId} onChange={(e) => setForm({ ...form, destinationId: e.target.value })} className={selectClass}>
                <option value="">{options.length ? "Choose one" : "None available: add one on Destinations"}</option>
                {options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name} ({o.detail})
                  </option>
                ))}
              </select>
            </ModalField>
          </div>
          <div className="flex flex-col gap-2 sm:col-span-2">
            <fieldset>
              <legend className="mb-1.5 text-sm font-medium text-gray-800">
                Allocation Method &amp; Value<span aria-hidden="true"> *</span>
              </legend>
              <div className="flex w-fit rounded-xl bg-gray-50 p-1">
                {(
                  [
                    ["fixed", "Fix Amount (₦)"],
                    ["percentage", "Percentage (%)"],
                  ] as const
                ).map(([m, label]) => (
                  <label
                    key={m}
                    className={`cursor-pointer rounded-lg px-3 py-1.5 text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary-500 ${form.method === m ? "bg-gray-150 font-medium text-gray-850" : "text-gray-700"}`}
                  >
                    <input type="radio" name="method" className="sr-only" checked={form.method === m} onChange={() => setForm({ ...form, method: m })} />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
            <label htmlFor={ids.value} className="sr-only">
              {form.method === "fixed" ? "Amount in naira" : "Percentage of salary"}
            </label>
            <input
              id={ids.value}
              inputMode="decimal"
              value={form.value}
              onChange={(e) => setForm({ ...form, value: e.target.value })}
              className={inputClass}
              placeholder={form.method === "fixed" ? "e.g ₦30,000" : "e.g 10"}
            />
            <p className="text-sm text-gray-700">{form.method === "fixed" ? "The same amount every salary." : "A share of the original confirmed salary, before any other rule runs."}</p>
          </div>
          {error || done ? (
            <div className="sm:col-span-2">
              {error ? <Alert tone="error" text={error} /> : null}
              {done ? <Alert tone="success" text={done} /> : null}
            </div>
          ) : null}
        </form>
      )}
    </Modal>
  );
}

/** FR-16: review and explicitly confirm activating (or resuming) a saved rule. */
export function ActivateRuleModal({ rule, onClose }: { rule: RuleSummary | null; onClose: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    if (!rule) return;
    setBusy(true);
    setError(null);
    const r = await api(`/rules/${rule.id}/activate`, { body: { confirm: true } });
    setBusy(false);
    if (!r.ok) return setError(r.error.message);
    router.refresh();
    onClose();
  }

  return (
    <Modal
      open={rule !== null}
      onClose={() => {
        setError(null);
        onClose();
      }}
      title={rule?.status === "paused" ? "Resume Split Rule" : "Activate Split Rule"}
      description="It runs on your next confirmed salary."
      width="max-w-lg"
      footer={
        <div className="grid grid-cols-2 gap-3">
          <button type="button" className={`${buttonClass.secondary} h-12`} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className={`${buttonClass.primary} h-12`} onClick={confirm} disabled={busy}>
            {busy ? "Activating…" : rule?.status === "paused" ? "Confirm and resume" : "Confirm and activate"}
          </button>
        </div>
      }
    >
      {rule ? (
        <div className="flex flex-col gap-4 pt-2">
          <Review
            rows={[
              ["Rule name", rule.name],
              ["Destination", rule.destination],
              ["Category", rule.category],
              ["Allocation", rule.allocation],
              ["Priority", String(rule.priority)],
            ]}
          />
          {error ? <Alert tone="error" text={error} /> : null}
        </div>
      ) : null}
    </Modal>
  );
}
