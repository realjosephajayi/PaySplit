"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { CheckCircleIcon } from "@/components/icons";
import { Modal, ModalField, selectClass } from "@/components/modal";
import { buttonClass, inputClass } from "@/components/ui";
import { api } from "@/lib/client-api";
import { categoryLabel } from "@/lib/wallet-style";

function Result({ error, success }: { error: string | null; success: string | null }) {
  if (error)
    return (
      <p role="alert" className="rounded-xl border border-danger/40 bg-danger/5 px-4 py-3 text-sm text-danger-700">
        {error}
      </p>
    );
  if (success)
    return (
      <p role="status" className="rounded-xl border border-success/40 bg-success/5 px-4 py-3 text-sm text-success-700">
        {success}
      </p>
    );
  return null;
}

/** Where "Create Rule" goes after saving: the rules page with this destination picked. */
const ruleHref = (type: "wallet" | "beneficiary", id: string) => `/rules?create=1&type=${type}&destination=${id}`;

/** FR-09: the Figma "Create New Wallet" modal. Wallets can be created before KYC (FR-06). */
export function WalletModal({ open, onClose, categories }: { open: boolean; onClose: () => void; categories: string[] }) {
  const router = useRouter();
  const ids = { name: useId(), category: useId(), target: useId() };
  const [form, setForm] = useState({ name: "", category: categories[0] ?? "savings", target: "", description: "" });
  const [noTarget, setNoTarget] = useState(false);
  const [busy, setBusy] = useState<"save" | "rule" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function submit(then: "save" | "rule") {
    setBusy(then);
    setError(null);
    setSuccess(null);
    const result = await api<{ id: string }>("/wallets", { body: { ...form, target: noTarget ? "" : form.target } });
    setBusy(null);
    if (!result.ok) return setError(result.error.message);
    if (then === "rule") return router.push(ruleHref("wallet", result.data.id));
    setSuccess(`Wallet "${form.name}" created.`);
    setForm({ ...form, name: "", target: "", description: "" });
    router.refresh();
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        setError(null);
        setSuccess(null);
        onClose();
      }}
      title="Create New Wallet"
      footer={
        <div className="grid grid-cols-2 gap-4">
          <button type="submit" form="wallet-form" className={`${buttonClass.secondary} h-12`} disabled={busy !== null}>
            {busy === "save" ? "Saving…" : "Save"}
          </button>
          <button type="button" onClick={() => submit("rule")} className={`${buttonClass.primary} h-12`} disabled={busy !== null}>
            {busy === "rule" ? "Saving…" : "Create Rule"}
          </button>
        </div>
      }
    >
      <form
        id="wallet-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit("save");
        }}
        className="grid gap-5 pt-2 sm:grid-cols-2"
      >
        <ModalField id={ids.name} label="Wallet Name" required>
          <input id={ids.name} autoFocus required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g Children school fees" className={inputClass} />
        </ModalField>
        <ModalField id={ids.category} label="Select Category">
          <select id={ids.category} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className={selectClass}>
            {categories.map((c) => (
              <option key={c} value={c}>
                {categoryLabel(c)}
              </option>
            ))}
          </select>
        </ModalField>
        <div className="flex flex-col gap-2 sm:col-span-2">
          <ModalField id={ids.target} label="Budget Target Amount (₦)" hint="Informational only. It never locks money.">
            <input
              id={ids.target}
              inputMode="decimal"
              disabled={noTarget}
              aria-describedby={`${ids.target}-hint`}
              value={noTarget ? "" : form.target}
              onChange={(e) => setForm({ ...form, target: e.target.value })}
              placeholder="e.g ₦1,500,000"
              className={inputClass}
            />
          </ModalField>
          <label className="flex w-fit items-center gap-2 text-sm text-gray-800">
            <input type="checkbox" checked={noTarget} onChange={(e) => setNoTarget(e.target.checked)} className="size-4 accent-primary-700" />
            No Targeted Amount
          </label>
        </div>
        <div className="sm:col-span-2">
          <Result error={error} success={success} />
        </div>
      </form>
    </Modal>
  );
}

interface Bank {
  name: string;
  code: string;
}

/** FR-12: the Figma "Add Recipient/Beneficiary" modal. The account name is confirmed with the bank before saving. */
export function BeneficiaryModal({ open, onClose, categories }: { open: boolean; onClose: () => void; categories: string[] }) {
  const router = useRouter();
  const ids = { bank: useId(), account: useId(), category: useId(), nickname: useId(), narration: useId() };
  const [banks, setBanks] = useState<Bank[] | null>(null);
  const [banksError, setBanksError] = useState<string | null>(null);
  const [form, setForm] = useState({ bankCode: "", accountNumber: "", category: categories[0] ?? "family", nickname: "", narration: "" });
  const [resolved, setResolved] = useState<string | null>(null);
  const [busy, setBusy] = useState<"resolve" | "save" | "rule" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!open || banks) return;
    let live = true;
    api<Bank[]>("/banks").then((r) => {
      if (!live) return;
      if (r.ok) setBanks(r.data);
      else setBanksError(r.error.message);
    });
    return () => {
      live = false;
    };
  }, [open, banks]);

  async function resolve(bankCode: string, accountNumber: string) {
    setResolved(null);
    setError(null);
    if (!bankCode || !/^\d{10}$/.test(accountNumber)) return;
    setBusy("resolve");
    const r = await api<{ accountName: string }>(`/banks/resolve?bankCode=${encodeURIComponent(bankCode)}&accountNumber=${accountNumber}`);
    setBusy(null);
    if (!r.ok) return setError(r.error.message);
    setResolved(r.data.accountName);
  }

  async function submit(then: "save" | "rule") {
    if (!resolved) return setError("Choose a bank and enter the 10-digit account number so we can confirm the account name.");
    setBusy(then);
    setError(null);
    setSuccess(null);
    const r = await api<{ id: string }>("/beneficiaries", { body: form });
    setBusy(null);
    if (!r.ok) return setError(r.error.message);
    if (then === "rule") return router.push(ruleHref("beneficiary", r.data.id));
    setSuccess("Beneficiary saved.");
    setForm({ ...form, accountNumber: "", nickname: "", narration: "" });
    setResolved(null);
    router.refresh();
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        setError(null);
        setSuccess(null);
        onClose();
      }}
      title="Add Recipient/Beneficiary"
      footer={
        <div className="grid grid-cols-2 gap-4">
          <button type="submit" form="beneficiary-form" className={`${buttonClass.secondary} h-12`} disabled={busy !== null || !resolved}>
            {busy === "save" ? "Saving…" : "Save"}
          </button>
          <button type="button" onClick={() => submit("rule")} className={`${buttonClass.primary} h-12`} disabled={busy !== null || !resolved}>
            {busy === "rule" ? "Saving…" : "Create Rule"}
          </button>
        </div>
      }
    >
      <form
        id="beneficiary-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void submit("save");
        }}
        className="grid gap-5 pt-2 sm:grid-cols-2"
      >
        <div className="sm:col-span-2">
          <ModalField id={ids.bank} label="Bank Name" required hint={banksError ?? (banks ? undefined : "Loading banks…")}>
            <select
              id={ids.bank}
              autoFocus
              value={form.bankCode}
              disabled={!banks}
              onChange={(e) => {
                setForm({ ...form, bankCode: e.target.value });
                void resolve(e.target.value, form.accountNumber);
              }}
              className={selectClass}
            >
              <option value="">e.g Access bank</option>
              {banks?.map((b) => (
                <option key={`${b.code}-${b.name}`} value={b.code}>
                  {b.name}
                </option>
              ))}
            </select>
          </ModalField>
        </div>
        <div className="flex flex-col gap-2">
          <ModalField id={ids.account} label="Account Number (10 Digits)" required>
            <input
              id={ids.account}
              inputMode="numeric"
              maxLength={10}
              value={form.accountNumber}
              aria-describedby={`${ids.account}-status`}
              onChange={(e) => {
                const accountNumber = e.target.value.replace(/\D/g, "");
                setForm({ ...form, accountNumber });
                if (accountNumber.length === 10) void resolve(form.bankCode, accountNumber);
                else setResolved(null);
              }}
              placeholder="e.g 1234567898"
              className={inputClass}
            />
          </ModalField>
          <p id={`${ids.account}-status`} role="status" className="flex min-h-5 items-center gap-1.5 text-sm font-medium text-success-700">
            {busy === "resolve" ? <span className="text-gray-700">Checking account…</span> : null}
            {resolved ? (
              <>
                {resolved} <CheckCircleIcon size={18} />
              </>
            ) : null}
          </p>
          <p className="text-xs text-gray-700">In Paystack test mode, Zenith Bank 1000000001 works.</p>
        </div>
        <ModalField id={ids.category} label="Select Category">
          <select id={ids.category} value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} className={selectClass}>
            {categories.map((c) => (
              <option key={c} value={c}>
                {categoryLabel(c)}
              </option>
            ))}
          </select>
        </ModalField>
        <div className="sm:col-span-2">
          <ModalField id={ids.narration} label="Payment Narration / Reference Note (optional)">
            <input id={ids.narration} maxLength={100} value={form.narration} onChange={(e) => setForm({ ...form, narration: e.target.value })} placeholder="e.g., payment for rent" className={inputClass} />
          </ModalField>
        </div>
        <div className="sm:col-span-2">
          <ModalField id={ids.nickname} label="Nickname (optional)">
            <input id={ids.nickname} maxLength={60} value={form.nickname} onChange={(e) => setForm({ ...form, nickname: e.target.value })} placeholder="e.g Mum" className={inputClass} />
          </ModalField>
        </div>
        <div className="sm:col-span-2">
          <Result error={error} success={success} />
        </div>
      </form>
    </Modal>
  );
}
