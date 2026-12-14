import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { RecentPayments } from "./admin-tables";
import type { AdminPaymentRow } from "./admin-tables";

describe("Admin recent salary payments", () => {
  const payment: AdminPaymentRow = {
    id: "payment-1",
    userId: "user-1",
    name: "Test Employee",
    email: "employee@example.com",
    reference: "salary-test-001",
    paidAt: "2026-12-14T00:00:00.000Z",
    amountKobo: "60000000",
    splitStatus: "successful",
    executionId: "run-1",
    testMode: true,
  };

  it("displays received salary as a positive amount", () => {
    const html = renderToStaticMarkup(
      <RecentPayments rows={[payment]} />,
    );

    expect(html).toContain("+₦600,000.00");
    expect(html).not.toContain("-₦600,000.00");
    expect(html).toContain('href="/admin/users/user-1/splits/run-1"');
  });

  it("keeps received salaries positive before splitting", () => {
    const html = renderToStaticMarkup(
      <RecentPayments rows={[{ ...payment, splitStatus: null, executionId: null }]} />,
    );

    expect(html).toContain("+₦600,000.00");
    expect(html).not.toContain("View split");
    expect(html).toContain("Not split");
  });

  it("preserves the exact kobo amount", () => {
    const html = renderToStaticMarkup(
      <RecentPayments rows={[{ ...payment, amountKobo: "60000001" }]} />,
    );

    expect(html).toContain("+₦600,000.01");
  });
});
