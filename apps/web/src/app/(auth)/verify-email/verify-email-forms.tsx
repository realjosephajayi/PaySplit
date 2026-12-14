"use client";

import { useActionState, useId, useState } from "react";
import { resendVerification, verifyEmailCode } from "@/app/actions/auth";
import { FieldErrors, FormMessage } from "@/components/form";
import { idleState } from "@/lib/validation";

export function VerifyCodeForm() {
  const [state, action, checking] = useActionState(verifyEmailCode, idleState);
  const [resend, send, sending] = useActionState(resendVerification, idleState);
  const [code, setCode] = useState("");
  const [cursor, setCursor] = useState(0);
  const id = useId();
  const errors = state.fieldErrors?.code;
  const count = Math.max(6, code.length);
  return (
    <div className="flex flex-col gap-4">
      <form action={action} id={id} noValidate>
        <FormMessage state={state} />
        <label className="relative mx-auto block w-full max-w-[408px]">
          <span className="sr-only">Verification code</span>
          <input name="code" type="text" autoComplete="one-time-code" inputMode="numeric" maxLength={10}
            aria-invalid={Boolean(errors?.length)} aria-describedby={errors?.length ? id + "-error" : undefined}
            className="absolute inset-0 z-10 size-full cursor-text opacity-0"
            value={code}
            onSelect={(e) => setCursor(e.currentTarget.selectionStart ?? 0)}
            onChange={(e) => {
              const value = e.target.value.replace(/\D/g, "").slice(0, 10);
              setCode(value);
              setCursor(e.target.selectionStart ?? value.length);
            }} />
          <span aria-hidden="true" className="ps-code grid gap-1 sm:gap-2" style={{gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))`}}>
            {Array.from({length: count}, (_, i) => (
              <span key={i} data-current={i === Math.min(cursor, count - 1)}
                className="grid h-12 place-items-center rounded-xl border border-gray-200 text-xl font-medium shadow-xs sm:h-[60px] sm:text-2xl">
                {code[i]}
              </span>
            ))}
          </span>
        </label>
        <FieldErrors id={id + "-error"} errors={errors} />
      </form>
      <form action={send} className="text-center text-sm">
        <FormMessage state={resend} />
        Didn&apos;t get a code?{" "}
        <button type="submit" className="ps-resend cursor-pointer underline underline-offset-2" disabled={sending}>
          {sending ? "Sending…" : "Click to resend"}
        </button>
      </form>
      <button form={id} type="submit" disabled={checking} className="w-full rounded-xl font-medium disabled:opacity-70">
        {checking ? "Checking…" : "Verify email"}
      </button>
    </div>
  );
}
