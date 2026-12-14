/** Response shapes that hide sensitive fields (FR-12, FR-26). */
interface BeneficiaryRow {
  id: string;
  name: string;
  category: string;
  bankName: string;
  accountName: string;
  accountNumber: string;
  narration: string | null;
  createdAt: Date;
}

export function maskAccountNumber(accountNumber: string): string {
  return `••••••${accountNumber.slice(-4)}`;
}

/** The account number is masked in every response. */
export function maskBeneficiary(b: BeneficiaryRow) {
  return {
    id: b.id,
    name: b.name,
    category: b.category,
    bankName: b.bankName,
    accountName: b.accountName,
    accountNumberMasked: maskAccountNumber(b.accountNumber),
    narration: b.narration,
    createdAt: b.createdAt,
  };
}
