/**
 * Double-entry ledger model (FR-27). Pure: it builds and checks journals and
 * derives balances. packages/db stores them, and Postgres triggers there
 * enforce the same rules (balanced journals, append-only rows).
 *
 * Rules:
 * - A journal is one financial movement. It has a unique reference and at
 *   least two postings, and its debits equal its credits.
 * - Every posting amount is a positive whole number of kobo.
 * - Journals are immutable. A failed or reversed movement gets a NEW journal
 *   that moves the money back; history is never edited.
 * - Balances are never stored. They are the sum of an account's postings:
 *   assets are debits minus credits, liabilities are credits minus debits.
 *
 * Accounts (all NGN):
 *   provider_settlement  asset      Cash PaySplit holds at the payment provider.
 *   user_salary          liability  What PaySplit owes the user in their salary account.
 *   user_wallet          liability  What PaySplit owes the user in one wallet.
 *   transfer_clearing    liability  User funds committed to beneficiary transfers
 *                                   awaiting the provider's final answer.
 *
 * Movements:
 *   salary_received     Dr provider_settlement  Cr user_salary
 *   wallet_allocation   Dr user_salary          Cr user_wallet
 *   transfer_initiated  Dr user_salary          Cr transfer_clearing   (pending)
 *   transfer_settled    Dr transfer_clearing    Cr provider_settlement (success)
 *   transfer_failed     Dr transfer_clearing    Cr user_salary         (failed: money back)
 *   transfer_reversed   Dr provider_settlement  Cr user_salary         (refund after success)
 *   wallet_to_salary    Dr user_wallet          Cr user_salary         (FR-11, cut for v1)
 *
 * Because pending transfers sit in transfer_clearing, the salary balance is
 * exactly the money free to allocate: committed funds cannot be split twice.
 */
import { CURRENCY, sumKobo, type Currency, type Kobo } from "./money";

export type AccountType = "asset" | "liability";
export type AccountPurpose = "provider_settlement" | "user_salary" | "user_wallet" | "transfer_clearing";

export interface LedgerAccount {
  /** Unique, stable code, for example `user:<uuid>:salary`. */
  code: string;
  type: AccountType;
  purpose: AccountPurpose;
  currency: Currency;
  userId: string | null;
  walletId: string | null;
}

export const ledgerAccounts = {
  providerSettlement(provider: string): LedgerAccount {
    return { code: `system:${provider}:settlement`, type: "asset", purpose: "provider_settlement", currency: CURRENCY, userId: null, walletId: null };
  },
  salary(userId: string): LedgerAccount {
    return { code: `user:${userId}:salary`, type: "liability", purpose: "user_salary", currency: CURRENCY, userId, walletId: null };
  },
  wallet(userId: string, walletId: string): LedgerAccount {
    return { code: `wallet:${walletId}`, type: "liability", purpose: "user_wallet", currency: CURRENCY, userId, walletId };
  },
  transferClearing(userId: string): LedgerAccount {
    return { code: `user:${userId}:transfer_clearing`, type: "liability", purpose: "transfer_clearing", currency: CURRENCY, userId, walletId: null };
  },
};

export type Direction = "debit" | "credit";

export interface Posting {
  account: LedgerAccount;
  direction: Direction;
  amountKobo: Kobo;
}

export type JournalKind =
  | "salary_received"
  | "wallet_allocation"
  | "transfer_initiated"
  | "transfer_settled"
  | "transfer_failed"
  | "transfer_reversed"
  | "wallet_to_salary";

/** Links back to the records that caused the movement (FR-28 traceability). */
export interface JournalLinks {
  salaryPaymentId?: string;
  splitExecutionId?: string;
  splitAllocationId?: string;
  transferId?: string;
}

export interface Journal {
  /** Unique per movement. Derived from the source record, so a replay collides instead of double-posting. */
  reference: string;
  kind: JournalKind;
  description: string;
  userId: string;
  links: JournalLinks;
  postings: readonly Readonly<Posting>[];
}

export class LedgerError extends Error {
  override name = "LedgerError";
}

const REFERENCE = /^[a-z_]+:[A-Za-z0-9:_.-]{1,180}$/;

/** Checks a journal and returns a frozen copy. Throws `LedgerError` if it does not balance. */
export function createJournal(journal: Journal): Readonly<Journal> {
  if (!REFERENCE.test(journal.reference)) {
    throw new LedgerError(`Invalid journal reference "${journal.reference}".`);
  }
  if (journal.postings.length < 2) {
    throw new LedgerError(`Journal ${journal.reference} needs at least two postings.`);
  }
  for (const posting of journal.postings) {
    if (typeof posting.amountKobo !== "bigint" || posting.amountKobo <= 0n) {
      throw new LedgerError(`Journal ${journal.reference}: every posting must be more than 0 kobo.`);
    }
    if (posting.account.currency !== CURRENCY) {
      throw new LedgerError(`Journal ${journal.reference}: only ${CURRENCY} is supported.`);
    }
  }
  const debits = sumKobo(journal.postings.filter((p) => p.direction === "debit").map((p) => p.amountKobo));
  const credits = sumKobo(journal.postings.filter((p) => p.direction === "credit").map((p) => p.amountKobo));
  if (debits !== credits) {
    throw new LedgerError(`Journal ${journal.reference} does not balance: debits ${debits}, credits ${credits}.`);
  }
  return Object.freeze({
    ...journal,
    links: Object.freeze({ ...journal.links }),
    postings: Object.freeze(journal.postings.map((p) => Object.freeze({ ...p, account: Object.freeze({ ...p.account }) }))),
  });
}

function transfer(
  reference: string,
  kind: JournalKind,
  description: string,
  userId: string,
  links: JournalLinks,
  debit: LedgerAccount,
  credit: LedgerAccount,
  amountKobo: Kobo,
): Readonly<Journal> {
  return createJournal({
    reference,
    kind,
    description,
    userId,
    links,
    postings: [
      { account: debit, direction: "debit", amountKobo },
      { account: credit, direction: "credit", amountKobo },
    ],
  });
}

/** Salary confirmed by the provider. Reference is the provider's payment reference, so a repeated webhook collides. */
export function salaryReceivedJournal(p: {
  userId: string;
  provider: string;
  providerReference: string;
  salaryPaymentId: string;
  amountKobo: Kobo;
}): Readonly<Journal> {
  return transfer(
    `salary_received:${p.provider}:${p.providerReference}`,
    "salary_received",
    "Salary received",
    p.userId,
    { salaryPaymentId: p.salaryPaymentId },
    ledgerAccounts.providerSettlement(p.provider),
    ledgerAccounts.salary(p.userId),
    p.amountKobo,
  );
}

/** Internal move from the salary account to a wallet, for one split allocation. */
export function walletAllocationJournal(p: {
  userId: string;
  walletId: string;
  splitExecutionId: string;
  splitAllocationId: string;
  amountKobo: Kobo;
}): Readonly<Journal> {
  return transfer(
    `wallet_allocation:${p.splitAllocationId}`,
    "wallet_allocation",
    "Split allocation to wallet",
    p.userId,
    { splitExecutionId: p.splitExecutionId, splitAllocationId: p.splitAllocationId },
    ledgerAccounts.salary(p.userId),
    ledgerAccounts.wallet(p.userId, p.walletId),
    p.amountKobo,
  );
}

interface TransferJournalInput {
  userId: string;
  transferId: string;
  amountKobo: Kobo;
  splitAllocationId?: string;
}

/** A beneficiary transfer was sent: the funds leave the salary balance and wait in clearing. */
export function transferInitiatedJournal(p: TransferJournalInput): Readonly<Journal> {
  return transfer(
    `transfer_initiated:${p.transferId}`,
    "transfer_initiated",
    "Transfer to beneficiary (pending)",
    p.userId,
    transferLinks(p),
    ledgerAccounts.salary(p.userId),
    ledgerAccounts.transferClearing(p.userId),
    p.amountKobo,
  );
}

/** The provider confirmed the transfer: the cash has left PaySplit. */
export function transferSettledJournal(p: TransferJournalInput & { provider: string }): Readonly<Journal> {
  return transfer(
    `transfer_settled:${p.transferId}`,
    "transfer_settled",
    "Transfer to beneficiary completed",
    p.userId,
    transferLinks(p),
    ledgerAccounts.transferClearing(p.userId),
    ledgerAccounts.providerSettlement(p.provider),
    p.amountKobo,
  );
}

/** The provider says the transfer failed: the funds go back to the salary account. */
export function transferFailedJournal(p: TransferJournalInput): Readonly<Journal> {
  return transfer(
    `transfer_failed:${p.transferId}`,
    "transfer_failed",
    "Transfer to beneficiary failed; funds returned",
    p.userId,
    transferLinks(p),
    ledgerAccounts.transferClearing(p.userId),
    ledgerAccounts.salary(p.userId),
    p.amountKobo,
  );
}

/** A settled transfer was reversed by the provider: the cash came back to the salary account. */
export function transferReversedJournal(p: TransferJournalInput & { provider: string }): Readonly<Journal> {
  return transfer(
    `transfer_reversed:${p.transferId}`,
    "transfer_reversed",
    "Transfer to beneficiary reversed; funds returned",
    p.userId,
    transferLinks(p),
    ledgerAccounts.providerSettlement(p.provider),
    ledgerAccounts.salary(p.userId),
    p.amountKobo,
  );
}

function transferLinks(p: TransferJournalInput): JournalLinks {
  return p.splitAllocationId ? { transferId: p.transferId, splitAllocationId: p.splitAllocationId } : { transferId: p.transferId };
}

/** Balance of one account from its postings, signed by the account's normal side. */
export function balanceOf(type: AccountType, postings: Iterable<Pick<Posting, "direction" | "amountKobo">>): Kobo {
  let debits = 0n;
  let credits = 0n;
  for (const posting of postings) {
    if (posting.direction === "debit") debits += posting.amountKobo;
    else credits += posting.amountKobo;
  }
  return type === "asset" ? debits - credits : credits - debits;
}

/** Every account's balance, derived from the journals. */
export function balancesFromJournals(journals: Iterable<Journal>): Map<string, Kobo> {
  const byAccount = new Map<string, { type: AccountType; postings: Posting[] }>();
  for (const journal of journals) {
    for (const posting of journal.postings) {
      const entry = byAccount.get(posting.account.code) ?? { type: posting.account.type, postings: [] };
      entry.postings.push(posting);
      byAccount.set(posting.account.code, entry);
    }
  }
  const balances = new Map<string, Kobo>();
  for (const [code, { type, postings }] of byAccount) balances.set(code, balanceOf(type, postings));
  return balances;
}

/**
 * An append-only, in-memory ledger with the same rules as the database:
 * unique references, balanced journals, no edits, balances derived on read.
 * Used by tests and as the reference model for packages/db.
 */
export class InMemoryLedger {
  readonly #journals: Readonly<Journal>[] = [];
  readonly #references = new Set<string>();

  post(journal: Journal): Readonly<Journal> {
    const checked = createJournal(journal);
    if (this.#references.has(checked.reference)) {
      throw new LedgerError(`Journal reference ${checked.reference} already exists.`);
    }
    this.#references.add(checked.reference);
    this.#journals.push(checked);
    return checked;
  }

  get journals(): readonly Readonly<Journal>[] {
    return [...this.#journals];
  }

  balance(account: LedgerAccount): Kobo {
    return balanceOf(
      account.type,
      this.#journals.flatMap((j) => j.postings.filter((p) => p.account.code === account.code)),
    );
  }

  /** Total debits and credits across every journal. They are always equal. */
  trialBalance(): { debits: Kobo; credits: Kobo } {
    const postings = this.#journals.flatMap((j) => j.postings);
    return {
      debits: sumKobo(postings.filter((p) => p.direction === "debit").map((p) => p.amountKobo)),
      credits: sumKobo(postings.filter((p) => p.direction === "credit").map((p) => p.amountKobo)),
    };
  }
}
