// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { RecentUsers } from "../admin-tables";
import { toUserRow } from "../rows";
import ManageUsersPage from "./page";

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  getAdminUserPage: vi.fn(),
  row: {
    id: "person", firstName: "Ada", lastName: "Okoro", email: "ada@example.com", createdAt: new Date("2026-12-14T10:00:00Z"),
    country: "NG", kycStatus: "not_started", totalPaidKobo: 0n, eligible: false, ineligibleReason: "Identity not verified",
    expectedSalaryDay: null, accountNumber: null, accountStatus: null, bankName: null, lastSalaryKobo: null, payinRoute: null,
  } as const,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/lib/admin", () => ({ requireAdmin: async () => ({}) }));
vi.mock("@/lib/db", () => ({ getDb: () => ({}) }));
vi.mock("@paysplit/db", () => ({
  adminOverview: async () => ({ totalUsers: 4, verifiedUsers: 3, unverifiedUsers: 1, pendingReviewUsers: 0 }),
  getAdminUserPage: mocks.getAdminUserPage,
}));

const directory = (query: Record<string, string>) =>
  ManageUsersPage({ params: Promise.resolve({}), searchParams: Promise.resolve(query) });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("opens only pending reviews from the card and keeps the wider unverified filter separate", async () => {
  mocks.getAdminUserPage.mockResolvedValue({ page: 1, pages: 1, total: 0, rows: [] });
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(await directory({ kyc: "pending_review" }));
  expect(mocks.getAdminUserPage).toHaveBeenCalledWith(expect.anything(), "", "pending_review", 1);
  const pending = host.querySelector('section[aria-label="Totals"] a[href="/admin/users?kyc=pending_review"]');
  expect(pending?.textContent).toContain("Pending Verification0");
  expect(host.textContent).toContain("1 unverified");
  expect(host.textContent).toContain("No users are waiting for review");
  expect(host.querySelector('a[aria-current="page"]')?.textContent).toBe("Pending review");
  expect(host.querySelector('a[href="/admin/users?kyc=unverified"]')?.textContent).toBe("Unverified");
});

it("opens profiles by name and keeps verification and search terms when paging", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.getAdminUserPage.mockResolvedValue({ page: 1, pages: 2, total: 11, rows: [mocks.row] });
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    const view = await directory({ q: "  Ada   Okoro  ", kyc: "unverified" });
    await act(async () => root.render(view));
    expect(mocks.getAdminUserPage).toHaveBeenCalledWith(expect.anything(), "Ada Okoro", "unverified", 1);
    expect(host.querySelector("tbody td a")?.getAttribute("href")).toBe("/admin/users/person");
    expect(host.querySelector("tbody td a")?.textContent).toBe("Ada Okoro");
    expect(host.querySelector("tbody td:last-child")?.classList.contains("sticky")).toBe(true);
    expect(host.querySelector('a[href$="#test-pay-in"]')).toBeNull();
    expect(host.querySelector('a[href="/admin/users?q=Ada+Okoro&kyc=pending_review"]')).not.toBeNull();
    expect(host.querySelector('section[aria-label="Totals"] a[href="/admin/users?kyc=pending_review"]')).not.toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Next page"]')!.click());
    expect(mocks.push).toHaveBeenCalledWith("/admin/users?q=Ada+Okoro&kyc=unverified&page=2", { scroll: false });
  } finally {
    await act(async () => root.unmount());
  }
});

it("matches a full name with extra spaces and mixed case on Overview", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    const row = toUserRow(mocks.row);
    await act(async () => root.render(<RecentUsers rows={[row, { ...row, id: "other", name: "Other Employee" }]} />));
    const input = host.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, " ADA   okoro ");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host.querySelectorAll("tbody tr")).toHaveLength(1);
    expect(host.querySelector("tbody td a")?.getAttribute("href")).toBe("/admin/users/person");
  } finally {
    await act(async () => root.unmount());
  }
});
