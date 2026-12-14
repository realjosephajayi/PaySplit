import { payinRouteFor, type salaryAccounts } from "@paysplit/db";
import { StatusPill } from "@/components/ui";

type Account = Pick<typeof salaryAccounts.$inferSelect, "status" | "providerCustomerCode" | "failureReason" | "provider">;

// Paystack may create the customer but decline the business's dedicated account request.
// A customer code by itself does not distinguish that decision from a temporary outage.
export function salaryAccountNotice(kycStatus: string, account: Account | undefined, testMode: boolean) {
  if (
    kycStatus !== "approved" ||
    account?.status !== "failed" ||
    account.provider !== "paystack" ||
    !/^dedicated nuban is not available for your business[.!]?$/i.test(account.failureReason?.trim() ?? "")
  ) return null;

  if (testMode && payinRouteFor(kycStatus, account) === "test_checkout") {
    return {
      label: "Test mode",
      message: "A dedicated account number is unavailable. Ask an admin to send a test salary through Paystack Checkout.",
    };
  }
  return {
    label: "Unavailable",
    message: "Paystack hasn’t enabled dedicated account numbers for PaySplit. Contact support for help.",
  };
}

export function SalaryAccountNotice({ notice }: { notice: NonNullable<ReturnType<typeof salaryAccountNotice>> }) {
  return (
    <div className="flex flex-col gap-1.5 text-sm text-gray-800">
      <p className="flex flex-wrap items-center gap-2">
        Salary account <StatusPill status="none" label={notice.label} />
      </p>
      <p>{notice.message}</p>
    </div>
  );
}
