import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import AdminUserPage from "./page";

const history = vi.hoisted(() => {
  const date = new Date("2026-12-14T12:00:00Z");
  const rows = ["latest", "older", null].map((run, i) => ({
    payment: { id: String(i), providerReference: `payment-${i}`, amountKobo: 60000000n, status: "confirmed", paidAt: date },
    execution: run ? { id: run, status: "successful", trigger: "automatic" } : null,
  }));
  return {
    rows,
    payins: rows.map((r) => ({
      ...r, payin: { id: r.payment.id, amountKobo: r.payment.amountKobo, status: "received", createdAt: date },
    })),
    profile: { firstName: "Test", lastName: "Employee", kycStatus: "approved", createdAt: date },
  };
});

vi.mock("@/lib/admin", () => ({ requireAdmin: async () => ({}) }));
vi.mock("@/lib/db", () => ({ getDb: () => ({}) }));
vi.mock("@/lib/providers", () => ({ DEMO_BANK: {} }));
vi.mock("@paysplit/db", () => ({
  getPayinTarget: async () => ({ profile: history.profile, activeRules: [], eligible: false }),
  getExecution: async () => null,
  listAdminPayins: async () => history.payins,
  getAdminSalaryHistory: async () => ({ rows: history.rows, page: 1, pages: 2, receivedKobo: 180000000n, confirmedCount: 3 }),
}));

it("links each recorded split from both employee tables and leaves the unsplit salary alone", async () => {
  const id = "c95aec72-4e45-4ef4-868e-bab3fd66783d";
  const html = renderToStaticMarkup(await AdminUserPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve({}) }));
  for (const run of ["latest", "older"]) {
    expect(html.split(`href="/admin/users/${id}/splits/${run}"`)).toHaveLength(3);
  }
  expect(html).not.toContain("View split for payment payment-2");
  expect(html).toContain(`href="/admin/users/${id}?salaryPage=2#salary-transactions"`);
});
