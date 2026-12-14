/** The Figma "Monthly Salary Baseline" card: totals, the segmented allocation bar and its legend. */
export function BaselineCard({
  baseline,
  allocated,
  remainder,
  percent,
  segments,
  note,
}: {
  baseline: string | null;
  allocated: string;
  remainder: string;
  percent: number;
  segments: { name: string; amount: string; width: number; className: string }[];
  note: string | null;
}) {
  return (
    <section aria-labelledby="baseline-heading" className="stat-wash flex flex-col gap-5 rounded-2xl p-5 sm:p-7">
      <div className="flex flex-wrap items-start justify-between gap-6">
        <div>
          <h2 id="baseline-heading" className="text-sm text-gray-800">
            Monthly Salary Baseline
          </h2>
          <p className="text-3xl font-medium text-gray-850 tabular-nums">{baseline ?? "No salary yet"}</p>
          <p className="mt-1 text-xs text-gray-700">{baseline ? "Your last confirmed salary. Percentages use the original salary." : "Totals appear once your first salary is confirmed."}</p>
        </div>
        <dl className="flex gap-8">
          <div>
            <dt className="text-sm text-gray-800">Total Allocated</dt>
            <dd className="text-xl font-medium text-gray-850 tabular-nums">{allocated}</dd>
          </div>
          <div>
            <dt className="text-sm text-gray-800">Spend Account Remainder</dt>
            <dd className="text-xl font-medium text-success-700 tabular-nums">{remainder}</dd>
          </div>
        </dl>
      </div>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap justify-between gap-2 text-sm">
          <span className="text-gray-800">
            Allocation Progress: <strong className="font-semibold text-gray-850">{percent}% of Salary</strong>
          </span>
          <span className="text-gray-800">{remainder} unallocated</span>
        </div>
        <div className="flex h-6 w-full overflow-hidden rounded-full bg-gray-100" role="img" aria-label={`Active rules allocate ${percent}% of the salary baseline`}>
          {segments.map((s, i) => (
            <span key={s.name + i} className={`h-full ${s.className}`} style={{ width: `${s.width}%` }} />
          ))}
        </div>
        <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-gray-850">
          {segments.map((s, i) => (
            <li key={s.name + i} className="flex items-center gap-2">
              <span aria-hidden="true" className={`size-2.5 rounded-full ${s.className}`} />
              {s.name} <span className="text-gray-700 tabular-nums">{s.amount}</span>
            </li>
          ))}
          <li className="flex items-center gap-2">
            <span aria-hidden="true" className="size-2.5 rounded-full bg-gray-150" /> Spend Balance
          </li>
        </ul>
        {note ? <p className="text-sm text-gray-800">{note}</p> : null}
      </div>
    </section>
  );
}
