import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import AdminSplitPage from "./page";

const mocks = vi.hoisted(() => ({ requireAdmin: vi.fn(), getExecution: vi.fn() }));
vi.mock("@/lib/admin", () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock("@paysplit/db", () => ({ getExecution: mocks.getExecution, profiles: { id: "id" } }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("not found"); } }));
vi.mock("@/lib/db", () => ({
  getDb: () => ({
    select: () => ({ from: () => ({ where: async () => [{ firstName: "Test", lastName: "Employee" }] }) }),
  }),
}));

const id = "82b91fa7-6282-4b8d-a609-32aba3e84208";
const runId = "af0e2b71-f708-4029-a683-bcb678373220";
const openRun = (user = id, run = runId) => AdminSplitPage({
  params: Promise.resolve({ id: user, runId: run }),
  searchParams: Promise.resolve({}),
});

beforeEach(() => {
  mocks.requireAdmin.mockReset();
  mocks.getExecution.mockReset();
});

it("checks admin access before loading split data", async () => {
  mocks.requireAdmin.mockRejectedValue(new Error("sign in"));
  await expect(openRun()).rejects.toThrow("sign in");
  expect(mocks.getExecution).not.toHaveBeenCalled();
});

it("rejects invalid employee and run IDs before querying", async () => {
  await expect(openRun("invalid")).rejects.toThrow("not found");
  await expect(openRun(id, "invalid")).rejects.toThrow("not found");
  expect(mocks.getExecution).not.toHaveBeenCalled();
});

it("requests only this employee's run and never substitutes their latest run", async () => {
  mocks.getExecution.mockResolvedValue(null);
  await expect(openRun()).rejects.toThrow("not found");
  expect(mocks.getExecution).toHaveBeenCalledExactlyOnceWith(expect.anything(), runId, id);
});

it("shows the recorded breakdown and employee without a customer retry action", async () => {
  mocks.getExecution.mockResolvedValue({
    execution: {
      userId: id, reference: "older-run", startedAt: new Date("2026-12-14T01:57:00Z"),
      trigger: "automatic", status: "failed", availableKobo: 60000000n,
      totalAllocatedKobo: 0n, remainderKobo: 55000000n,
    },
    payment: { userId: id, amountKobo: 60000000n, providerReference: "earlier-payment", livemode: false },
    allocations: [{
      allocation: {
        id: "a", priority: 1, status: "failed", method: "fixed", ruleName: "Former rule",
        destinationType: "beneficiary", destinationName: "Rent", requestedKobo: 5000000n, allocatedKobo: 5000000n,
      },
      transfers: [{ id: "t", attempt: 1, status: "failed", failureReason: "Bank declined", amountKobo: 5000000n }],
    }],
  });
  const html = renderToStaticMarkup(await openRun());
  expect(html).toContain("Test Employee");
  expect(html).toContain("earlier-payment");
  expect(html).toContain("Former rule");
  expect(html).toContain("Bank declined");
  expect(html).not.toContain("Retry transfer");
});
