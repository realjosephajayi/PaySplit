import { describe, expect, it } from "vitest";
import { parseNaira, type Kobo } from "./money";
import {
  assertCanActivate,
  executionStatus,
  planSplit,
  SKIP_REASON_LABEL,
  SplitRuleError,
  summarizeRuleSet,
  type DestinationType,
  type SplitPlan,
  type SplitRule,
} from "./split-engine";

const naira = (value: string): Kobo => parseNaira(value);

let sequence = 0;
function rule(
  name: string,
  allocation: { fixed: string } | { percent: number },
  priority: number,
  options: { createdAt?: string; destinationType?: DestinationType; status?: SplitRule["status"]; id?: string } = {},
): SplitRule {
  sequence += 1;
  return {
    id: options.id ?? `rule-${name.toLowerCase().replaceAll(" ", "-")}`,
    name,
    destinationType: options.destinationType ?? "wallet",
    destinationId: `dest-${name.toLowerCase().replaceAll(" ", "-")}`,
    allocation:
      "fixed" in allocation
        ? { method: "fixed", amountKobo: naira(allocation.fixed) }
        : { method: "percentage", basisPoints: Math.round(allocation.percent * 100) },
    priority,
    createdAt: new Date(options.createdAt ?? `2026-12-01T09:00:${String(sequence % 60).padStart(2, "0")}Z`),
    status: options.status ?? "active",
  };
}

/** Checks the invariants every plan must keep, whatever the input. */
function expectSound(plan: SplitPlan) {
  const allocated = plan.allocations.reduce((sum, a) => sum + a.allocatedKobo, 0n);
  expect(plan.totalAllocatedKobo).toBe(allocated);
  expect(plan.totalToWalletsKobo + plan.totalToBeneficiariesKobo).toBe(allocated);
  expect(plan.totalAllocatedKobo).toBeLessThanOrEqual(plan.availableKobo);
  expect(plan.remainderKobo).toBe(plan.availableKobo - plan.totalAllocatedKobo);
  expect(plan.remainderKobo).toBeGreaterThanOrEqual(0n);
  for (const a of plan.allocations) {
    if (a.outcome === "allocated") {
      expect(a.allocatedKobo).toBe(a.requestedKobo);
      expect(a.requestedKobo).toBeLessThanOrEqual(a.availableKobo);
    } else {
      expect(a.allocatedKobo).toBe(0n);
    }
  }
}

describe("planSplit: the brief's ₦600,000 example", () => {
  // "A user earns 600,000 a month. 10% to one destination, 100,000 to their
  // mother, 50,000 to their brother, save 200,000."
  const rules = [
    rule("Savings", { fixed: "200,000" }, 1),
    rule("Mother", { fixed: "100,000" }, 2, { destinationType: "beneficiary" }),
    rule("Brother", { fixed: "50,000" }, 3, { destinationType: "beneficiary" }),
    rule("Investments", { percent: 10 }, 4),
  ];
  const plan = planSplit({ salaryKobo: naira("600,000"), rules });

  it("funds every rule in priority order", () => {
    expect(plan.allocations.map((a) => [a.ruleName, a.outcome, a.allocatedKobo])).toEqual([
      ["Savings", "allocated", naira("200,000")],
      ["Mother", "allocated", naira("100,000")],
      ["Brother", "allocated", naira("50,000")],
      ["Investments", "allocated", naira("60,000")],
    ]);
  });

  it("totals ₦410,000 and leaves ₦190,000 in the salary account", () => {
    expect(plan.totalAllocatedKobo).toBe(naira("410,000"));
    expect(plan.totalToWalletsKobo).toBe(naira("260,000"));
    expect(plan.totalToBeneficiariesKobo).toBe(naira("150,000"));
    expect(plan.remainderKobo).toBe(naira("190,000"));
    expectSound(plan);
  });

  it("records the funds available when each rule ran", () => {
    expect(plan.allocations.map((a) => a.availableKobo)).toEqual([
      naira("600,000"),
      naira("400,000"),
      naira("300,000"),
      naira("250,000"),
    ]);
  });

  it("takes the 10% from the original salary even when it runs last (FR-15)", () => {
    // 10% of 600,000, not 10% of the 250,000 left when it ran.
    expect(plan.allocations[3]?.requestedKobo).toBe(naira("60,000"));
  });

  it("is pure: the same input gives the same plan and the input is not changed", () => {
    const snapshot = rules.map((r) => ({ ...r, allocation: { ...r.allocation }, createdAt: new Date(r.createdAt) }));
    expect(planSplit({ salaryKobo: naira("600,000"), rules })).toEqual(plan);
    expect(rules).toEqual(snapshot);
  });
});

describe("planSplit: insufficient funds (FR-19)", () => {
  const rules = [
    rule("Rent", { fixed: "450,000" }, 1),
    rule("Mother", { fixed: "100,000" }, 2, { destinationType: "beneficiary" }),
    rule("Car fund", { fixed: "100,000" }, 3),
    rule("Data", { fixed: "30,000" }, 4),
  ];
  const plan = planSplit({ salaryKobo: naira("600,000"), rules });
  const carFund = plan.allocations.find((a) => a.ruleName === "Car fund");

  it("skips a rule it cannot fund in full, with no partial payment", () => {
    expect(carFund).toMatchObject({
      outcome: "skipped",
      skipReason: "insufficient_funds",
      requestedKobo: naira("100,000"),
      availableKobo: naira("50,000"),
      allocatedKobo: 0n,
    });
    expect(SKIP_REASON_LABEL.insufficient_funds).toBe("Skipped — Insufficient Funds");
  });

  it("keeps evaluating later rules against what is left", () => {
    expect(plan.allocations.find((a) => a.ruleName === "Data")).toMatchObject({
      outcome: "allocated",
      allocatedKobo: naira("30,000"),
      availableKobo: naira("50,000"),
    });
    expect(plan.totalAllocatedKobo).toBe(naira("580,000"));
    expect(plan.remainderKobo).toBe(naira("20,000"));
    expectSound(plan);
  });

  it("applies the same check to a percentage rule when its turn comes", () => {
    const tight = planSplit({
      salaryKobo: naira("100,000"),
      rules: [rule("Rent", { fixed: "95,000" }, 1), rule("Tithe", { percent: 10 }, 2)],
    });
    expect(tight.allocations[1]).toMatchObject({
      outcome: "skipped",
      requestedKobo: naira("10,000"),
      availableKobo: naira("5,000"),
    });
    expectSound(tight);
  });

  it("plans a Run Now against unallocated funds, still using the original salary for percentages", () => {
    const runNow = planSplit({
      salaryKobo: naira("600,000"),
      availableKobo: naira("100,000"),
      rules: [rule("Tithe", { percent: 10 }, 1), rule("Gym", { fixed: "50,000" }, 2)],
    });
    expect(runNow.allocations.map((a) => [a.outcome, a.requestedKobo])).toEqual([
      ["allocated", naira("60,000")],
      ["skipped", naira("50,000")],
    ]);
    expect(runNow.remainderKobo).toBe(naira("40,000"));
    expectSound(runNow);
  });
});

describe("planSplit: priority order and ties (FR-15)", () => {
  it("runs priority 1 first, whatever order the rules arrive in", () => {
    const plan = planSplit({
      salaryKobo: naira("1,000"),
      rules: [rule("Low", { fixed: "10" }, 9), rule("High", { fixed: "10" }, 1), rule("Mid", { fixed: "10" }, 5)],
    });
    expect(plan.allocations.map((a) => a.ruleName)).toEqual(["High", "Mid", "Low"]);
    expect(plan.allocations.map((a) => a.position)).toEqual([1, 2, 3]);
  });

  it("gives a tie to the earlier-created rule", () => {
    const newer = rule("Newer", { fixed: "70,000" }, 3, { createdAt: "2026-12-05T10:00:00Z" });
    const older = rule("Older", { fixed: "70,000" }, 3, { createdAt: "2026-12-01T10:00:00Z" });
    // Only one of the two fits, so the tie-break decides who gets paid.
    const plan = planSplit({ salaryKobo: naira("100,000"), rules: [newer, older] });
    expect(plan.allocations.map((a) => [a.ruleName, a.outcome])).toEqual([
      ["Older", "allocated"],
      ["Newer", "skipped"],
    ]);
    expectSound(plan);
  });

  it("breaks an exact timestamp tie by rule id, so the order is always the same", () => {
    const at = "2026-12-01T10:00:00Z";
    const b = rule("B", { fixed: "10" }, 2, { createdAt: at, id: "b" });
    const a = rule("A", { fixed: "10" }, 2, { createdAt: at, id: "a" });
    const forward = planSplit({ salaryKobo: naira("100"), rules: [a, b] });
    const backward = planSplit({ salaryKobo: naira("100"), rules: [b, a] });
    expect(forward.allocations.map((x) => x.ruleId)).toEqual(["a", "b"]);
    expect(backward).toEqual(forward);
  });

  it("ignores draft and paused rules", () => {
    const plan = planSplit({
      salaryKobo: naira("1,000"),
      rules: [
        rule("Active", { fixed: "100" }, 1),
        rule("Draft", { fixed: "100" }, 1, { status: "draft" }),
        rule("Paused", { fixed: "100" }, 1, { status: "paused" }),
      ],
    });
    expect(plan.allocations.map((a) => a.ruleName)).toEqual(["Active"]);
  });
});

describe("planSplit: rounding", () => {
  it("rounds each percentage share down to the kobo", () => {
    // 33.33% of ₦1,000.01 (100,001 kobo) is 33,330.3333 kobo, so 33,330 kobo.
    const plan = planSplit({
      salaryKobo: naira("1,000.01"),
      rules: [rule("A", { percent: 33.33 }, 1), rule("B", { percent: 33.33 }, 2), rule("C", { percent: 33.34 }, 3)],
    });
    expect(plan.allocations.map((a) => a.allocatedKobo)).toEqual([33_330n, 33_330n, 33_340n]);
    // 100% of the salary in rules, yet the leftover kobo stays put instead of being invented or lost.
    expect(plan.totalAllocatedKobo).toBe(100_000n);
    expect(plan.remainderKobo).toBe(1n);
    expectSound(plan);
  });

  it("never allocates more than the salary when percentages add up to exactly 100%", () => {
    for (let salary = 1n; salary <= 2_000n; salary += 1n) {
      const plan = planSplit({
        salaryKobo: salary,
        rules: [rule("X", { percent: 33.33 }, 1), rule("Y", { percent: 33.33 }, 1), rule("Z", { percent: 33.34 }, 1)],
      });
      expectSound(plan);
    }
  });

  it("skips a share that rounds to zero instead of creating a ₦0 movement", () => {
    const plan = planSplit({ salaryKobo: 50n, rules: [rule("Tiny", { percent: 1 }, 1)] });
    expect(plan.allocations[0]).toMatchObject({ outcome: "skipped", skipReason: "zero_amount", requestedKobo: 0n });
    expect(plan.remainderKobo).toBe(50n);
  });
});

describe("planSplit: rules adding up to more than 100%", () => {
  it("funds rules in order until the money runs out and skips the rest", () => {
    const plan = planSplit({
      salaryKobo: naira("600,000"),
      rules: [rule("Savings", { percent: 60 }, 1), rule("Rent", { percent: 50 }, 2), rule("Phone", { percent: 5 }, 3)],
    });
    expect(plan.allocations.map((a) => [a.ruleName, a.outcome, a.requestedKobo, a.availableKobo])).toEqual([
      ["Savings", "allocated", naira("360,000"), naira("600,000")],
      ["Rent", "skipped", naira("300,000"), naira("240,000")],
      ["Phone", "allocated", naira("30,000"), naira("240,000")],
    ]);
    expect(plan.totalAllocatedKobo).toBe(naira("390,000"));
    expect(plan.remainderKobo).toBe(naira("210,000"));
    expectSound(plan);
  });

  it("does the same when fixed and percentage rules together exceed the salary", () => {
    const plan = planSplit({
      salaryKobo: naira("600,000"),
      rules: [rule("Rent", { fixed: "500,000" }, 1), rule("Savings", { percent: 20 }, 2)],
    });
    expect(plan.allocations[1]).toMatchObject({ outcome: "skipped", requestedKobo: naira("120,000"), availableKobo: naira("100,000") });
    expectSound(plan);
  });

  it("flags percentage rules over 100% so the rule builder can refuse them", () => {
    const summary = summarizeRuleSet([
      rule("Savings", { percent: 60 }, 1),
      rule("Rent", { percent: 50 }, 2),
      rule("Old", { percent: 90 }, 3, { status: "paused" }),
      rule("Mother", { fixed: "100,000" }, 4),
    ]);
    expect(summary).toEqual({ totalPercentBps: 11_000, totalFixedKobo: naira("100,000"), percentExceedsWhole: true });
    expect(summarizeRuleSet([rule("All", { percent: 100 }, 1)]).percentExceedsWhole).toBe(false);
  });
});

describe("assertCanActivate: percentage rules cannot add up to more than 100%", () => {
  const savings = rule("Savings", { percent: 60 }, 1);
  const mother = rule("Mother", { fixed: "100,000" }, 2, { destinationType: "beneficiary" });

  it("refuses a percentage rule that would take the active total over 100%", () => {
    expect(() => assertCanActivate(rule("Rent", { percent: 50 }, 2), [savings, mother])).toThrow(/At most 40% is left/);
  });

  it("allows exactly 100%", () => {
    expect(() => assertCanActivate(rule("Rent", { percent: 40 }, 2), [savings, mother])).not.toThrow();
  });

  it("ignores paused and draft rules, which do not run", () => {
    const paused = rule("Old", { percent: 90 }, 3, { status: "paused" });
    expect(() => assertCanActivate(rule("Rent", { percent: 40 }, 2), [savings, paused])).not.toThrow();
  });

  it("counts an edited rule once, not twice", () => {
    const edited = { ...savings, allocation: { method: "percentage", basisPoints: 9_000 } } as const;
    expect(() => assertCanActivate(edited, [savings, mother])).not.toThrow();
  });

  it("refuses resuming a paused percentage rule when the others already use the room", () => {
    const paused = rule("Holiday", { percent: 50 }, 4, { status: "paused" });
    expect(() => assertCanActivate({ ...paused, status: "active" }, [savings, paused])).toThrow(SplitRuleError);
  });

  it("never blocks a fixed-amount rule: the engine skips what does not fit", () => {
    const full = rule("Everything", { percent: 100 }, 1);
    expect(() => assertCanActivate(rule("Gym", { fixed: "20,000" }, 5), [full])).not.toThrow();
  });
});

describe("planSplit: invalid input is rejected, never guessed", () => {
  const salaryKobo = naira("1,000");
  it.each([
    ["priority 0", rule("P0", { fixed: "1" }, 0)],
    ["priority 11", rule("P11", { fixed: "1" }, 11)],
    ["a fractional priority", rule("P1.5", { fixed: "1" }, 1.5)],
    ["a 0% rule", rule("Zero", { percent: 0 }, 1)],
    ["a 100.01% rule", rule("Over", { percent: 100.01 }, 1)],
  ])("rejects %s", (_label, bad) => {
    expect(() => planSplit({ salaryKobo, rules: [bad] })).toThrow(SplitRuleError);
  });

  it("rejects a fixed amount of zero", () => {
    const bad: SplitRule = { ...rule("Zero", { fixed: "1" }, 1), allocation: { method: "fixed", amountKobo: 0n } };
    expect(() => planSplit({ salaryKobo, rules: [bad] })).toThrow(SplitRuleError);
  });

  it("rejects two active rules for one destination (FR-14)", () => {
    const first = rule("First", { fixed: "1" }, 1);
    const second = { ...rule("Second", { fixed: "1" }, 2), destinationId: first.destinationId };
    expect(() => planSplit({ salaryKobo, rules: [first, second] })).toThrow(/one rule/);
  });

  it("rejects a zero or negative salary and negative available funds", () => {
    expect(() => planSplit({ salaryKobo: 0n, rules: [] })).toThrow();
    expect(() => planSplit({ salaryKobo: -1n, rules: [] })).toThrow();
    expect(() => planSplit({ salaryKobo, availableKobo: -1n, rules: [] })).toThrow();
  });
});

describe("planSplit: random rule sets never over-allocate", () => {
  // Small deterministic PRNG (mulberry32) so a failure is reproducible.
  function prng(seed: number) {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
    };
  }

  it("keeps every invariant across 2,000 random runs", () => {
    const random = prng(20261214);
    const int = (max: number) => Math.floor(random() * max);
    for (let run = 0; run < 2_000; run += 1) {
      const salaryKobo = BigInt(1 + int(100_000_000));
      const rules: SplitRule[] = Array.from({ length: int(10) }, (_, i) => ({
        id: `r${i}`,
        name: `Rule ${i}`,
        destinationType: random() < 0.5 ? "wallet" : "beneficiary",
        destinationId: `d${i}`,
        allocation:
          random() < 0.5
            ? { method: "fixed", amountKobo: BigInt(1 + int(60_000_000)) }
            : { method: "percentage", basisPoints: 1 + int(10_000) },
        priority: 1 + int(10),
        createdAt: new Date(Date.UTC(2026, 11, 1) + int(1_000) * 1_000),
        status: "active",
      }));
      const availableKobo = random() < 0.3 ? BigInt(int(Number(salaryKobo) + 1)) : salaryKobo;
      const plan = planSplit({ salaryKobo, availableKobo, rules });
      expectSound(plan);
      // Order is priority, then creation time.
      for (let i = 1; i < plan.allocations.length; i += 1) {
        const prev = plan.allocations[i - 1]!;
        const next = plan.allocations[i]!;
        expect(prev.priority).toBeLessThanOrEqual(next.priority);
      }
    }
  });
});

describe("executionStatus (FR-19)", () => {
  it.each([
    [["successful", "successful"], "successful"],
    [["successful", "skipped"], "partially_completed"],
    [["successful", "failed"], "partially_completed"],
    [["successful", "pending", "failed"], "pending"],
    [["failed", "skipped"], "failed"],
    [["skipped"], "failed"],
    [[], "failed"],
  ] as const)("%j is %s", (statuses, expected) => {
    expect(executionStatus(statuses)).toBe(expected);
  });
});
