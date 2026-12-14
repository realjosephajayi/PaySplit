import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { SalaryAccountNotice, salaryAccountNotice } from "./salary-account-notice";

const declined = {
  provider: "paystack",
  status: "failed",
  providerCustomerCode: "test-customer",
  failureReason: "Dedicated NUBAN is not available for your business",
} as const;

it("explains the approved test checkout route without claiming a dedicated account is active", () => {
  const notice = salaryAccountNotice("approved", declined, true);
  expect(notice).not.toBeNull();
  const html = renderToStaticMarkup(<SalaryAccountNotice notice={notice!} />);
  expect(html).toContain("Test mode");
  expect(html).toContain("dedicated account number is unavailable");
  expect(html).toContain("Ask an admin");
  expect(html).toContain("Paystack Checkout");
  expect(html).not.toMatch(/NUBAN|Retry|Failed|test-customer|Active/);
});

it("does not promise checkout for a missing customer or a live integration", () => {
  for (const notice of [
    salaryAccountNotice("approved", { ...declined, providerCustomerCode: null }, true),
    salaryAccountNotice("approved", declined, false),
  ]) {
    expect(notice?.label).toBe("Unavailable");
    expect(notice?.message).not.toMatch(/test salary|Checkout/);
  }
});

it("does not show the test route before identity approval", () => {
  expect(salaryAccountNotice("pending_review", declined, true)).toBeNull();
});

it("keeps genuine retryable failures out of the business restriction notice", () => {
  for (const failureReason of ["Paystack timed out. Try again.", null]) {
    expect(salaryAccountNotice("approved", { ...declined, failureReason }, true)).toBeNull();
  }
});

it("leaves normal account states alone, including stale failure reasons", () => {
  expect(salaryAccountNotice("approved", undefined, true)).toBeNull();
  for (const status of ["active", "pending", "deactivated"] as const) {
    expect(salaryAccountNotice("approved", { ...declined, status }, true)).toBeNull();
  }
});
