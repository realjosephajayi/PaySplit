"use client";

import { useId, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { EyeIcon, EyeOffIcon } from "@/components/icons";
import type { FormState } from "@/lib/validation";

const inputClass =
  "w-full rounded-xl border bg-white px-4 py-3 text-base text-gray-850 shadow-xs placeholder:text-gray-500 outline-none transition focus-visible:border-primary-500 focus-visible:ring-2 focus-visible:ring-primary-500/40 disabled:bg-gray-50";

interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id"> {
  label: string;
  name: string;
  errors?: string[] | undefined;
  hint?: ReactNode;
}

/** A labelled input with its hint and errors wired to aria-describedby. */
export function TextField({ label, name, errors, hint, className, "aria-describedby": extraDescribedBy, ...input }: FieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const invalid = Boolean(errors?.length);
  const describedBy =
    [hint ? hintId : null, extraDescribedBy ?? null, invalid ? errorId : null].filter(Boolean).join(" ") || undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-gray-800">
        {label}
      </label>
      <input
        id={id}
        name={name}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className={`${inputClass} ${invalid ? "border-danger" : "border-gray-200"} ${className ?? ""}`}
        {...input}
      />
      {hint ? (
        <div id={hintId} className="text-sm text-gray-700">
          {hint}
        </div>
      ) : null}
      <FieldErrors id={errorId} errors={errors} />
    </div>
  );
}

export function FieldErrors({ id, errors }: { id: string; errors?: string[] | undefined }) {
  if (!errors?.length) return null;
  return (
    <ul id={id} className="flex flex-col gap-0.5 text-sm text-danger-700">
      {errors.map((error) => (
        <li key={error}>
          <span aria-hidden="true">✕ </span>
          {error}
        </li>
      ))}
    </ul>
  );
}

/** Password input with a show/hide toggle. Its value is never echoed back from the server. */
export function PasswordField(props: Omit<FieldProps, "type">) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <TextField {...props} type={visible ? "text" : "password"} className="pr-14" />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        aria-pressed={visible}
        aria-label={visible ? `Hide ${props.label.toLowerCase()}` : `Show ${props.label.toLowerCase()}`}
        className="absolute top-[2.15rem] right-2 rounded-lg p-2 text-gray-850 hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none"
      >
        {visible ? <EyeOffIcon /> : <EyeIcon />}
      </button>
    </div>
  );
}

/** Primary pill button that shows a busy label while its form is submitting. */
export function SubmitButton({
  children,
  pendingLabel,
  variant = "primary",
}: {
  children: ReactNode;
  pendingLabel: string;
  variant?: "primary" | "secondary";
}) {
  const { pending } = useFormStatus();
  const look =
    variant === "primary"
      ? "bg-primary-700 text-white hover:bg-primary-800"
      : "border border-gray-200 bg-white text-gray-850 hover:bg-gray-50";
  return (
    <button
      type="submit"
      disabled={pending}
      aria-disabled={pending}
      className={`h-12 w-full rounded-xl px-6 text-base font-medium transition focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 focus-visible:outline-none disabled:cursor-wait disabled:opacity-70 ${look}`}
    >
      {pending ? pendingLabel : children}
    </button>
  );
}

/** Form-level result. Errors are announced at once; success politely. */
export function FormMessage({ state }: { state: FormState }) {
  if (!state.message || state.status === "idle") return null;
  const error = state.status === "error";
  return (
    <p
      role={error ? "alert" : "status"}
      className={`rounded-xl border px-4 py-3 text-sm ${
        error ? "border-danger/40 bg-danger/5 text-danger-700" : "border-success/40 bg-success/5 text-success-700"
      }`}
    >
      {state.message}
    </p>
  );
}

/** A notice shown from a query-string flag, for example after a redirect. */
export function Notice({ tone, children }: { tone: "info" | "error" | "success"; children: ReactNode }) {
  const styles = {
    info: "border-primary-200 bg-primary-50 text-primary-850",
    error: "border-danger/40 bg-danger/5 text-danger-700",
    success: "border-success/40 bg-success/5 text-success-700",
  }[tone];
  return (
    <p role={tone === "error" ? "alert" : "status"} className={`rounded-xl border px-4 py-3 text-sm ${styles}`}>
      {children}
    </p>
  );
}
