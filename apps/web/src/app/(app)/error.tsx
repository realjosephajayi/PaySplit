"use client";

import { PageBody } from "@/components/app-shell";
import { buttonClass } from "@/components/ui";

/** Error state for signed-in pages: keeps the top navigation and offers a retry. */
export default function AppError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <PageBody className="items-center justify-center">
      <div role="alert" className="flex max-w-md flex-col items-center gap-3 rounded-2xl border border-gray-100 bg-white p-8 text-center shadow-xs">
        <h1 className="text-xl font-semibold text-gray-850">Something went wrong</h1>
        <p className="text-gray-800">We could not load this page. Your money is safe; nothing was changed. Try again now or in a few minutes.</p>
        <button type="button" onClick={reset} className={buttonClass.primary}>
          Try again
        </button>
      </div>
    </PageBody>
  );
}
