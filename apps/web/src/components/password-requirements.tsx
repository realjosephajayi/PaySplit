"use client";

import { PASSWORD_RULES } from "@/lib/validation";

/** FR-01: the password requirements, ticked off as the user types. The server enforces the same list. */
export function PasswordRequirements({ id, password }: { id: string; password: string }) {
  return (
    <ul id={id} aria-label="Password requirements" className="grid grid-cols-1 gap-1 text-sm sm:grid-cols-2">
      {PASSWORD_RULES.map((rule) => {
        const met = rule.test(password);
        return (
          <li key={rule.id} className={met ? "text-success-700" : "text-gray-700"}>
            <span aria-hidden="true">{met ? "✓" : "○"} </span>
            {rule.label}
            <span className="sr-only">{met ? " (met)" : " (not met yet)"}</span>
          </li>
        );
      })}
    </ul>
  );
}
