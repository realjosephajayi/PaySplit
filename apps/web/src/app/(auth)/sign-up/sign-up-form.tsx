"use client";

import Link from "next/link";
import { useActionState, useId, useState } from "react";
import { signUp } from "@/app/actions/auth";
import { AuthHeader, authLink } from "@/components/auth-ui";
import { FormMessage, PasswordField, SubmitButton, TextField } from "@/components/form";
import { PasswordRequirements } from "@/components/password-requirements";
import { fieldErrorsOf, idleState, registrationDetails, type FormState } from "@/lib/validation";


export function SignUpForm() {
  const [state, action] = useActionState(signUp, idleState);
  const [values, setValues] = useState({ firstName: "", lastName: "", email: "" });
  const [errors, setErrors] = useState<FormState["fieldErrors"]>();
  const [passwordStep, setPasswordStep] = useState(false);
  const [password, setPassword] = useState("");
  const rulesId = useId();

  function advance(event: React.FormEvent<HTMLFormElement>) {
    if (passwordStep) return;
    event.preventDefault();
    const parsed = registrationDetails.safeParse(values);
    if (!parsed.success) return setErrors(fieldErrorsOf(parsed.error));
    setErrors(undefined);
    setPasswordStep(true);
  }

  return (
    <div className="flex flex-col gap-5">
      <AuthHeader title={passwordStep ? "Create a password" : "Create an account"}>
        {passwordStep ? "Choose a password for your PaySplit account." : "Enter your email to create account"}
      </AuthHeader>
      <form action={action} onSubmit={advance} noValidate className="flex flex-col gap-4">
        {!passwordStep ? (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField label="First Name" placeholder="Enter first name" name="firstName" autoComplete="given-name" required
                value={values.firstName} onChange={(e) => setValues({ ...values, firstName: e.target.value })} errors={errors?.firstName} />
              <TextField label="Last Name" placeholder="Enter last name" name="lastName" autoComplete="family-name" required
                value={values.lastName} onChange={(e) => setValues({ ...values, lastName: e.target.value })} errors={errors?.lastName} />
            </div>
            <TextField label="Email" placeholder="Enter your email" name="email" type="email" autoComplete="email" required
              value={values.email} onChange={(e) => setValues({ ...values, email: e.target.value })} errors={errors?.email} />
          </>
        ) : (
          <>
            <FormMessage state={state} />
            {Object.entries(values).map(([key, value]) => <input key={key} type="hidden" name={key} value={value} />)}
            <PasswordField label="Password" name="password" autoComplete="new-password" required value={password}
              onChange={(e) => setPassword(e.target.value)} aria-describedby={rulesId} errors={state.fieldErrors?.password} />
            <PasswordRequirements id={rulesId} password={password} />
            <PasswordField label="Confirm password" name="confirmPassword" autoComplete="new-password" required errors={state.fieldErrors?.confirmPassword} />
            <button type="button" className="self-start text-sm text-primary-700 underline" onClick={() => {
              setPassword("");
              setPasswordStep(false);
            }}>Edit account details</button>
          </>
        )}
        <div className="-mx-6 mt-4 border-t border-gray-100 px-6 pt-6">
          <SubmitButton pendingLabel="Creating your account…">{passwordStep ? "Create account" : "Confirm"}</SubmitButton>
        </div>
      </form>
      <p className="-mt-2 text-center text-gray-700">
        Already have an account? <Link href="/sign-in" className={authLink}>Sign in</Link>
      </p>
    </div>
  );
}
