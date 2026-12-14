import { formatNaira } from "@paysplit/core";

/** Compact naira for chart axes: ₦0, ₦50k, ₦1.2m. Integer maths on kobo; display only. */
export function compactNaira(kobo: bigint): string {
  const negative = kobo < 0n;
  const naira = (negative ? -kobo : kobo) / 100n;
  let body: string;
  if (naira >= 1_000_000n) {
    const tenths = (naira * 10n) / 1_000_000n;
    body = `₦${tenths / 10n}${tenths % 10n ? `.${tenths % 10n}` : ""}m`;
  } else if (naira >= 1_000n) {
    body = `₦${naira / 1_000n}k`;
  } else body = `₦${naira}`;
  return negative ? `-${body}` : body;
}

/** Ratio for drawing only (pixels), never for money. */
const ratio = (part: bigint, whole: bigint) => (whole > 0n ? Number((part * 10_000n) / whole) / 10_000 : 0);

/** A "nice" axis maximum above the largest value: 1, 2 or 5 × 10^n naira. */
function niceMax(kobo: bigint): bigint {
  if (kobo <= 0n) return 100_000_00n; // ₦100k empty axis
  let step = 100n; // ₦1
  while (true) {
    for (const m of [1n, 2n, 5n]) if (step * m >= kobo) return step * m;
    step *= 10n;
  }
}

export interface CashFlowMonth {
  label: string;
  toWalletsKobo: bigint;
  toBeneficiariesKobo: bigint;
}

/**
 * "Salary Allocation & Split Cash Flow": per month, wallet allocations above
 * the zero line (blue) and beneficiary transfers below it (black), as in the
 * Figma. A visually hidden table carries the same numbers for screen readers.
 */
export function CashFlowChart({ months }: { months: CashFlowMonth[] }) {
  const largest = months.reduce((m, x) => (x.toWalletsKobo > m ? x.toWalletsKobo : x.toBeneficiariesKobo > m ? x.toBeneficiariesKobo : m), 0n);
  const max = niceMax(largest);
  const W = 900;
  const H = 300;
  const left = 56;
  const top = 12;
  const plotH = H - top - 36;
  const mid = top + plotH / 2;
  const colW = (W - left) / Math.max(months.length, 1);
  const ticks = [1, 0.5, 0, -0.5, -1];

  return (
    <figure className="flex flex-col gap-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-labelledby="cashflow-title">
        <title id="cashflow-title">Monthly split cash flow: wallet allocations above the line, beneficiary transfers below.</title>
        <defs>
          <linearGradient id="cf-wallet" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="var(--color-primary-500)" stopOpacity="0.28" />
            <stop offset="1" stopColor="var(--color-primary-500)" stopOpacity="0.02" />
          </linearGradient>
          <linearGradient id="cf-ben" x1="0" x2="0" y1="1" y2="0">
            <stop offset="0" stopColor="#000" stopOpacity="0.14" />
            <stop offset="1" stopColor="#000" stopOpacity="0.01" />
          </linearGradient>
        </defs>
        {ticks.map((t) => {
          const y = mid - (t * plotH) / 2;
          const value = t === 0 ? 0n : (max * BigInt(Math.round(t * 100))) / 100n;
          return (
            <g key={t}>
              <line x1={left} x2={W} y1={y} y2={y} stroke={t === 0 ? "var(--color-gray-850)" : "var(--color-gray-100)"} strokeDasharray={t === 0 ? "6 5" : undefined} />
              <text x={left - 10} y={y + 4} textAnchor="end" fontSize="12" fill="var(--color-gray-700)">
                {compactNaira(value)}
              </text>
            </g>
          );
        })}
        {months.map((m, i) => {
          const x = left + i * colW;
          const barW = colW * 0.78;
          const bx = x + (colW - barW) / 2;
          const up = (ratio(m.toWalletsKobo, max) * plotH) / 2;
          const down = (ratio(m.toBeneficiariesKobo, max) * plotH) / 2;
          return (
            <g key={m.label}>
              <title>{`${m.label}: ${formatNaira(m.toWalletsKobo)} to wallets, ${formatNaira(m.toBeneficiariesKobo)} to beneficiaries`}</title>
              {i > 0 ? <line x1={x} x2={x} y1={top} y2={top + plotH} stroke="var(--color-gray-150)" strokeDasharray="5 5" /> : null}
              {up > 0 ? (
                <>
                  <rect x={bx} y={mid - up} width={barW} height={up} fill="url(#cf-wallet)" rx="6" />
                  <line x1={bx} x2={bx + barW} y1={mid - up} y2={mid - up} stroke="var(--color-primary-500)" strokeWidth="2" />
                </>
              ) : null}
              {down > 0 ? (
                <>
                  <rect x={bx} y={mid} width={barW} height={down} fill="url(#cf-ben)" rx="6" />
                  <line x1={bx} x2={bx + barW} y1={mid + down} y2={mid + down} stroke="var(--color-gray-850)" strokeWidth="2" />
                </>
              ) : null}
              <text x={x + colW / 2} y={H - 10} textAnchor="middle" fontSize="13" fill="var(--color-gray-700)">
                {m.label}
              </text>
            </g>
          );
        })}
        <line x1={left} x2={left} y1={top} y2={top + plotH} stroke="var(--color-gray-150)" />
      </svg>
      <table className="sr-only">
        <caption>Split cash flow by month</caption>
        <thead>
          <tr>
            <th scope="col">Month</th>
            <th scope="col">To wallets</th>
            <th scope="col">To beneficiaries</th>
          </tr>
        </thead>
        <tbody>
          {months.map((m) => (
            <tr key={m.label}>
              <th scope="row">{m.label}</th>
              <td>{formatNaira(m.toWalletsKobo)}</td>
              <td>{formatNaira(m.toBeneficiariesKobo)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

/**
 * The "Salary Partition" ring: wallets (blue), beneficiaries (black) and
 * what stayed in the salary account (light grey), with the remainder in the
 * middle.
 */
export function PartitionDonut({ walletsKobo, beneficiariesKobo, remainingKobo }: { walletsKobo: bigint; beneficiariesKobo: bigint; remainingKobo: bigint }) {
  const total = walletsKobo + beneficiariesKobo + remainingKobo;
  const r = 84;
  const c = 2 * Math.PI * r;
  const gap = total > 0n ? 6 : 0;
  // Counter-clockwise from 12 o'clock, as in the Figma: wallets, what is left, beneficiaries.
  const segs = [
    { kobo: walletsKobo, color: "var(--color-primary-500)" },
    { kobo: remainingKobo, color: "var(--color-gray-150)" },
    { kobo: beneficiariesKobo, color: "var(--color-gray-850)" },
  ];
  let offset = 0;
  const percentLeft = total > 0n ? `${(remainingKobo * 100n) / total}% Left` : "-% Left";
  return (
    <div className="relative mx-auto flex aspect-square w-full max-w-60 items-center justify-center">
      <svg viewBox="0 0 200 200" className="absolute inset-0" aria-hidden="true">
        <g transform="matrix(-1 0 0 1 200 0) rotate(-90 100 100)">
        <circle cx="100" cy="100" r={r} fill="none" stroke="var(--color-gray-100)" strokeWidth="10" />
        {total > 0n
          ? segs.map((s, i) => {
              const len = ratio(s.kobo, total) * c;
              const dash = Math.max(len - gap, 0);
              const el =
                len > 0 ? <circle key={i} cx="100" cy="100" r={r} fill="none" stroke={s.color} strokeWidth="10" strokeLinecap="round" strokeDasharray={`${dash} ${c - dash}`} strokeDashoffset={-offset} /> : null;
              offset += len;
              return el;
            })
          : null}
        </g>
        <circle cx="100" cy="100" r="66" fill="none" stroke="var(--color-gray-200)" strokeDasharray="3 4" />
      </svg>
      <div className="relative flex flex-col items-center gap-1 text-center">
        <span className="text-xs text-gray-800">Salary Remaining</span>
        <span className="text-2xl font-semibold text-gray-850 tabular-nums">{formatNaira(remainingKobo, { kobo: "auto" })}</span>
        <span className="text-xs text-success-700">{percentLeft}</span>
      </div>
    </div>
  );
}
