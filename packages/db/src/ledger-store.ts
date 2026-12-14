/**
 * Writes core ledger journals to Postgres and reads balances back. The core
 * package checks a journal before it gets here; Postgres checks it again
 * (balance trigger, unique reference, append-only), so a bug in either place
 * cannot write an unbalanced or duplicate entry.
 */
import { createJournal, toKobo, type Journal, type Kobo, type LedgerAccount } from "@paysplit/core";
import { inArray, sql } from "drizzle-orm";
import type { Db } from "./client";
import { journals, ledgerAccounts, ledgerPostings } from "./schema";

/** Creates any missing ledger accounts and returns their ids by code. */
async function ensureAccounts(db: Db, accounts: readonly LedgerAccount[]): Promise<Map<string, string>> {
  const unique = [...new Map(accounts.map((a) => [a.code, a])).values()];
  await db
    .insert(ledgerAccounts)
    .values(
      unique.map((a) => ({
        code: a.code,
        type: a.type,
        purpose: a.purpose,
        currency: a.currency,
        userId: a.userId,
        walletId: a.walletId,
      })),
    )
    .onConflictDoNothing({ target: ledgerAccounts.code });
  const rows = await db
    .select({ id: ledgerAccounts.id, code: ledgerAccounts.code })
    .from(ledgerAccounts)
    .where(inArray(ledgerAccounts.code, unique.map((a) => a.code)));
  return new Map(rows.map((r) => [r.code, r.id]));
}

/**
 * Posts one journal and its postings atomically. Throws if the reference was
 * already used, which is how a replayed event is stopped from posting twice.
 * Pass a transaction to post alongside other writes (for example the salary
 * payment row) in one commit.
 */
export async function postJournal(db: Db, journal: Journal): Promise<{ journalId: string }> {
  const checked = createJournal(journal);
  return db.transaction(async (tx) => {
    const accountIds = await ensureAccounts(
      tx,
      checked.postings.map((p) => p.account),
    );
    const [row] = await tx
      .insert(journals)
      .values({
        reference: checked.reference,
        kind: checked.kind,
        description: checked.description,
        userId: checked.userId,
        salaryPaymentId: checked.links.salaryPaymentId ?? null,
        splitExecutionId: checked.links.splitExecutionId ?? null,
        splitAllocationId: checked.links.splitAllocationId ?? null,
        transferId: checked.links.transferId ?? null,
      })
      .returning({ id: journals.id });
    if (!row) throw new Error(`Journal ${checked.reference} was not inserted.`);
    await tx.insert(ledgerPostings).values(
      checked.postings.map((p) => {
        const accountId = accountIds.get(p.account.code);
        if (!accountId) throw new Error(`Ledger account ${p.account.code} is missing.`);
        return { journalId: row.id, accountId, direction: p.direction, amountKobo: p.amountKobo };
      }),
    );
    return { journalId: row.id };
  });
}

/**
 * Balances derived from postings (never stored), keyed by account code.
 * Accounts with no postings yet are reported as 0.
 */
export async function getBalances(db: Db, accounts: readonly LedgerAccount[]): Promise<Map<string, Kobo>> {
  const codes = accounts.map((a) => a.code);
  const balances = new Map<string, Kobo>(codes.map((code) => [code, 0n]));
  if (codes.length === 0) return balances;
  const rows = await db
    .select({
      code: ledgerAccounts.code,
      // Assets grow with debits, liabilities with credits.
      balance: sql<string>`coalesce(sum(case
        when (${ledgerAccounts.type} = 'asset') = (${ledgerPostings.direction} = 'debit') then ${ledgerPostings.amountKobo}
        else -${ledgerPostings.amountKobo} end), 0)::text`,
    })
    .from(ledgerAccounts)
    .leftJoin(ledgerPostings, sql`${ledgerPostings.accountId} = ${ledgerAccounts.id}`)
    .where(inArray(ledgerAccounts.code, codes))
    .groupBy(ledgerAccounts.code, ledgerAccounts.type);
  for (const row of rows) balances.set(row.code, toKobo(row.balance));
  return balances;
}
