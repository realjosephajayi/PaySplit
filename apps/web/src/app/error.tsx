"use client";

export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main role="alert" className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-4 px-6 py-16">
      <h1 className="text-2xl font-bold text-gray-850">Something went wrong</h1>
      <p className="text-gray-700">We could not load this page. You can try again now or come back in a few minutes.</p>
      <button
        type="button"
        onClick={reset}
        className="w-fit rounded-full bg-primary-700 px-6 py-3 font-semibold text-white hover:bg-primary-800"
      >
        Try again
      </button>
    </main>
  );
}
