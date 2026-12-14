import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-4 px-6 py-16">
      <h1 className="text-2xl font-bold text-gray-850">Page not found</h1>
      <p className="text-gray-700">The page you asked for does not exist.</p>
      <Link href="/" className="font-semibold text-primary-700 underline">
        Go to the home page
      </Link>
    </main>
  );
}
