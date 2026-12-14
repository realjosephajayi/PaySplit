"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Re-renders the page every few seconds while it waits for a provider webhook. */
export function AutoRefresh({ seconds = 5, label }: { seconds?: number; label: string }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), seconds * 1000);
    return () => clearInterval(timer);
  }, [router, seconds]);
  return (
    <p role="status" className="text-sm text-gray-700">
      {label} This page checks again every {seconds} seconds.
    </p>
  );
}
