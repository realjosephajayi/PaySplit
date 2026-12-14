"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef } from "react";
import { signIn } from "@/app/actions/auth";
import { FormMessage, PasswordField, SubmitButton, TextField } from "@/components/form";
import { idleState } from "@/lib/validation";

const emailKey = "paysplit.remembered-email";

export function SignInForm({ next }: { next: string }) {
  const [state, action] = useActionState(signIn, idleState);
  const errors = state.fieldErrors ?? {};
  const form = useRef<HTMLFormElement>(null);

  // Only prefill the email address. Supabase controls session expiry.
  useEffect(() => {
    const fields = form.current?.elements;
    const email = fields?.namedItem("email");
    const remember = fields?.namedItem("remember");
    if (!(email instanceof HTMLInputElement) || !(remember instanceof HTMLInputElement)) return;
    try {
      const saved = JSON.parse(localStorage.getItem(emailKey) ?? "null");
      if (typeof saved?.email === "string" && saved.until > Date.now()) {
        if (!email.value) email.value = saved.email;
        remember.checked = email.value === saved.email;
      } else if (saved) localStorage.removeItem(emailKey);
    } catch { /* Storage may be unavailable in private browsing. */ }
  }, [state]);

  function rememberEmail() {
    if (!form.current) return;
    const data = new FormData(form.current);
    try {
      if (data.has("remember")) {
        const email = String(data.get("email") ?? "").trim();
        localStorage.setItem(emailKey, JSON.stringify({ email, until: Date.now() + 30 * 86400000 }));
      } else localStorage.removeItem(emailKey);
    } catch { /* Storage is optional for sign-in. */ }
  }

  return (
    <form ref={form} action={action} onSubmit={rememberEmail} noValidate className="flex flex-col gap-4">
      <FormMessage state={state} />
      <input type="hidden" name="next" value={next} />
      <TextField label="Email" name="email" type="email" placeholder="Enter your email" autoComplete="email" inputMode="email" required defaultValue={state.values?.email} errors={errors.email} />
      <PasswordField label="Password" placeholder="******" name="password" autoComplete="current-password" required errors={errors.password} />
      <div className="mt-1 flex flex-wrap items-center justify-between gap-3 text-sm font-medium">
        <label className="flex cursor-pointer items-center gap-2">
          <input type="checkbox" name="remember" className="size-4 accent-primary-500" />
          Remember email for 30 days
        </label>
        <Link href="/forgot-password" className="rounded hover:underline focus-visible:ring-2 focus-visible:ring-primary-500">
          Forgot password
        </Link>
      </div>
      <div className="-mx-6 mt-4 border-t border-gray-100 px-6 pt-6">
        <SubmitButton pendingLabel="Signing in…">Confirm</SubmitButton>
      </div>
    </form>
  );
}
