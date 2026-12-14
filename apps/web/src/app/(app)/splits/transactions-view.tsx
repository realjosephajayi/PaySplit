"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Pager, SearchBox, Segmented } from "@/components/controls";
import { ChevronRight, CloseIcon, DownloadIcon, SendIcon, ShareIcon, SplitIcon, WalletIcon } from "@/components/icons";
import { Chip, EmptyState, PageHeader, StatusPill, buttonClass, table } from "@/components/ui";

export type TxType = "salary" | "wallet" | "beneficiary";

/** One money movement, already formatted on the server from the recorded rows (FR-22). */
export interface TxRow {
  id: string;
  type: TxType;
  reference: string;
  description: string;
  destination: string;
  category: string;
  date: string;
  timestamp: string;
  /** ISO time, for the CSV statement. */
  iso: string;
  status: string;
  /** Signed, e.g. "+₦850,000" or "-₦50,000". */
  amount: string;
  /** Plain kobo digits, for the CSV statement. */
  amountKobo: string;
  source: string;
  rule: string | null;
  providerReference: string | null;
  failureReason: string | null;
  splitHref: string | null;
}

const PAGE = 10;
const TYPE_LABEL: Record<TxType, string> = { salary: "Salary received", wallet: "Wallet", beneficiary: "Beneficiary transfer" };
const AMOUNT_TONE: Record<TxType, string> = { salary: "text-success-700", wallet: "text-primary-700", beneficiary: "text-danger-700" };
const ICON_TONE: Record<TxType, string> = { salary: "text-success-700 bg-success/10", wallet: "text-primary-700 bg-primary-50", beneficiary: "text-danger-700 bg-danger/10" };

function TypeIcon({ type }: { type: TxType }) {
  const Icon = type === "salary" ? WalletIcon : type === "wallet" ? SplitIcon : SendIcon;
  return (
    <span aria-hidden="true" className={`flex size-6 shrink-0 items-center justify-center rounded-full ${ICON_TONE[type]}`}>
      <Icon size={13} />
    </span>
  );
}

const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** CSV statement of the rows on screen (after filters), built from the same records the table shows. */
function downloadCsv(rows: TxRow[]) {
  const header = ["Reference", "Date (Lagos)", "Type", "Description", "Destination", "Category", "Status", "Amount (NGN)", "Amount (kobo)", "Provider reference"];
  const naira = (kobo: string) => {
    const negative = kobo.startsWith("-");
    const digits = (negative ? kobo.slice(1) : kobo).padStart(3, "0");
    return `${negative ? "-" : ""}${digits.slice(0, -2)}.${digits.slice(-2)}`;
  };
  const lines = [header, ...rows.map((r) => [r.reference, r.timestamp, TYPE_LABEL[r.type], r.description, r.destination, r.category, r.status, naira(r.amountKobo), r.amountKobo, r.providerReference ?? ""])];
  const blob = new Blob([lines.map((l) => l.map(csvCell).join(",")).join("\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `paysplit-statement-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/** FR-22: "Transaction & Splits History" with search, type filter, pages, the receipt drawer and the CSV statement. */
export function TransactionsView({ rows, children }: { rows: TxRow[]; children?: ReactNode }) {
  const [filter, setFilter] = useState<"all" | TxType>("all");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<TxRow | null>(null);
  const searchId = useId();
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => (filter === "all" || r.type === filter) && (!q || `${r.reference} ${r.description} ${r.category}`.toLowerCase().includes(q)));
  }, [rows, filter, query]);
  const pages = Math.max(1, Math.ceil(visible.length / PAGE));
  const current = Math.min(page, pages - 1);
  const shown = visible.slice(current * PAGE, current * PAGE + PAGE);

  return (
    <>
      <PageHeader
        title="Transactions"
        crumbs={[{ href: "/dashboard", label: "Dashboard" }, { label: "Transactions" }]}
        actions={
          <button type="button" className={`${buttonClass.primary} h-14 px-6`} onClick={() => downloadCsv(visible)} disabled={visible.length === 0}>
            <ShareIcon size={18} /> Export Statement CSV
          </button>
        }
      />
      {children}
      <div className="flex flex-col gap-4 rounded-3xl border border-gray-100 bg-white p-3 shadow-xs sm:p-4">
      <section aria-labelledby="tx-heading" className="flex flex-col gap-3 rounded-2xl border border-gray-100 bg-offwhite-100 p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 px-1 sm:px-2">
          <h2 id="tx-heading" className="text-lg font-medium text-gray-850">
            Transaction &amp; Splits History
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <SearchBox id={searchId} value={query} onChange={(v) => (setQuery(v), setPage(0))} label="Search transactions" />
            <Segmented
              label="Filter by type"
              value={filter}
              onChange={(v) => (setFilter(v), setPage(0))}
              options={[
                { id: "all", label: "All" },
                { id: "salary", label: "Salary" },
                { id: "wallet", label: "Wallet" },
                { id: "beneficiary", label: "Beneficiary" },
              ]}
            />
          </div>
        </div>
        <div className={table.wrap}>
          <table className={`${table.table} min-w-[860px]`}>
            <caption className="sr-only">Salary received, wallet allocations and beneficiary transfers, newest first</caption>
            <thead>
              <tr>
                <th scope="col" className={table.th}>Reference</th>
                <th scope="col" className={table.th}>Destination</th>
                <th scope="col" className={table.th}>Category</th>
                <th scope="col" className={table.th}>Date</th>
                <th scope="col" className={table.th}>Status</th>
                <th scope="col" className={table.th}>Amount</th>
                <th scope="col" className={table.th}><span className="sr-only">Details</span></th>
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 ? (
                <tr className={table.tr}>
                  <td colSpan={7}>
                    {rows.length === 0 ? (
                      <EmptyState title="No transactions yet">Your salary and every split appear here once your salary arrives.</EmptyState>
                    ) : (
                      <EmptyState title="Nothing matches">Try another search or filter.</EmptyState>
                    )}
                  </td>
                </tr>
              ) : (
                shown.map((r) => (
                  <tr key={r.id} className={`${table.tr} hover:bg-offwhite-50`}>
                    <td className={`${table.td} whitespace-nowrap tabular-nums`}>{r.reference}</td>
                    <td className={table.td}>
                      <span className="flex items-center gap-2.5">
                        <TypeIcon type={r.type} />
                        {r.description}
                      </span>
                    </td>
                    <td className={table.td}>
                      <Chip>{r.category}</Chip>
                    </td>
                    <td className={`${table.td} whitespace-nowrap`}>{r.date}</td>
                    <td className={table.td}>
                      <StatusPill status={r.status} />
                    </td>
                    <td className={`${table.td} whitespace-nowrap tabular-nums ${AMOUNT_TONE[r.type]}`}>{r.amount}</td>
                    <td className={`${table.td} w-10`}>
                      <button
                        type="button"
                        onClick={() => setOpen(r)}
                        aria-label={`Transaction details for ${r.description}`}
                        className="flex rounded p-1 hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none"
                      >
                        <ChevronRight size={18} />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 px-1 text-sm text-gray-700 sm:px-2">
          <span>
            Showing {shown.length} of {visible.length} activity entries
          </span>
          <Pager page={current} pages={pages} onPage={setPage} />
        </div>
      </section>
      </div>
      <ReceiptDrawer tx={open} onClose={() => setOpen(null)} />
    </>
  );
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Opens a printable receipt (save as PDF from the print dialog). FR-23. */
function printReceipt(tx: TxRow) {
  const rows = [
    ["Reference", tx.reference],
    ["Type", TYPE_LABEL[tx.type]],
    ["Source", tx.source],
    ["Destination", tx.destination],
    ["Date and time", tx.timestamp],
    ["Status", tx.status],
    ...(tx.rule ? [["Split rule", tx.rule]] : []),
    ...(tx.providerReference ? [["Provider reference", tx.providerReference]] : []),
  ];
  const w = window.open("", "_blank", "width=480,height=640");
  if (!w) return;
  w.document.write(`<!doctype html><html><head><title>PaySplit receipt ${escapeHtml(tx.reference)}</title><style>
    body{font-family:Inter,system-ui,sans-serif;color:#323232;margin:32px}h1{font-size:18px;margin:0 0 4px}p{margin:0}
    .amt{font-size:32px;font-weight:700;margin:16px 0 4px}table{width:100%;border-collapse:collapse;margin-top:16px}
    td{padding:8px 0;border-top:1px solid #ebebeb;font-size:14px}td:last-child{text-align:right;font-weight:600}
  </style></head><body><h1>PaySplit transaction receipt</h1><p>Test mode record from the PaySplit ledger.</p>
  <p class="amt">${escapeHtml(tx.amount)}</p><table>${rows.map(([k, v]) => `<tr><td>${escapeHtml(k!)}</td><td>${escapeHtml(v!)}</td></tr>`).join("")}</table>
  <script>window.onload=()=>window.print()</script></body></html>`);
  w.document.close();
}

/** The Figma "Transaction Details" side panel (FR-23). */
function ReceiptDrawer({ tx, onClose }: { tx: TxRow | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (tx && !d.open) d.showModal();
    if (!tx && d.open) d.close();
  }, [tx]);
  const label = tx?.type === "salary" ? "Total Received Amount" : "Total Disbursed Amount";
  return (
    <dialog
      ref={ref}
      aria-labelledby="tx-title"
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === ref.current && onClose()}
      className="m-0 ml-auto h-dvh max-h-dvh w-full max-w-md bg-transparent p-0 backdrop:bg-gray-850/40"
    >
      {tx ? (
        <div className="flex h-full flex-col bg-white shadow-xl">
          <div className="flex items-center justify-between px-6 py-5">
            <h2 id="tx-title" className="text-lg font-medium text-gray-850">
              Transaction Details
            </h2>
            <button type="button" onClick={onClose} aria-label="Close transaction details" className="rounded-lg p-1 text-gray-800 hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none">
              <CloseIcon />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto bg-offwhite-100 p-5">
            <div className="flex flex-col rounded-2xl bg-white">
              <div className="flex flex-col items-center gap-2 border-b border-gray-100 px-6 py-7 text-center">
                <p className="text-sm text-gray-800">{label}</p>
                <p className="text-4xl font-bold text-gray-850 tabular-nums">{tx.amount.replace(/^[+-]/, "")}</p>
                <StatusPill status={tx.status} />
              </div>
              <dl className="flex flex-col gap-4 px-6 py-6 text-sm">
                {(
                  [
                    ["Recipient / Destination", tx.destination],
                    ["Destination Type", TYPE_LABEL[tx.type]],
                    ["Source", tx.source],
                    ["Timestamp", tx.timestamp],
                    ["Settlement Reference", `Ref: ${tx.reference}`],
                    ...(tx.rule ? [["Split Rule", tx.rule]] : []),
                    ...(tx.providerReference ? [["Provider Reference", tx.providerReference]] : []),
                    ["Fees", "₦0 (not charged in test mode)"],
                  ] as [string, string][]
                ).map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-4">
                    <dt className="text-gray-700">{k}</dt>
                    <dd className="text-right font-medium break-words text-gray-850">{v}</dd>
                  </div>
                ))}
              </dl>
              {tx.failureReason ? (
                <p role="status" className="mx-6 mb-6 rounded-xl border border-danger/30 bg-danger/5 px-4 py-3 text-sm text-danger-700">
                  {tx.failureReason}
                </p>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-100 px-6 py-4">
            {tx.splitHref ? (
              <Link href={tx.splitHref} className="text-sm font-medium text-primary-700 hover:underline">
                {tx.status === "failed" || tx.status === "reversed" ? "Open split to retry" : "Open split details"}
              </Link>
            ) : (
              <span />
            )}
            <button type="button" onClick={() => printReceipt(tx)} className="flex items-center gap-2 rounded-lg px-2 py-1 text-sm text-gray-850 hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:outline-none">
              <DownloadIcon size={18} /> Export receipt
            </button>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
