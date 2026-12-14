/**
 * Money helpers for PaySplit.
 *
 * Rules (project non-negotiables; PRD FR-15, FR-19, FR-27):
 * - Every amount is a whole number of kobo held in a `bigint` (100 kobo = ₦1).
 *   A bigint cannot hold a fraction, so float money cannot creep in. There is
 *   deliberately no kobo-to-naira number conversion: use `formatNaira` to show
 *   an amount and `parseNaira` to read one.
 * - Currency is explicit. v1 supports NGN only.
 * - Percentages are whole basis points: 1% = 100 bps, 100% = 10,000 bps.
 * - Rounding rule: a percentage share rounds DOWN to the whole kobo. A computed
 *   allocation is never larger than its exact share, so a split never
 *   over-allocates. Any kobo left over stays in the salary account.
 * - Amounts are stored in Postgres `bigint` columns, so every value must fit in
 *   a signed 64-bit integer.
 */

export const CURRENCY = "NGN" as const;
export type Currency = typeof CURRENCY;

/** A whole number of kobo. */
export type Kobo = bigint;

export const KOBO_PER_NAIRA = 100n;

/** 100% in basis points. */
export const BPS_PER_WHOLE = 10_000n;

/** The range of a Postgres `bigint` column. */
export const MAX_KOBO: Kobo = 9_223_372_036_854_775_807n;
export const MIN_KOBO: Kobo = -9_223_372_036_854_775_808n;

export class MoneyError extends Error {
  override name = "MoneyError";
}

function inRange(value: bigint): Kobo {
  if (value > MAX_KOBO || value < MIN_KOBO) {
    throw new MoneyError(`${value} kobo is outside the 64-bit range.`);
  }
  return value;
}

function assertKobo(value: unknown): asserts value is Kobo {
  if (typeof value !== "bigint") {
    throw new MoneyError(`Expected kobo as a bigint, got ${typeof value}.`);
  }
}

const INTEGER_STRING = /^-?\d+$/;

/**
 * Reads an amount that is already in kobo: a bigint, a safe integer number, or
 * a string of digits (the way Postgres `bigint` and JSON carry it). A value with
 * a fraction is rejected, never rounded.
 */
export function toKobo(value: bigint | number | string): Kobo {
  if (typeof value === "bigint") return inRange(value);
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) {
      throw new MoneyError(`Kobo must be a safe integer, got ${value}.`);
    }
    return BigInt(value);
  }
  if (!INTEGER_STRING.test(value)) {
    throw new MoneyError(`Kobo must be a whole number, got "${value}".`);
  }
  return inRange(BigInt(value));
}

// Whole naira, either plain digits or comma groups of three, then up to 2 decimals.
const NAIRA_INPUT = /^([1-9]\d{0,2}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/;
const NAIRA_PREFIX = /^(?:₦|NGN)\s*/i;

/**
 * Parses a naira amount a person typed, such as "600,000", "₦1,250.50" or
 * "0.29", into kobo using string arithmetic only, so "19.99" is exactly 1,999
 * kobo. Accepts an optional ₦ or NGN prefix, comma groups of three and at most
 * two decimal places. Rejects negatives, blanks and anything else: a third
 * decimal place is an error, never a silent rounding.
 */
export function parseNaira(input: string): Kobo {
  const match = NAIRA_INPUT.exec(input.trim().replace(NAIRA_PREFIX, ""));
  if (!match) {
    throw new MoneyError(`"${input}" is not a valid naira amount.`);
  }
  const whole = BigInt((match[1] ?? "").replaceAll(",", ""));
  const fraction = BigInt((match[2] ?? "").padEnd(2, "0"));
  return inRange(whole * KOBO_PER_NAIRA + fraction);
}

export interface FormatNairaOptions {
  /** "auto" (default) shows a minus for negatives only. "always" also shows "+" for positives, for inflows. */
  sign?: "auto" | "always";
  /** "always" (default) shows two kobo digits. "auto" hides ".00" on whole naira. Kobo are never rounded away. */
  kobo?: "always" | "auto";
}

/**
 * Formats kobo as naira with thousands separators, for example 60,000,000 kobo
 * as "₦600,000.00" and -10,000,000 kobo as "-₦100,000.00". The output is the
 * same on the server and in every browser because it does not depend on Intl.
 */
export function formatNaira(amount: Kobo, options: FormatNairaOptions = {}): string {
  assertKobo(amount);
  const { sign = "auto", kobo = "always" } = options;
  const negative = amount < 0n;
  const magnitude = negative ? -amount : amount;
  const whole = (magnitude / KOBO_PER_NAIRA).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = (magnitude % KOBO_PER_NAIRA).toString().padStart(2, "0");
  const body = kobo === "auto" && fraction === "00" ? `₦${whole}` : `₦${whole}.${fraction}`;
  if (negative) return `-${body}`;
  if (sign === "always" && magnitude > 0n) return `+${body}`;
  return body;
}

function toBasisPoints(value: bigint | number): bigint {
  if (typeof value === "number" && !Number.isSafeInteger(value)) {
    throw new MoneyError(`Basis points must be a whole number, got ${value}.`);
  }
  const bps = BigInt(value);
  if (bps < 0n || bps > BPS_PER_WHOLE) {
    throw new MoneyError(`Basis points must be between 0 and 10,000, got ${bps}.`);
  }
  return bps;
}

/**
 * The share of `base` for a percentage in basis points, rounded down to the
 * whole kobo. The split engine passes the original confirmed salary as `base`
 * for every percentage rule (FR-15). Example: 10% (1,000 bps) of ₦600,000 is
 * ₦60,000.
 */
export function percentOf(base: Kobo, basisPoints: bigint | number): Kobo {
  assertKobo(base);
  if (base < 0n) {
    throw new MoneyError("A percentage base cannot be negative.");
  }
  // Both operands are >= 0, so bigint division (which truncates) is a floor.
  return (base * toBasisPoints(basisPoints)) / BPS_PER_WHOLE;
}

const PERCENT_INPUT = /^(\d{1,3})(?:\.(\d{1,2}))?\s*%?$/;

/** Parses "10", "12.5" or "12.5%" into basis points (1,000 or 1,250). Allows 0 to 100 with at most two decimals. */
export function parsePercent(input: string): bigint {
  const match = PERCENT_INPUT.exec(input.trim());
  if (!match) {
    throw new MoneyError(`"${input}" is not a valid percentage.`);
  }
  const bps = BigInt(match[1] ?? "") * 100n + BigInt((match[2] ?? "").padEnd(2, "0"));
  if (bps > BPS_PER_WHOLE) {
    throw new MoneyError(`"${input}" is more than 100%.`);
  }
  return bps;
}

/** Formats basis points as a percentage without trailing zeros: 1,000 as "10%", 1,250 as "12.5%", 1 as "0.01%". */
export function formatPercent(basisPoints: bigint | number): string {
  const bps = toBasisPoints(basisPoints);
  const whole = bps / 100n;
  const fraction = (bps % 100n).toString().padStart(2, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}%` : `${whole}%`;
}

/** Adds kobo amounts. Throws if the total would not fit in a Postgres bigint. */
export function sumKobo(amounts: Iterable<Kobo>): Kobo {
  let total = 0n;
  for (const amount of amounts) {
    assertKobo(amount);
    total += amount;
  }
  return inRange(total);
}
