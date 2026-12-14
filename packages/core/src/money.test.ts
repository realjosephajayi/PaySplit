import { describe, expect, it } from "vitest";
import {
  MAX_KOBO,
  MoneyError,
  formatNaira,
  formatPercent,
  parseNaira,
  parsePercent,
  percentOf,
  sumKobo,
  toKobo,
} from "./money";

describe("toKobo", () => {
  it("accepts bigints, safe integers and digit strings", () => {
    expect(toKobo(60_000_000n)).toBe(60_000_000n);
    expect(toKobo(60_000_000)).toBe(60_000_000n);
    expect(toKobo("60000000")).toBe(60_000_000n);
    expect(toKobo("-500")).toBe(-500n);
    expect(toKobo(0)).toBe(0n);
  });

  it("rejects fractions instead of rounding them", () => {
    for (const bad of [1.5, 0.1, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 53]) {
      expect(() => toKobo(bad)).toThrow(MoneyError);
    }
    for (const bad of ["1.00", "", " 12", "1e3", "0x10", "12a", "+5"]) {
      expect(() => toKobo(bad)).toThrow(MoneyError);
    }
  });

  it("rejects values a Postgres bigint cannot hold", () => {
    expect(toKobo(MAX_KOBO)).toBe(MAX_KOBO);
    expect(() => toKobo(MAX_KOBO + 1n)).toThrow(MoneyError);
    expect(() => toKobo("99999999999999999999")).toThrow(MoneyError);
  });
});

describe("parseNaira", () => {
  it.each([
    ["600,000", 60_000_000n],
    ["600000", 60_000_000n],
    ["₦600,000.00", 60_000_000n],
    ["NGN 1,250.5", 125_050n],
    ["  ₦ 100,000  ", 10_000_000n],
    ["0.01", 1n],
    ["0", 0n],
    ["1,234,567.89", 123_456_789n],
  ])("reads %s as %s kobo", (input, expected) => {
    expect(parseNaira(input)).toBe(expected);
  });

  it("is exact where float maths is not", () => {
    // 0.29 * 100 and 19.99 * 100 are 28.999... and 1998.999... in floats.
    expect(parseNaira("0.29")).toBe(29n);
    expect(parseNaira("19.99")).toBe(1_999n);
    expect(parseNaira("1.15")).toBe(115n);
  });

  it.each(["", "abc", "-5", "1.234", "1.005", ".5", "5.", "1,23,4", "12,34", "0,500", "1 000", "₦-5", "5e2", "NaN"])(
    "rejects %j",
    (input) => {
      expect(() => parseNaira(input)).toThrow(MoneyError);
    },
  );
});

describe("formatNaira", () => {
  it.each([
    [60_000_000n, "₦600,000.00"],
    [1n, "₦0.01"],
    [0n, "₦0.00"],
    [99n, "₦0.99"],
    [100n, "₦1.00"],
    [123_456_789n, "₦1,234,567.89"],
    [-10_000_000n, "-₦100,000.00"],
    [123_456_789_012_345_678n, "₦1,234,567,890,123,456.78"],
  ])("formats %s kobo as %s", (amount, expected) => {
    expect(formatNaira(amount)).toBe(expected);
  });

  it("adds a plus sign for inflows when asked, but never to zero", () => {
    expect(formatNaira(5_000n, { sign: "always" })).toBe("+₦50.00");
    expect(formatNaira(-5_000n, { sign: "always" })).toBe("-₦50.00");
    expect(formatNaira(0n, { sign: "always" })).toBe("₦0.00");
  });

  it("can hide .00 on whole naira but never rounds kobo away", () => {
    expect(formatNaira(60_000_000n, { kobo: "auto" })).toBe("₦600,000");
    expect(formatNaira(60_000_050n, { kobo: "auto" })).toBe("₦600,000.50");
    expect(formatNaira(1n, { kobo: "auto" })).toBe("₦0.01");
  });

  it("round-trips with parseNaira", () => {
    for (const text of ["₦0.01", "₦600,000.00", "₦1,234,567.89", "₦50.50"]) {
      expect(formatNaira(parseNaira(text))).toBe(text);
    }
  });

  it("refuses a number, which could be a float", () => {
    expect(() => formatNaira(600 as unknown as bigint)).toThrow(MoneyError);
  });
});

describe("percentOf", () => {
  it("takes 10% of the brief's ₦600,000 salary as exactly ₦60,000", () => {
    expect(percentOf(parseNaira("600,000"), parsePercent("10"))).toBe(parseNaira("60,000"));
  });

  it("rounds down to the whole kobo", () => {
    expect(percentOf(100n, 3_333n)).toBe(33n); // 33.33 kobo
    expect(percentOf(99n, 1n)).toBe(0n); // 0.0099 kobo
    expect(percentOf(1_999n, 5_000n)).toBe(999n); // 999.5 kobo
    expect(percentOf(60_000_000n, 1_250)).toBe(7_500_000n); // 12.5% of ₦600,000
  });

  it("returns the whole base at 100% and nothing at 0%", () => {
    expect(percentOf(60_000_000n, 10_000n)).toBe(60_000_000n);
    expect(percentOf(60_000_000n, 0n)).toBe(0n);
  });

  it("never over-allocates, even when shares add up to 100%", () => {
    // Deterministic pseudo-random cases, so a failure is reproducible.
    let seed = 42n;
    const next = (max: bigint) => {
      seed = (seed * 6_364_136_223_846_793_005n + 1_442_695_040_888_963_407n) % 2n ** 64n;
      return seed % max;
    };
    for (let i = 0; i < 2_000; i++) {
      const base = next(10_000_000_000n) + 1n;
      const first = next(10_001n);
      const second = 10_000n - first;
      const a = percentOf(base, first);
      const b = percentOf(base, second);
      // Each share is the floor of its exact value...
      expect(a * 10_000n <= base * first).toBe(true);
      expect((a + 1n) * 10_000n > base * first).toBe(true);
      // ...so the shares together never exceed the base, and at most 1 kobo is left over.
      expect(a + b <= base).toBe(true);
      expect(base - (a + b) <= 1n).toBe(true);
    }
  });

  it("rejects invalid inputs", () => {
    expect(() => percentOf(-1n, 1_000n)).toThrow(MoneyError);
    expect(() => percentOf(100n, 10_001n)).toThrow(MoneyError);
    expect(() => percentOf(100n, -1n)).toThrow(MoneyError);
    expect(() => percentOf(100n, 12.5)).toThrow(MoneyError);
    expect(() => percentOf(100 as unknown as bigint, 1_000n)).toThrow(MoneyError);
  });
});

describe("parsePercent and formatPercent", () => {
  it.each([
    ["10", 1_000n, "10%"],
    ["12.5", 1_250n, "12.5%"],
    ["12.5%", 1_250n, "12.5%"],
    ["0.01", 1n, "0.01%"],
    ["100", 10_000n, "100%"],
    ["0", 0n, "0%"],
    ["33.33", 3_333n, "33.33%"],
  ])("reads %s as %s bps and shows it as %s", (input, bps, shown) => {
    expect(parsePercent(input)).toBe(bps);
    expect(formatPercent(bps)).toBe(shown);
  });

  it.each(["", "abc", "-5", "100.01", "101", "12.345", ".5", "1000"])("rejects %j", (input) => {
    expect(() => parsePercent(input)).toThrow(MoneyError);
  });
});

describe("sumKobo", () => {
  it("adds the brief's fixed amounts exactly", () => {
    const amounts = ["100,000", "50,000", "200,000"].map(parseNaira);
    expect(sumKobo(amounts)).toBe(parseNaira("350,000"));
    expect(sumKobo([])).toBe(0n);
  });

  it("throws on overflow and on non-bigint values", () => {
    expect(() => sumKobo([MAX_KOBO, 1n])).toThrow(MoneyError);
    expect(() => sumKobo([1n, 2 as unknown as bigint])).toThrow(MoneyError);
  });
});
