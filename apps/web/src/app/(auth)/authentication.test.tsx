// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { signUpSchema } from "@/lib/validation";
import { SignUpForm } from "./sign-up/sign-up-form";
import { SignInForm } from "./sign-in/sign-in-form";
import { VerifyCodeForm } from "./verify-email/verify-email-forms";
import { Welcome } from "./welcome/welcome";
import { LandingScene } from "@/components/landing";

const actions = vi.hoisted(() => ({
  signUp: vi.fn(), signIn: vi.fn(), verifyEmailCode: vi.fn(), resendVerification: vi.fn(),
}));
vi.mock("@/app/actions/auth", () => actions);

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.clearAllMocks();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
});

async function render(node: ReactNode) {
  await act(async () => root.render(node));
}

function input(name: string) {
  return host.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
}

async function enter(name: string, value: string) {
  await act(async () => {
    const field = input(name);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function click(label: string) {
  const button = Array.from(host.querySelectorAll("button")).find((el) => el.textContent === label);
  await act(async () => button!.click());
}

it("links to both account routes and keeps the background out of keyboard navigation", async () => {
  await render(<LandingScene />);
  expect(host.querySelector('a[href="/sign-up"]')).toBeTruthy();
  expect(host.querySelector('a[href="/sign-in"]')).toBeTruthy();
  await render(<LandingScene background />);
  expect(host.querySelector('[inert][aria-hidden="true"]')).toBeTruthy();
});

it("validates details before asking for a password and preserves them on back", async () => {
  await render(<SignUpForm />);
  await click("Confirm");
  expect(input("password")).toBeNull();
  await enter("firstName", "Ada");
  await enter("lastName", "Okafor");
  await enter("email", "ada@example.com");
  await click("Confirm");
  expect(input("password").required).toBe(true);
  expect(input("confirmPassword").required).toBe(true);
  expect(actions.signUp).not.toHaveBeenCalled();
  await click("Edit account details");
  expect(input("email").value).toBe("ada@example.com");
});

it("still requires both passwords on the server", () => {
  const user = { firstName: "Ada", lastName: "Okafor", email: "ada@example.com" };
  expect(signUpSchema.safeParse(user).success).toBe(false);
  expect(signUpSchema.safeParse({ ...user, password: "Example!123", confirmPassword: "Different!123" }).success).toBe(false);
});

it("does not remember an email unless the user opts in", async () => {
  await render(<SignInForm next="/dashboard" />);
  expect(input("remember").checked).toBe(false);
  await enter("email", "ada@example.com");
  actions.signIn.mockResolvedValue({ status: "error", message: "Retry" });
  await click("Confirm");
  expect(localStorage.length).toBe(0);
});

it("restores an opted-in email and clears it after expiry", async () => {
  const key = "paysplit.remembered-email";
  localStorage.setItem(key, JSON.stringify({ email: "ada@example.com", until: Date.now() + 50000 }));
  await render(<SignInForm next="/dashboard" />);
  expect(input("email").value).toBe("ada@example.com");
  localStorage.setItem(key, JSON.stringify({ email: "ada@example.com", until: Date.now() - 1 }));
  await render(<SignInForm key="later" next="/dashboard" />);
  expect(input("email").value).toBe("");
  expect(localStorage.getItem(key)).toBeNull();
});

it("renders six slots and submits a longer code without truncation", async () => {
  await render(<VerifyCodeForm />);
  expect(host.querySelectorAll(".ps-code > span")).toHaveLength(6);
  await enter("code", "01234567");
  expect(host.querySelectorAll(".ps-code > span")).toHaveLength(8);
  actions.verifyEmailCode.mockResolvedValue({ status: "idle" });
  await click("Verify email");
  expect(actions.verifyEmailCode.mock.calls[0]?.[1].get("code")).toBe("01234567");
  expect(actions.resendVerification).not.toHaveBeenCalled();
});

it("offers both permitted destinations after verification", async () => {
  await render(<Welcome firstName="Ada" />);
  expect(host.textContent).toContain("Welcome to PaySplit, Ada");
  expect(host.querySelector('a[href="/dashboard"]')).toBeTruthy();
  expect(host.querySelector('a[href="/onboarding/profile"]')).toBeTruthy();
});
