"use client";

import { useActionState, useId, useState } from "react";
import { updatePassword } from "@/app/actions/auth";
import { FormMessage, PasswordField, SubmitButton } from "@/components/form";
import { PasswordRequirements } from "@/components/password-requirements";
import { idleState } from "@/lib/validation";

export function ResetPasswordForm() {
  const [state, action] = useActionState(updatePassword, idleState);
  const [password, setPassword] = useState("");
  const rulesId = useId();
  return (
    <form action={action} noValidate className="flex flex-col gap-4">
      <FormMessage state={state} />
      <PasswordField
        label="New password"
        name="password"
        autoComplete="new-password"
        required
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        aria-describedby={rulesId}
        errors={state.fieldErrors?.password}
      />
      <PasswordRequirements id={rulesId} password={password} />
      <PasswordField label="Confirm new password" name="confirmPassword" autoComplete="new-password" required errors={state.fieldErrors?.confirmPassword} />
      <SubmitButton pendingLabel="Saving…">Save new password</SubmitButton>
    </form>
  );
}
