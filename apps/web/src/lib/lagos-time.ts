/** Lagos calendar helpers shared by the dashboard and the admin overview. */
export const TZ = "Africa/Lagos";

/** Lagos calendar parts for a date. */
export function lagosParts(d: Date) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "numeric", day: "numeric", hour: "numeric", hourCycle: "h23", weekday: "long" })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  );
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), hour: Number(parts.hour), weekday: parts.weekday ?? "" };
}

export const ordinal = (n: number) =>
  `${n}${n % 10 === 1 && n % 100 !== 11 ? "st" : n % 10 === 2 && n % 100 !== 12 ? "nd" : n % 10 === 3 && n % 100 !== 13 ? "rd" : "th"}`;

/** "Good Afternoon" and "Monday, December 14th, 2026" for the Figma greeting, in Lagos time. */
export function greetingFor(now: Date) {
  const t = lagosParts(now);
  return {
    greeting: t.hour < 12 ? "Good Morning" : t.hour < 17 ? "Good Afternoon" : "Good Evening",
    weekday: t.weekday,
    date: `${now.toLocaleDateString("en-US", { timeZone: TZ, month: "long" })} ${ordinal(t.day)}, ${t.year}`,
  };
}
