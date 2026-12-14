import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import DashboardPage from "./page";

const state = vi.hoisted(() => ({
  kycStatus: "approved",
  preview: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  requireVerifiedUser: async () => ({ id: "customer" }),
  getOrCreateProfile: async () => ({ firstName: "Test", kycStatus: state.kycStatus }),
}));
vi.mock("@/lib/providers", () => ({ isPaystackTestMode: () => true }));
vi.mock("@/lib/db", () => ({
  getDb: () => ({ select: () => ({ from: () => ({ where: async () => [{ status: "active", accountNumber: "0000000000" }] }) }) }),
}));
vi.mock("@paysplit/db", () => ({
  salaryAccounts: { userId: "userId" },
  getUserBalances: async () => ({ salaryKobo: 101_600_000n, totalWalletsKobo: 0n, wallets: [] }),
  listExecutions: async () => [],
  listAllocationActivity: async () => [],
  listWallets: async () => [],
  listBeneficiaries: async () => [],
  listRules: async () => [{ status: "active" }],
  listSalaryPayments: async () => [],
  previewRunNow: state.preview,
}));

async function dashboard() {
  return renderToStaticMarkup(await DashboardPage({ params: Promise.resolve({}), searchParams: Promise.resolve({}) }));
}

beforeEach(() => {
  state.kycStatus = "approved";
  state.preview.mockReset();
});

it.each(["nothing_to_split", "no_active_rules", "salary_account_inactive"])(
  "keeps the positive balance but hides Run Now when the preview reports %s",
  async (reason) => {
    state.preview.mockResolvedValue({ eligible: false, reason });
    const html = await dashboard();
    expect(html).toContain("₦1,016,000");
    expect(html).not.toContain("Run Now");
    expect(html).not.toContain("#run-now-heading");
    expect(html).toContain(">Unavailable<");
  },
);

it("offers the preview when another confirmed salary is eligible", async () => {
  state.preview.mockResolvedValue({ eligible: true });
  const html = await dashboard();
  expect(state.preview).toHaveBeenCalledWith(expect.anything(), "customer");
  expect(html).toContain("Run Now");
  expect(html.match(/href="\/splits#run-now-heading"/g)).toHaveLength(2);
  expect(html).toContain(">Available<");
});

it("does not offer a split before KYC approval", async () => {
  state.kycStatus = "pending_review";
  const html = await dashboard();
  expect(state.preview).not.toHaveBeenCalled();
  expect(html).not.toContain("Run Now");
  expect(html).toContain(">Unavailable<");
});
