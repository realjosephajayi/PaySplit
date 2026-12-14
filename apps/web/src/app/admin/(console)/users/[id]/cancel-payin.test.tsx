// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CancelPayin } from "./cancel-payin";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

const request = vi.fn<typeof fetch>();
let root: Root;
let host: HTMLDivElement;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", request);
  request.mockReset();
  refresh.mockClear();
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(<CancelPayin payinId="request-1" recipient="Ada" amount="₦600,000.01" isCheckout />);
  });

  // Some DOM emulators expose dialog elements without the native methods.
  const dialog = host.querySelector("dialog")!;
  dialog.showModal ??= () => { dialog.open = true; };
  dialog.close ??= () => {
    dialog.open = false;
    dialog.dispatchEvent(new Event("close"));
  };
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function action(label: string) {
  return Array.from(host.querySelectorAll<HTMLButtonElement>("dialog button"))
    .find((button) => button.textContent === label)!;
}

async function click(button: HTMLButtonElement) {
  await act(async () => button.click());
}

async function openDialog() {
  await click(host.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!);
  const dialog = host.querySelector("dialog")!;
  expect(dialog.open).toBe(true);
  return dialog;
}

it("shows the selected request and keeps it pending on dismissal", async () => {
  const dialog = await openDialog();
  expect(dialog.textContent).toContain("Ada");
  expect(dialog.textContent).toContain("₦600,000.01");
  expect(dialog.textContent).toContain("Paystack");
  await click(action("Keep pay-in"));
  expect(dialog.open).toBe(false);
  await openDialog();
  await act(async () => {
    dialog.dispatchEvent(new Event("cancel", { cancelable: true }));
  });
  expect(dialog.open).toBe(false);
  expect(request).not.toHaveBeenCalled();
});

it("sends only the selected ID after confirmation and refreshes on success", async () => {
  request.mockResolvedValueOnce(Response.json({ data: {} }));
  const dialog = await openDialog();
  expect(request).not.toHaveBeenCalled();
  await click(action("Cancel pay-in"));
  expect(request).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledWith("/api/v1/admin/payins/cancel", expect.objectContaining({
    method: "POST",
    body: JSON.stringify({ payinId: "request-1" }),
  }));
  expect(dialog.open).toBe(false);
  expect(refresh).toHaveBeenCalledTimes(1);
});

it("shows an error and allows a retry if the request fails", async () => {
  request.mockResolvedValueOnce(Response.json({ error: { message: "Please retry." } }, { status: 503 }));
  const dialog = await openDialog();
  await click(action("Cancel pay-in"));
  expect(dialog.open).toBe(true);
  expect(dialog.querySelector('[role="alert"]')?.textContent).toBe("Please retry.");
  expect(action("Cancel pay-in").disabled).toBe(false);
  expect(refresh).not.toHaveBeenCalled();
});
