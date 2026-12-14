"use client";

import { useState } from "react";
import { buttonClass } from "@/components/ui";

/** Copies text, such as salary account details, for sharing with an employer (FR-07). */
export function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <>
      <button
        type="button"
        className={buttonClass.secondary}
        onClick={() =>
          navigator.clipboard.writeText(text).then(
            () => {
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            },
            () => setCopied(false),
          )
        }
      >
        {copied ? "Copied" : label}
      </button>
      <span role="status" className="sr-only">
        {copied ? "Account details copied" : ""}
      </span>
    </>
  );
}
