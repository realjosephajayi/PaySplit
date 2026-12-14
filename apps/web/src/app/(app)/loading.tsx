import { PageBody } from "@/components/app-shell";

/** Loading state for signed-in pages while the session and data load. */
export default function Loading() {
  return (
    <PageBody>
      <div role="status" aria-live="polite" className="flex flex-col gap-6">
        <span className="sr-only">Loading…</span>
        <div className="flex flex-col gap-2">
          <div className="h-7 w-48 animate-pulse rounded-lg bg-gray-100" />
          <div className="h-4 w-36 animate-pulse rounded-lg bg-gray-100" />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="h-36 animate-pulse rounded-2xl bg-gray-100" />
          <div className="h-36 animate-pulse rounded-2xl bg-gray-100" />
          <div className="h-36 animate-pulse rounded-2xl bg-gray-100" />
        </div>
        <div className="h-72 w-full animate-pulse rounded-2xl bg-gray-100" />
      </div>
    </PageBody>
  );
}
