import { formatNaira, toKobo } from "@paysplit/core";
import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronRight } from "@/components/icons";

/**
 * Building blocks for the Figma "Web App design" frames.
 *
 * Contrast (WCAG AA, deliberate difference from the Figma): fills keep the
 * Figma colours, but small text uses the -700 shades. White on primary-500 is
 * 2.6:1, so filled buttons use primary-700 (6.4:1).
 */

const focusRing = "focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 focus-visible:outline-none";

/** Page title with the Figma breadcrumb ("Dashboard / Split Rules"). */
export function PageHeader({ title, crumbs = [], actions }: { title: string; crumbs?: { href?: string; label: string }[]; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold text-gray-850">{title}</h1>
        {crumbs.length ? (
          <nav aria-label="Breadcrumb">
            <ol className="flex flex-wrap items-center gap-1.5 text-sm text-gray-700">
              {crumbs.map((c, i) => (
                <li key={c.label} className="flex items-center gap-1.5">
                  {i > 0 ? <span aria-hidden="true">/</span> : null}
                  {c.href ? (
                    <Link href={c.href} className={`rounded text-primary-700 hover:underline ${focusRing}`}>
                      {c.label}
                    </Link>
                  ) : (
                    <span aria-current="page">{c.label}</span>
                  )}
                </li>
              ))}
            </ol>
          </nav>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-3">{actions}</div> : null}
    </div>
  );
}

/**
 * The Figma section container: a light grey rounded panel with a title row,
 * holding white cards or a table.
 */
export function Panel({
  title,
  id,
  children,
  actions,
  footer,
  className = "",
}: {
  title: ReactNode;
  id?: string;
  children: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  const headingId = id ?? `panel-${typeof title === "string" ? title.toLowerCase().replace(/[^a-z0-9]+/g, "-") : "section"}`;
  return (
    <section aria-labelledby={headingId} className={`flex min-w-0 flex-col gap-3 rounded-2xl border border-gray-100 bg-offwhite-100 p-3 sm:p-4 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-3 px-1 sm:px-2">
        <h2 id={headingId} className="text-lg font-medium text-gray-850">
          {title}
        </h2>
        {actions}
      </div>
      {children}
      {footer ? <div className="flex flex-wrap items-center justify-between gap-3 px-1 text-sm text-gray-700 sm:px-2">{footer}</div> : null}
    </section>
  );
}

/** A white card with a title, used inside pages and panels. */
export function Card({ title, id, children, actions }: { title: string; id?: string; children: ReactNode; actions?: ReactNode }) {
  const headingId = id ?? `card-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4 rounded-2xl border border-gray-100 bg-surface p-5 shadow-xs sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={headingId} className="text-lg font-medium text-gray-850">
          {title}
        </h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** The light blue stat tile from the dashboard and wallet detail frames. */
export function StatTile({ label, value, href, children }: { label: string; value: ReactNode; href?: string; children?: ReactNode }) {
  const body = (
    <>
      <span className="flex items-center justify-between gap-2 text-base text-gray-850">
        {label}
        {href ? <ChevronRight size={18} className="text-gray-700" /> : null}
      </span>
      <span className="text-[1.75rem] leading-tight font-semibold tracking-tight text-gray-850 tabular-nums">{value}</span>
      {children ? <span className="flex flex-wrap items-center justify-between gap-2 text-sm text-gray-700">{children}</span> : null}
    </>
  );
  const cls = "stat-wash flex min-h-36 flex-col justify-between gap-3 rounded-2xl border border-primary-50 p-5";
  return href ? (
    <Link href={href} className={`${cls} transition hover:border-primary-200 ${focusRing}`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** Amount from kobo (bigint or digit string, as the API sends it). */
export function Money({ kobo, sign }: { kobo: bigint | string | number; sign?: "auto" | "always" }) {
  return <span className="tabular-nums">{formatNaira(toKobo(kobo), { sign: sign ?? "auto" })}</span>;
}

/** Signed amount in the Figma colours: money in green, money out blue (darker shades for contrast). */
export function SignedAmount({ kobo, direction }: { kobo: bigint; direction: "in" | "out" | "none" }) {
  const text = direction === "in" ? `+${formatNaira(kobo)}` : direction === "out" ? `-${formatNaira(kobo)}` : formatNaira(kobo);
  const tone = direction === "in" ? "text-success-700" : direction === "out" ? "text-primary-700" : "text-gray-700";
  return <span className={`tabular-nums ${tone}`}>{text}</span>;
}

const TONES = {
  success: "bg-success/10 text-success-700",
  pending: "bg-primary-50 text-primary-800",
  warning: "bg-warning/15 text-gray-850",
  danger: "bg-danger/10 text-danger-700",
  neutral: "bg-gray-100 text-gray-800",
} as const;

const STATUS_TONE: Record<string, keyof typeof TONES> = {
  approved: "success",
  active: "success",
  successful: "success",
  success: "success",
  received: "success",
  processed: "success",
  pending: "pending",
  in_progress: "pending",
  pending_review: "pending",
  awaiting_payment: "pending",
  retrying: "warning",
  partially_completed: "warning",
  action_required: "warning",
  paused: "neutral",
  draft: "neutral",
  not_started: "neutral",
  skipped: "neutral",
  cancelled: "neutral",
  none: "neutral",
  failed: "danger",
  rejected: "danger",
  reversed: "danger",
  reverification_required: "warning",
  deactivated: "neutral",
  unavailable: "danger",
  available: "success",
};

export const STATUS_LABEL: Record<string, string> = {
  approved: "Approved",
  active: "Active",
  successful: "Success",
  success: "Success",
  received: "Received",
  pending: "Pending",
  in_progress: "In progress",
  pending_review: "Pending review",
  awaiting_payment: "Awaiting payment",
  retrying: "Confirming",
  partially_completed: "Partially completed",
  action_required: "Action required",
  paused: "Paused",
  draft: "Draft",
  not_started: "Not started",
  skipped: "Skipped — Insufficient Funds",
  cancelled: "Cancelled",
  none: "Not created",
  failed: "Failed",
  rejected: "Rejected",
  reversed: "Reversed",
  reverification_required: "Re-verification required",
  deactivated: "Deactivated",
  unavailable: "Unavailable",
  available: "Available",
};

export function StatusPill({ status, label }: { status: string; label?: string }) {
  return (
    <span className={`inline-flex w-fit items-center rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap ${TONES[STATUS_TONE[status] ?? "neutral"]}`}>
      {label ?? STATUS_LABEL[status] ?? status}
    </span>
  );
}

/** The outlined category chip in the Figma tables ("Savings", "Food & Drinks"). */
export function Chip({ children }: { children: ReactNode }) {
  return <span className="inline-flex w-fit items-center rounded-lg border border-gray-150 bg-white px-2.5 py-1 text-sm text-gray-850 capitalize shadow-xs">{children}</span>;
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1 px-6 py-10 text-center">
      <p className="text-lg font-medium text-gray-850">{title}</p>
      {children ? <div className="max-w-sm text-sm text-gray-800">{children}</div> : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

export function ButtonLink({
  href,
  children,
  variant = "primary",
  size = "md",
}: {
  href: string;
  children: ReactNode;
  variant?: "primary" | "secondary" | "ghost";
  size?: "sm" | "md";
}) {
  return (
    <Link href={href} className={`${variant === "ghost" ? linkClass : buttonClass[variant]} ${size === "sm" ? "!px-3 !py-1.5 text-sm" : ""} inline-flex w-fit items-center justify-center gap-2`}>
      {children}
    </Link>
  );
}

export const linkClass = `inline-flex items-center gap-1 rounded text-sm font-medium text-primary-700 hover:underline ${focusRing}`;

export const buttonClass = {
  primary: `inline-flex items-center justify-center gap-2 rounded-xl bg-primary-700 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-primary-800 ${focusRing} disabled:cursor-wait disabled:opacity-70`,
  secondary: `inline-flex items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white px-5 py-2.5 text-sm font-medium text-gray-850 transition hover:bg-gray-50 ${focusRing} disabled:cursor-wait disabled:opacity-70`,
  danger: `inline-flex items-center justify-center gap-2 rounded-xl border border-danger/50 bg-white px-5 py-2.5 text-sm font-medium text-danger-700 transition hover:bg-danger/5 ${focusRing} disabled:opacity-70`,
};

export const inputClass =
  "w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-base text-gray-850 shadow-xs placeholder:text-gray-500 outline-none focus-visible:border-primary-500 focus-visible:ring-2 focus-visible:ring-primary-500/40 disabled:bg-gray-50";

/** Table cell classes shared by every Figma table. */
export const table = {
  wrap: "overflow-x-auto rounded-xl border border-gray-100 bg-white",
  table: "w-full text-left text-sm",
  th: "px-4 py-3 text-[0.8125rem] font-normal whitespace-nowrap text-gray-700",
  td: "px-4 py-3.5 align-middle", // colour inherits gray-850, so amount tones can override it
  tr: "border-t border-gray-100",
};

export function formatDate(value: Date | string): string {
  const d = typeof value === "string" ? new Date(value) : value;
  // Lagos time, the same on server and browser.
  return d.toLocaleString("en-GB", { timeZone: "Africa/Lagos", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** "Nov 21, 2025" in Lagos time, as in the Figma tables. */
export function formatDay(value: Date | string): string {
  const d = typeof value === "string" ? new Date(value) : value;
  return d.toLocaleDateString("en-US", { timeZone: "Africa/Lagos", month: "short", day: "numeric", year: "numeric" });
}

/** "Nov 21, 2025 | 12:00PM" in Lagos time. */
export function formatDayTime(value: Date | string): string {
  const d = typeof value === "string" ? new Date(value) : value;
  const time = d.toLocaleTimeString("en-US", { timeZone: "Africa/Lagos", hour: "numeric", minute: "2-digit" }).replace(" ", "");
  return `${formatDay(d)} | ${time}`;
}
