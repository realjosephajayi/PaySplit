import Link from "next/link";

export function Welcome({ firstName }: { firstName: string }) {
  return (
    <div className="ps-welcome text-center">
      <div aria-hidden="true" className="ps-rays mx-auto grid h-52 place-items-center sm:h-72">
        <svg viewBox="0 0 144 144" className="size-28 rounded-full bg-linear-to-b from-black to-primary-500 sm:size-36">
          <path d="m42 72 20 20 41-41" stroke="white" strokeWidth="20" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </svg>
      </div>
      <h1 className="wrap-anywhere text-2xl font-medium text-black">Welcome to PaySplit{firstName && `, ${firstName}`}</h1>
      <p className="mx-auto mt-1 max-w-lg text-sm text-gray-700">
        Your email is verified. Complete your profile and identity check, then choose how to split your salary.
      </p>
      <ol className="mt-4 grid gap-4 text-left sm:grid-cols-2">
        {[
          ["Profile & Identity Verification", "Profile details, ID and selfie"],
          ["Setup Checklist", "Income, wallets and rules"],
        ].map(([title, detail], i) => (
          <li key={title} className="rounded-modal border border-gray-150 p-4 shadow-xs sm:p-6">
            <span className="rounded-full bg-gray-50 px-3 py-2 text-xs text-gray-700">Step {i + 1}</span>
            <h2 className="mt-4 text-lg font-semibold text-black">{title}</h2>
            <p className="mt-1 text-sm">{detail}</p>
          </li>
        ))}
      </ol>
      <div className="-mx-6 mt-5 grid gap-3 border-t border-gray-100 px-6 pt-6 sm:grid-cols-2">
        <Link href="/dashboard" className="grid min-h-14 place-items-center rounded-xl border border-gray-200 font-medium hover:bg-gray-50">Go to Dashboard</Link>
        <Link href="/onboarding/profile" className="grid min-h-14 place-items-center rounded-xl bg-primary-500 font-medium text-white hover:bg-primary-700">Continue to KYC</Link>
      </div>
    </div>
  );
}
