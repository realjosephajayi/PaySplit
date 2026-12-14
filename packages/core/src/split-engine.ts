/**
 * The split engine: a pure function from (salary, available funds, rules) to a
 * plan of allocations. It reads no clock, database or provider, so the same
 * input always gives the same plan.
 *
 * PRD rules it enforces:
 * - FR-14, §9.2: one rule per destination; only active rules run (FR-18).
 * - FR-15: priority 1 to 10, ascending; ties go to the earlier-created rule.
 *   Percentages are taken from the ORIGINAL confirmed salary, and that base
 *   never shrinks as higher-priority rules execute.
 * - FR-19: each rule is checked against the funds left after earlier
 *   allocations. A rule is funded in full or skipped as "Skipped — Insufficient
 *   Funds" with its requested and available amounts; there is no partial
 *   payment. Later rules are still evaluated. The remainder stays in the salary
 *   account.
 * - Rounding: a percentage share rounds DOWN to the kobo (see `percentOf`), so
 *   the total allocated can never exceed the funds available.
 */
import { BPS_PER_WHOLE, MoneyError, percentOf, sumKobo, type Kobo } from "./money";

export const MIN_PRIORITY = 1;
export const MAX_PRIORITY = 10;

export type DestinationType = "wallet" | "beneficiary";
export type RuleStatus = "draft" | "active" | "paused";

/** Fixed amount in kobo, or a percentage in basis points (1% = 100 bps). */
export type RuleAllocation =
  | { method: "fixed"; amountKobo: Kobo }
  | { method: "percentage"; basisPoints: number };

export interface SplitRule {
  id: string;
  name: string;
  destinationType: DestinationType;
  destinationId: string;
  allocation: RuleAllocation;
  /** 1 (runs first) to 10 (runs last). */
  priority: number;
  /** Breaks priority ties: the earlier-created rule runs first. */
  createdAt: Date;
  status: RuleStatus;
}

export type SkipReason = "insufficient_funds" | "zero_amount";

/** Display labels. "Skipped — Insufficient Funds" is the PRD's wording (FR-19). */
export const SKIP_REASON_LABEL: Record<SkipReason, string> = {
  insufficient_funds: "Skipped — Insufficient Funds",
  zero_amount: "Skipped — Amount Rounds to Zero",
};

export interface PlannedAllocation {
  /** 1-based execution order. */
  position: number;
  ruleId: string;
  ruleName: string;
  destinationType: DestinationType;
  destinationId: string;
  allocation: RuleAllocation;
  priority: number;
  /** What the rule asks for: the fixed amount, or its share of the original salary. */
  requestedKobo: Kobo;
  /** Funds left when this rule's turn came. */
  availableKobo: Kobo;
  /** Equal to `requestedKobo` when allocated, 0 when skipped. */
  allocatedKobo: Kobo;
  outcome: "allocated" | "skipped";
  skipReason: SkipReason | null;
}

export interface SplitPlan {
  /** The original confirmed salary: the base for every percentage rule. */
  baseKobo: Kobo;
  /** Funds available for distribution when the run started. */
  availableKobo: Kobo;
  allocations: PlannedAllocation[];
  totalAllocatedKobo: Kobo;
  totalToWalletsKobo: Kobo;
  totalToBeneficiariesKobo: Kobo;
  /** availableKobo - totalAllocatedKobo. Stays in the salary account (FR-19). */
  remainderKobo: Kobo;
}

export interface PlanSplitInput {
  /** The original confirmed salary payment amount. */
  salaryKobo: Kobo;
  /**
   * Funds available and not already allocated or committed to a pending
   * transfer. Defaults to `salaryKobo` (the automatic run on a new payment).
   */
  availableKobo?: Kobo;
  rules: readonly SplitRule[];
}

export class SplitRuleError extends Error {
  override name = "SplitRuleError";
}

/** Validates one rule's fields. Throws `SplitRuleError` with a readable message. */
export function assertValidRule(rule: SplitRule): void {
  if (!rule.id) throw new SplitRuleError("A rule needs an id.");
  if (!rule.destinationId) throw new SplitRuleError(`Rule ${rule.id} has no destination.`);
  if (!Number.isInteger(rule.priority) || rule.priority < MIN_PRIORITY || rule.priority > MAX_PRIORITY) {
    throw new SplitRuleError(`Rule ${rule.id}: priority must be a whole number from 1 to 10.`);
  }
  if (!(rule.createdAt instanceof Date) || Number.isNaN(rule.createdAt.getTime())) {
    throw new SplitRuleError(`Rule ${rule.id}: createdAt must be a valid date.`);
  }
  const { allocation } = rule;
  if (allocation.method === "fixed") {
    if (typeof allocation.amountKobo !== "bigint" || allocation.amountKobo <= 0n) {
      throw new SplitRuleError(`Rule ${rule.id}: a fixed amount must be more than 0 kobo.`);
    }
  } else if (allocation.method === "percentage") {
    const bps = allocation.basisPoints;
    if (!Number.isInteger(bps) || bps <= 0 || BigInt(bps) > BPS_PER_WHOLE) {
      throw new SplitRuleError(`Rule ${rule.id}: a percentage must be more than 0% and at most 100%.`);
    }
  } else {
    throw new SplitRuleError(`Rule ${(rule as SplitRule).id}: unknown allocation method.`);
  }
}

/**
 * Execution order: priority ascending, then earlier `createdAt`, then rule id
 * so the order is total and deterministic even for identical timestamps.
 */
export function compareRules(a: SplitRule, b: SplitRule): number {
  if (a.priority !== b.priority) return a.priority - b.priority;
  const byCreated = a.createdAt.getTime() - b.createdAt.getTime();
  if (byCreated !== 0) return byCreated;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** What a rule asks for against a given salary. Percentages floor to the kobo. */
export function requestedAmount(allocation: RuleAllocation, salaryKobo: Kobo): Kobo {
  return allocation.method === "fixed" ? allocation.amountKobo : percentOf(salaryKobo, allocation.basisPoints);
}

/** Plans a split. Pure: no I/O, no clock, no mutation of its input. */
export function planSplit(input: PlanSplitInput): SplitPlan {
  const { salaryKobo, rules } = input;
  const availableKobo = input.availableKobo ?? salaryKobo;

  if (typeof salaryKobo !== "bigint" || salaryKobo <= 0n) {
    throw new MoneyError("The salary amount must be more than 0 kobo.");
  }
  if (typeof availableKobo !== "bigint" || availableKobo < 0n) {
    throw new MoneyError("Available funds cannot be negative.");
  }

  const active = rules.filter((rule) => rule.status === "active");
  const seenIds = new Set<string>();
  const seenDestinations = new Set<string>();
  for (const rule of active) {
    assertValidRule(rule);
    if (seenIds.has(rule.id)) throw new SplitRuleError(`Rule ${rule.id} appears twice.`);
    seenIds.add(rule.id);
    const destinationKey = `${rule.destinationType}:${rule.destinationId}`;
    if (seenDestinations.has(destinationKey)) {
      throw new SplitRuleError(`More than one active rule targets ${destinationKey}. Each destination can have one rule.`);
    }
    seenDestinations.add(destinationKey);
  }

  let remaining = availableKobo;
  const allocations: PlannedAllocation[] = [...active].sort(compareRules).map((rule, index) => {
    const requestedKobo = requestedAmount(rule.allocation, salaryKobo);
    const availableNow = remaining;
    let skipReason: SkipReason | null = null;
    if (requestedKobo === 0n) skipReason = "zero_amount";
    else if (requestedKobo > availableNow) skipReason = "insufficient_funds";

    if (skipReason === null) remaining -= requestedKobo;

    return {
      position: index + 1,
      ruleId: rule.id,
      ruleName: rule.name,
      destinationType: rule.destinationType,
      destinationId: rule.destinationId,
      allocation: rule.allocation,
      priority: rule.priority,
      requestedKobo,
      availableKobo: availableNow,
      allocatedKobo: skipReason === null ? requestedKobo : 0n,
      outcome: skipReason === null ? "allocated" : "skipped",
      skipReason,
    };
  });

  const allocatedTo = (type: DestinationType) =>
    sumKobo(allocations.filter((a) => a.destinationType === type).map((a) => a.allocatedKobo));
  const totalToWalletsKobo = allocatedTo("wallet");
  const totalToBeneficiariesKobo = allocatedTo("beneficiary");
  const totalAllocatedKobo = totalToWalletsKobo + totalToBeneficiariesKobo;
  const remainderKobo = availableKobo - totalAllocatedKobo;

  // Invariants. If either ever fails, the engine is wrong: stop rather than move money.
  if (remainderKobo < 0n || remainderKobo !== remaining) {
    throw new Error("Split engine invariant broken: allocations exceed available funds.");
  }

  return {
    baseKobo: salaryKobo,
    availableKobo,
    allocations,
    totalAllocatedKobo,
    totalToWalletsKobo,
    totalToBeneficiariesKobo,
    remainderKobo,
  };
}

export interface RuleSetSummary {
  /** Sum of active percentage rules, in basis points. */
  totalPercentBps: number;
  /** Sum of active fixed rules. */
  totalFixedKobo: Kobo;
  /** True when active percentage rules alone add up to more than 100%. */
  percentExceedsWhole: boolean;
}

/**
 * Summarises a user's active rules, so the rule builder can warn (or refuse
 * activation) when percentages add up to more than 100%. Fixed amounts are
 * reported but not judged: the salary is unknown until it arrives, and the
 * engine skips what does not fit.
 */
export function summarizeRuleSet(rules: readonly SplitRule[]): RuleSetSummary {
  let totalPercentBps = 0;
  const fixed: Kobo[] = [];
  for (const rule of rules) {
    if (rule.status !== "active") continue;
    if (rule.allocation.method === "percentage") totalPercentBps += rule.allocation.basisPoints;
    else fixed.push(rule.allocation.amountKobo);
  }
  return {
    totalPercentBps,
    totalFixedKobo: sumKobo(fixed),
    percentExceedsWhole: BigInt(totalPercentBps) > BPS_PER_WHOLE,
  };
}

/**
 * Decision (13 Dec 2026, confirmed by the project owner): a percentage rule
 * cannot be activated or resumed if the user's active percentage rules would
 * then add up to more than 100%, because they could never all be funded.
 * Fixed amounts are not checked here: the salary is unknown until it arrives,
 * and the engine skips what does not fit (FR-19).
 *
 * `activeRules` is the user's current rules; the candidate is counted once
 * even if it is already in the list (an edit of an active rule).
 */
export function assertCanActivate(candidate: SplitRule, activeRules: readonly SplitRule[]): void {
  assertValidRule(candidate);
  if (candidate.allocation.method !== "percentage") return;
  const others = activeRules.filter((rule) => rule.id !== candidate.id);
  const { totalPercentBps } = summarizeRuleSet(others);
  const total = BigInt(totalPercentBps + candidate.allocation.basisPoints);
  if (total > BPS_PER_WHOLE) {
    const availableBps = Math.max(0, Number(BPS_PER_WHOLE) - totalPercentBps);
    throw new SplitRuleError(
      `Your active percentage rules would add up to more than 100%. At most ${availableBps / 100}% is left for this rule.`,
    );
  }
}

/** Status of one allocation once its money movement is attempted. */
export type AllocationStatus = "successful" | "pending" | "failed" | "skipped";
/** Overall status of a split execution (FR-19). */
export type ExecutionStatus = "successful" | "partially_completed" | "failed" | "pending";

/**
 * Overall execution status from its allocations, per FR-19:
 * - Pending while any allocation awaits confirmation.
 * - Successful when every allocation succeeded.
 * - Partially Completed when at least one succeeded and another was skipped or failed.
 * - Failed when none succeeded (including a run with nothing to allocate).
 */
export function executionStatus(statuses: readonly AllocationStatus[]): ExecutionStatus {
  if (statuses.includes("pending")) return "pending";
  const succeeded = statuses.filter((s) => s === "successful").length;
  if (succeeded === 0) return "failed";
  return succeeded === statuses.length ? "successful" : "partially_completed";
}
