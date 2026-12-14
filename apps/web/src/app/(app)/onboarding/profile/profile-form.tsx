"use client";

import { useActionState, useId, useState } from "react";
import { selectClass } from "@/components/modal";
import { saveProfile } from "@/app/actions/profile";
import { FieldErrors, FormMessage, SubmitButton, TextField } from "@/components/form";
import type { CountryOption } from "@/lib/phone";
import { idleState } from "@/lib/validation";

export function ProfileForm({ countries, saved }: { countries: CountryOption[]; saved: { country: string; phone: string } | null }) {
  const [state, action] = useActionState(saveProfile, idleState);
  const [country, setCountry] = useState(state.values?.country ?? saved?.country ?? "NG");
  const selectId = useId();
  const countryErrorId = `${selectId}-error`;
  const selected = countries.find((c) => c.code === country);
  const countryErrors = state.fieldErrors?.country;

  return (
    <form action={action} noValidate className="flex flex-1 flex-col gap-5">
      <FormMessage state={state} />
      <div className="flex flex-col gap-1.5">
        <label htmlFor={selectId} className="text-sm font-medium text-gray-800">
          Country
        </label>
        <select
          id={selectId}
          name="country"
          required
          value={country}
          onChange={(e) => setCountry(e.target.value)}
          aria-invalid={countryErrors?.length ? true : undefined}
          aria-describedby={countryErrors?.length ? countryErrorId : undefined}
          className={selectClass}
        >
          {countries.map((c) => (
            <option key={c.code} value={c.code}>
              {c.name} (+{c.callingCode})
            </option>
          ))}
        </select>
        <FieldErrors id={countryErrorId} errors={countryErrors} />
      </div>
      <TextField
        label="Mobile Phone Number"
        name="phone"
        type="tel"
        autoComplete="tel"
        inputMode="tel"
        required
        defaultValue={state.values?.phone ?? saved?.phone}
        placeholder={selected?.example || undefined}
        hint={selected ? `Use the local format, like ${selected.example || "your usual number"}, or start with +${selected.callingCode}.` : undefined}
        errors={state.fieldErrors?.phone}
      />
      <div className="mt-auto pt-6">
        <SubmitButton pendingLabel="Saving…">Continue</SubmitButton>
      </div>
    </form>
  );
}
