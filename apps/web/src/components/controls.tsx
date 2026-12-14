"use client";

import { useEffect } from "react";
import { ChevronLeft, ChevronRight, SearchIcon } from "@/components/icons";

/** Closes a popover on Escape or an outside click. */
export function useDismiss(open: boolean, close: () => void, root: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    const onClick = (e: MouseEvent) => root.current && !root.current.contains(e.target as Node) && close();
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
  }, [open, close, root]);
}

/** The Figma search pill. */
export function SearchBox({ id, value, onChange, label }: { id: string; value: string; onChange: (v: string) => void; label: string }) {
  return (
    <div className="relative">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <SearchIcon size={18} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-gray-700" />
      <input
        id={id}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Search"
        className="h-10 w-40 rounded-xl border border-gray-150 bg-white pr-3 pl-9 text-sm text-gray-850 placeholder:text-gray-600 focus-visible:border-primary-500 focus-visible:ring-2 focus-visible:ring-primary-500/40 focus-visible:outline-none"
      />
    </div>
  );
}

/** The Figma segmented filter ("All · Active · Paused"). */
export function Segmented<T extends string>({ options, value, onChange, label }: { options: readonly { id: T; label: string }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex rounded-xl border border-gray-150 bg-gray-50 p-1">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
          className={`rounded-lg px-2.5 py-1 text-sm whitespace-nowrap transition focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none ${
            value === o.id ? "bg-white text-gray-850 shadow-xs" : "text-gray-800 hover:text-gray-850"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** The Figma pager: previous, numbered pages (current in black), next. */
export function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (p: number) => void }) {
  if (pages <= 1) return null;
  const numbers = Array.from({ length: pages }, (_, i) => i).filter((i) => i < 5 || i === pages - 1 || Math.abs(i - page) <= 1);
  return (
    <nav aria-label="Pages" className="flex items-center gap-1">
      <button type="button" onClick={() => onPage(page - 1)} disabled={page === 0} aria-label="Previous page" className="rounded-full p-2 text-gray-850 hover:bg-white disabled:text-gray-400">
        <ChevronLeft size={18} />
      </button>
      {numbers.map((n, i) => (
        <span key={n} className="flex items-center">
          {i > 0 && n - numbers[i - 1]! > 1 ? <span className="px-1 text-gray-700">…</span> : null}
          <button
            type="button"
            onClick={() => onPage(n)}
            aria-current={n === page ? "page" : undefined}
            className={`size-8 rounded-full text-sm ${n === page ? "bg-black text-white" : "text-gray-850 hover:bg-white"}`}
          >
            {n + 1}
          </button>
        </span>
      ))}
      <button type="button" onClick={() => onPage(page + 1)} disabled={page >= pages - 1} aria-label="Next page" className="rounded-full bg-gray-100 p-2 text-gray-850 hover:bg-white disabled:text-gray-400">
        <ChevronRight size={18} />
      </button>
    </nav>
  );
}
