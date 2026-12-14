import { describe, expect, it } from "vitest";
import {
  balanceOf,
  balancesFromJournals,
  createJournal,
  InMemoryLedger,
  LedgerError,
  ledgerAccounts,
  salaryReceivedJournal,
  transferFailedJournal,
  transferInitiatedJournal,
  transferReversedJournal,
  transferSettledJournal,
  walletAllocationJournal,
  type Journal,
} from "./ledger";
import { parseNaira } from "./money";
import { planSplit, type SplitRule } from "./split-engine";

const USER = "8f0c2a4e-2d7e-4c1b-9a51-0d7c3c1f9a10";
const PROVIDER = "paystack";
const salary = ledgerAccounts.salary(USER);
const clearing = ledgerAccounts.transferClearing(USER);
const settlement = ledgerAccounts.providerSettlement(PROVIDER);

function unbalanced(): Journal {
  return {
    reference: "salary_received:paystack:bad",
    kind: "salary_received",
    description: "Broken",
    userId: USER,
    links: {},
    postings: [
      { account: settlement, direction: "debit", amountKobo: 100n },
      { account: salary, direction: "credit", amountKobo: 99n },
    ],
  };
}

describe("createJournal", () => {
  it("accepts a balanced journal and freezes it", () => {
    const journal = salaryReceivedJournal({
      userId: USER,
      provider: PROVIDER,
      providerReference: "T685312322670591",
      salaryPaymentId: "sp-1",
      amountKobo: parseNaira("600,000"),
    });
    expect(journal.reference).toBe("salary_received:paystack:T685312322670591");
    expect(Object.isFrozen(journal)).toBe(true);
    expect(Object.isFrozen(journal.postings)).toBe(true);
    expect(Object.isFrozen(journal.postings[0])).toBe(true);
    expect(() => {
      (journal.postings[0] as { amountKobo: bigint }).amountKobo = 1n;
    }).toThrow(TypeError);
  });

  it("rejects a journal whose debits and credits differ", () => {
    expect(() => createJournal(unbalanced())).toThrow(/does not balance/);
  });

  it("rejects zero, negative and single-sided postings", () => {
    const base = unbalanced();
    expect(() =>
      createJournal({ ...base, postings: [{ account: settlement, direction: "debit", amountKobo: 0n }, { account: salary, direction: "credit", amountKobo: 0n }] }),
    ).toThrow(LedgerError);
    expect(() =>
      createJournal({ ...base, postings: [{ account: settlement, direction: "debit", amountKobo: -5n }, { account: salary, direction: "credit", amountKobo: -5n }] }),
    ).toThrow(LedgerError);
    expect(() => createJournal({ ...base, postings: [{ account: settlement, direction: "debit", amountKobo: 5n }] })).toThrow(/two postings/);
  });

  it("rejects a malformed reference", () => {
    expect(() => createJournal({ ...unbalanced(), reference: "no spaces allowed" })).toThrow(/reference/);
  });
});

describe("balanceOf", () => {
  it("signs balances by the account's normal side", () => {
    const postings = [
      { direction: "debit", amountKobo: 500n },
      { direction: "credit", amountKobo: 200n },
    ] as const;
    expect(balanceOf("asset", postings)).toBe(300n);
    expect(balanceOf("liability", postings)).toBe(-300n);
  });
});

describe("InMemoryLedger", () => {
  it("rejects a second journal with the same reference (a replayed webhook)", () => {
    const ledger = new InMemoryLedger();
    const input = { userId: USER, provider: PROVIDER, providerReference: "T1", salaryPaymentId: "sp-1", amountKobo: 100n };
    ledger.post(salaryReceivedJournal(input));
    expect(() => ledger.post(salaryReceivedJournal(input))).toThrow(/already exists/);
    expect(ledger.balance(salary)).toBe(100n);
  });

  it("never stores an unbalanced journal", () => {
    const ledger = new InMemoryLedger();
    expect(() => ledger.post(unbalanced())).toThrow(LedgerError);
    expect(ledger.journals).toHaveLength(0);
  });

  it("does not let callers edit history through the journals list", () => {
    const ledger = new InMemoryLedger();
    ledger.post(salaryReceivedJournal({ userId: USER, provider: PROVIDER, providerReference: "T1", salaryPaymentId: "sp-1", amountKobo: 100n }));
    const copy = ledger.journals as Journal[];
    copy.pop();
    expect(ledger.journals).toHaveLength(1);
  });
});

describe("ledger: a full ₦600,000 pay cycle", () => {
  // The brief's example: save 200,000, 100,000 to mother, 50,000 to brother, 10% to investments.
  const createdAt = new Date("2026-12-01T09:00:00Z");
  const rules: SplitRule[] = [
    { id: "r-save", name: "Savings", destinationType: "wallet", destinationId: "w-save", allocation: { method: "fixed", amountKobo: parseNaira("200,000") }, priority: 1, createdAt, status: "active" },
    { id: "r-mum", name: "Mother", destinationType: "beneficiary", destinationId: "b-mum", allocation: { method: "fixed", amountKobo: parseNaira("100,000") }, priority: 2, createdAt, status: "active" },
    { id: "r-bro", name: "Brother", destinationType: "beneficiary", destinationId: "b-bro", allocation: { method: "fixed", amountKobo: parseNaira("50,000") }, priority: 3, createdAt, status: "active" },
    { id: "r-inv", name: "Investments", destinationType: "wallet", destinationId: "w-inv", allocation: { method: "percentage", basisPoints: 1_000 }, priority: 4, createdAt, status: "active" },
  ];

  const ledger = new InMemoryLedger();
  const amount = parseNaira("600,000");
  ledger.post(salaryReceivedJournal({ userId: USER, provider: PROVIDER, providerReference: "T600K", salaryPaymentId: "sp-600k", amountKobo: amount }));

  const plan = planSplit({ salaryKobo: amount, availableKobo: ledger.balance(salary), rules });
  for (const allocation of plan.allocations) {
    if (allocation.outcome !== "allocated") continue;
    const allocationId = `alloc-${allocation.ruleId}`;
    if (allocation.destinationType === "wallet") {
      ledger.post(walletAllocationJournal({ userId: USER, walletId: allocation.destinationId, splitExecutionId: "run-1", splitAllocationId: allocationId, amountKobo: allocation.allocatedKobo }));
    } else {
      ledger.post(transferInitiatedJournal({ userId: USER, transferId: `tr-${allocation.ruleId}`, splitAllocationId: allocationId, amountKobo: allocation.allocatedKobo }));
    }
  }

  it("moves wallet allocations at once and holds transfers in clearing while pending", () => {
    expect(ledger.balance(ledgerAccounts.wallet(USER, "w-save"))).toBe(parseNaira("200,000"));
    expect(ledger.balance(ledgerAccounts.wallet(USER, "w-inv"))).toBe(parseNaira("60,000"));
    expect(ledger.balance(clearing)).toBe(parseNaira("150,000"));
    // Pending transfers are not available to split again.
    expect(ledger.balance(salary)).toBe(parseNaira("190,000"));
    expect(ledger.balance(settlement)).toBe(amount);
  });

  it("settles one transfer and returns a failed one to the salary account with a new entry", () => {
    ledger.post(transferSettledJournal({ userId: USER, transferId: "tr-r-mum", provider: PROVIDER, amountKobo: parseNaira("100,000") }));
    ledger.post(transferFailedJournal({ userId: USER, transferId: "tr-r-bro", amountKobo: parseNaira("50,000") }));

    expect(ledger.balance(clearing)).toBe(0n);
    expect(ledger.balance(salary)).toBe(parseNaira("240,000"));
    expect(ledger.balance(settlement)).toBe(parseNaira("500,000"));
    // History is kept: the failed transfer still shows its initiation and its return.
    expect(ledger.journals.filter((j) => j.links.transferId === "tr-r-bro").map((j) => j.kind)).toEqual([
      "transfer_initiated",
      "transfer_failed",
    ]);
  });

  it("returns a reversed transfer to the salary account", () => {
    ledger.post(transferReversedJournal({ userId: USER, transferId: "tr-r-mum", provider: PROVIDER, amountKobo: parseNaira("100,000") }));
    expect(ledger.balance(salary)).toBe(parseNaira("340,000"));
    expect(ledger.balance(settlement)).toBe(parseNaira("600,000"));
  });

  it("creates and loses no money: debits equal credits, and cash held equals what users are owed", () => {
    const { debits, credits } = ledger.trialBalance();
    expect(debits).toBe(credits);

    const balances = balancesFromJournals(ledger.journals);
    const owedToUser = [...balances.entries()]
      .filter(([code]) => code !== settlement.code)
      .reduce((sum, [, balance]) => sum + balance, 0n);
    expect(balances.get(settlement.code)).toBe(owedToUser);
  });

  it("derives every balance from the journals alone", () => {
    const derived = balancesFromJournals(ledger.journals);
    expect(derived.get(salary.code)).toBe(ledger.balance(salary));
    expect(derived.get(clearing.code)).toBe(0n);
    expect(derived.get(ledgerAccounts.wallet(USER, "w-save").code)).toBe(parseNaira("200,000"));
  });
});
