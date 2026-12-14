"use client";

import { useActionState } from "react";
import { adminSignIn } from "@/app/actions/admin";
import { FormMessage, PasswordField, SubmitButton, TextField } from "@/components/form";
import { idleState } from "@/lib/validation";

export function AdminSignInForm() {
  const [state, action] = useActionState(adminSignIn, idleState);
  const errors = state.fieldErrors ?? {};
  return (
    <form action={action} noValidate className="flex flex-col gap-4">
      <FormMessage state={state} />
      <TextField label="Email address" name="email" type="email" autoComplete="email" required defaultValue={state.values?.email} errors={errors.email} />
      <PasswordField label="Password" name="password" autoComplete="current-password" required errors={errors.password} />
      <SubmitButton pendingLabel="Signing in…">Sign in</SubmitButton>
    </form>
  );
}
