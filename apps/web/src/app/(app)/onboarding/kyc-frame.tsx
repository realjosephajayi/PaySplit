import Link from "next/link";
import type { ReactNode } from "react";
import { CheckIcon, ChevronLeft, ChevronRight, UserIcon } from "@/components/icons";
import { PageHeader } from "@/components/ui";

const STEPS = ["Profile Basics", "Identity Verification", "Biometrics Liveness"] as const;

/**
 * The Figma "Complete KYC" frame: a stepper on the left and the current step
 * on the right, with Previous and Skip step above it (FR-02 to FR-05).
 */
export function KycFrame({
  current,
  done,
  previousHref,
  children,
}: {
  /** 0 = Profile Basics, 1 = Identity Verification, 2 = Biometrics Liveness. */
  current: number;
  /** Number of steps already complete. */
  done: number;
  previousHref?: string;
  children: ReactNode;
}) {
  return (
    <>
      <PageHeader title="Complete KYC" crumbs={[{ href: "/dashboard", label: "Dashboard" }, { label: "Onboarding" }]} />
      <div className="grid gap-4 rounded-3xl border border-gray-100 bg-white p-3 shadow-xs sm:p-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.6fr)]">
        <aside className="flex flex-col items-center gap-8 rounded-2xl bg-linear-to-b from-primary-50 to-white px-6 py-10 text-center">
          <span aria-hidden="true" className="flex size-20 items-center justify-center rounded-2xl bg-white text-gray-700 shadow-md ring-1 ring-gray-100">
            <UserIcon size={36} />
          </span>
          <ol aria-label="Verification steps" className="flex flex-col items-center gap-6">
            {STEPS.map((label, i) => {
              const state = i < done ? "done" : i === current ? "current" : "todo";
              return (
                <li key={label} aria-current={state === "current" ? "step" : undefined} className="flex flex-col items-center gap-2">
                  <span
                    aria-hidden="true"
                    className={`flex size-6 items-center justify-center rounded-full ${
                      state === "done" ? "bg-gray-850 text-white" : state === "current" ? "bg-primary-500 text-white" : "border border-gray-400 text-gray-400"
                    }`}
                  >
                    <CheckIcon size={14} />
                  </span>
                  <span className={`text-lg ${state === "current" ? "text-primary-700" : state === "done" ? "text-gray-800" : "text-gray-700"}`}>
                    {label}
                    <span className="sr-only">{state === "done" ? " (complete)" : state === "current" ? " (current step)" : " (not started)"}</span>
                  </span>
                </li>
              );
            })}
          </ol>
          <p className="max-w-xs text-gray-850">We&apos;ll use these details for verification and messages about your account.</p>
        </aside>
        <section className="flex flex-col rounded-2xl border border-gray-100 bg-offwhite-100">
          <div className="flex items-center justify-between px-5 py-3.5">
            {previousHref ? (
              <Link href={previousHref} className="flex items-center gap-1.5 rounded text-gray-850 hover:underline focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none">
                <ChevronLeft size={18} /> Previous
              </Link>
            ) : (
              <span />
            )}
            <Link href="/dashboard" className="flex items-center gap-1 rounded text-primary-700 hover:underline focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none">
              Skip step <ChevronRight size={18} />
              <span className="sr-only">: finish later from the dashboard</span>
            </Link>
          </div>
          <div className="m-1.5 mt-0 flex flex-1 flex-col rounded-2xl border border-gray-100 bg-white px-5 py-8 sm:px-12 sm:py-12">{children}</div>
        </section>
      </div>
    </>
  );
}

export function StepHeading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="mb-8 flex flex-col gap-1">
      <h2 className="text-2xl font-medium text-gray-850 sm:text-3xl">{title}</h2>
      {children ? <p className="text-gray-800 sm:text-lg">{children}</p> : null}
    </header>
  );
}
