import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { goLiveText } from "./go-live";
import { goLiveSchema } from "./schema";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const gate = (key: string, state: string, reason: string, step = "C07") => ({
  key,
  state,
  reason,
  step,
});
const payload = (over: Record<string, unknown> = {}) => ({
  generated_at: "2026-12-17T10:00:00Z",
  summary: { pass: 1, fail: 1, not_checkable: 1 },
  gates: [
    gate(
      "model_row",
      "fail",
      "No approved payments.model row: no live payment can be created (runbook step C07).",
    ),
    gate("kill_switches", "pass", "All five switches exist and are off.", "C09"),
    gate("secrets_present", "not_checkable", "Live keys live only in Supabase secrets.", "C02"),
  ],
  ...over,
});

function serve(handler: () => unknown) {
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "holds_permission") return { data: true, error: null };
    if (name === "admin_settlement_queue") return { data: { items: [], next: null }, error: null };
    if (name === "admin_payments_go_live_checks") {
      const out = handler();
      return out instanceof Error
        ? { data: null, error: { message: out.message } }
        : { data: out, error: null };
    }
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

async function open() {
  const user = userEvent.setup();
  renderApp("/finance");
  await user.click(await screen.findByRole("tab", { name: "Go-live" }));
  return user;
}

describe("admin finance: go-live tab", () => {
  it("shows each gate with its state in words, its reason and the runbook step", async () => {
    serve(() => payload());
    await open();
    expect(await screen.findByText("Payment model approved by two people")).toBeTruthy();
    expect(screen.getByText("Fail")).toBeTruthy();
    expect(screen.getByText("Pass")).toBeTruthy();
    expect(screen.getByText("By hand")).toBeTruthy();
    expect(screen.getByText(/No approved payments.model row/)).toBeTruthy();
    expect(screen.getByText(/Runbook step C09/)).toBeTruthy();
    expect(screen.getByText("1 pass, 1 fail, 1 to do by hand.")).toBeTruthy();
  });

  it("says success only when nothing fails", async () => {
    serve(() =>
      payload({
        summary: { pass: 2, fail: 0, not_checkable: 1 },
        gates: [gate("kill_switches", "pass", "ok", "C09")],
      }),
    );
    await open();
    expect(await screen.findByText("2 pass, 0 fail, 1 to do by hand.")).toBeTruthy();
  });

  it("shows an unknown gate key as it is instead of crashing, and ignores a malformed step", async () => {
    serve(() => payload({ gates: [gate("brand_new_gate", "fail", "Something new.", "oops")] }));
    await open();
    expect(await screen.findByText("brand_new_gate")).toBeTruthy();
    expect(screen.queryByText(/Runbook step oops/)).toBeNull();
  });

  it("shows a load error with a retry when the read fails", async () => {
    serve(() => new Error("Failed to fetch"));
    await open();
    expect(await screen.findByText("Could not load the go-live checks")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("shows a refusal as no access, without a retry", async () => {
    serve(() => new Error("forbidden"));
    await open();
    expect(await screen.findByText("You do not have access to this desk")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("copies a plain text record and says so; says so too when the clipboard refuses", async () => {
    serve(() => payload());
    const user = await open();
    await screen.findByText("Payment model approved by two people");
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await user.click(screen.getByRole("button", { name: "Copy as text" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const text = writeText.mock.calls[0]![0] as string;
    expect(text).toContain("pass 1, fail 1, not checkable 1");
    expect(text).toContain("[Fail] Payment model approved by two people (C07)");
    expect(await screen.findByText(/Copied/)).toBeTruthy();
    writeText.mockRejectedValueOnce(new Error("denied"));
    await user.click(screen.getByRole("button", { name: "Copy as text" }));
    expect(await screen.findByText(/Could not copy/)).toBeTruthy();
  });
});

describe("go-live schema and text", () => {
  it("rejects a state the database never sends", () => {
    expect(goLiveSchema.safeParse(payload({ gates: [gate("x", "maybe", "r")] })).success).toBe(
      false,
    );
  });
  it("puts a multi-line reason on one line", () => {
    const d = goLiveSchema.parse(payload({ gates: [gate("k", "pass", "a\n  b")] }));
    expect(
      goLiveText(
        d,
        (g) => g.key,
        (s) => s,
      ),
    ).toContain("[pass] k (C07): a b");
  });
});
