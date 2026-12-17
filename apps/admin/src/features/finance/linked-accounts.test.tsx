import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { mapFinanceError } from "./errors";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "c4000000-0000-7000-8000-0000000000a1";
const row = (over: Record<string, unknown> = {}) => ({
  seller_id: SELLER,
  seller_name: "Asha Crafts",
  state: "needs_clarification",
  reason: "provider_needs_info",
  requirements: [{ field: "kyc.pan", code: "document_missing" }],
  staff_note: null,
  attempts: 1,
  last_error_code: null,
  has_account: true,
  retry_requested: false,
  version: 3,
  updated_at: "2026-12-17T10:00:00Z",
  activated_at: null,
  cooling_until: null,
  has_verified_bank: true,
  ...over,
});
const list = (items: unknown[], over: Record<string, unknown> = {}) => ({
  route_in_force: true,
  enabled: true,
  counts: { needs_clarification: 1 },
  items,
  next: null,
  ...over,
});

type Handler = (args: Record<string, unknown>) => unknown;
function serve(handlers: Record<string, Handler>) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "holds_permission") return { data: true, error: null };
    const h = handlers[name];
    if (!h) return { data: null, error: { message: "unexpected rpc " + name } };
    const out = h((args ?? {}) as Record<string, unknown>);
    return out instanceof Error
      ? { data: null, error: { message: out.message } }
      : { data: out, error: null };
  });
}
const calls = (name: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === name);

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

async function open() {
  const user = userEvent.setup();
  renderApp("/finance");
  await user.click(await screen.findByRole("tab", { name: "Linked accounts" }));
  return user;
}

describe("admin finance: linked accounts tab", () => {
  it("shows the state, the reason in plain words and field codes only", async () => {
    serve({
      admin_settlement_queue: () => ({ items: [], next: null }),
      admin_linked_accounts_list: () => list([row()]),
    });
    await open();
    expect(await screen.findByText(/Asha Crafts/)).toBeTruthy();
    expect(screen.getAllByText(/Needs information/).length).toBeGreaterThan(0);
    expect(screen.getByText("The partner asked for more information")).toBeTruthy();
    expect(screen.getByText(/kyc\.pan · document_missing/)).toBeTruthy();
  });

  it("says plainly when the Route model is not in force and when linking is off", async () => {
    serve({
      admin_settlement_queue: () => ({ items: [], next: null }),
      admin_linked_accounts_list: () => list([], { route_in_force: false }),
    });
    await open();
    expect(await screen.findByText(/Route model is not switched on/)).toBeTruthy();
    expect(screen.getByText("No linked accounts yet.")).toBeTruthy();
  });

  it("retry sends the reason and the version it loaded", async () => {
    serve({
      admin_settlement_queue: () => ({ items: [], next: null }),
      admin_linked_accounts_list: () => list([row()]),
      admin_linked_account_retry: () => ({ ok: true }),
    });
    const user = await open();
    await user.click(await screen.findByRole("button", { name: "Retry" }));
    await user.type(screen.getByLabelText(/Why are you retrying/), "Seller fixed the photo");
    await user.click(screen.getAllByRole("button", { name: "Retry" }).at(-1)!);
    await waitFor(() => expect(calls("admin_linked_account_retry")).toHaveLength(1));
    expect(calls("admin_linked_account_retry")[0]![1]).toEqual({
      p_seller_id: SELLER,
      p_reason: "Seller fixed the photo",
      p_expected_version: 3,
      p_confirm_absent: false,
    });
  });

  it("after an unknown outcome it warns, and the confirmation box travels with the retry", async () => {
    serve({
      admin_settlement_queue: () => ({ items: [], next: null }),
      admin_linked_accounts_list: () =>
        list([
          row({
            state: "failed",
            reason: null,
            requirements: [],
            last_error_code: "outcome_unknown",
          }),
        ]),
      admin_linked_account_retry: () => ({ ok: true }),
    });
    const user = await open();
    expect((await screen.findAllByText(/no clear answer/i)).length).toBeGreaterThan(1);
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await user.type(screen.getByLabelText(/Why are you retrying/), "Looked in the dashboard");
    await user.click(screen.getByLabelText(/nothing was created/));
    await user.click(screen.getAllByRole("button", { name: "Retry" }).at(-1)!);
    await waitFor(() => expect(calls("admin_linked_account_retry")).toHaveLength(1));
    expect(calls("admin_linked_account_retry")[0]![1]).toMatchObject({ p_confirm_absent: true });
  });

  it("a refusal is shown in words, never as raw server text", async () => {
    serve({
      admin_settlement_queue: () => ({ items: [], next: null }),
      admin_linked_accounts_list: () =>
        list([row({ state: "failed", last_error_code: "outcome_unknown", requirements: [] })]),
      admin_linked_account_retry: () => new Error("confirm_required"),
    });
    const user = await open();
    await user.click(await screen.findByRole("button", { name: "Retry" }));
    await user.type(screen.getByLabelText(/Why are you retrying/), "Trying again now");
    await user.click(screen.getAllByRole("button", { name: "Retry" }).at(-1)!);
    expect(await screen.findByText(/Tick the box to confirm/)).toBeTruthy();
    expect(screen.queryByText("confirm_required")).toBeNull();
  });

  it("a note can also put the account into needs-information, and the note is sent as written", async () => {
    serve({
      admin_settlement_queue: () => ({ items: [], next: null }),
      admin_linked_accounts_list: () =>
        list([row({ state: "activated", reason: null, requirements: [] })]),
      admin_linked_account_note: () => ({ ok: true }),
    });
    const user = await open();
    await user.click(await screen.findByRole("button", { name: "Write a note" }));
    await user.type(
      screen.getByLabelText(/Note for the shop owner/),
      "Name on the bank account does not match",
    );
    await user.click(screen.getByLabelText(/Also put this account/));
    await user.click(screen.getByRole("button", { name: "Save note" }));
    await waitFor(() => expect(calls("admin_linked_account_note")).toHaveLength(1));
    expect(calls("admin_linked_account_note")[0]![1]).toEqual({
      p_seller_id: SELLER,
      p_note: "Name on the bank account does not match",
      p_mark_needs_clarification: true,
      p_expected_version: 3,
    });
  });

  it("attach is offered only for a stopped shop that has no provider account", async () => {
    serve({
      admin_settlement_queue: () => ({ items: [], next: null }),
      admin_linked_accounts_list: () =>
        list([
          row({
            state: "failed",
            has_account: false,
            requirements: [],
            last_error_code: "outcome_unknown",
          }),
          row({
            seller_id: "c4000000-0000-7000-8000-0000000000a2",
            seller_name: "Other Shop",
            state: "failed",
            has_account: true,
            requirements: [],
          }),
        ]),
      admin_linked_account_attach: () => ({ ok: true }),
    });
    const user = await open();
    await screen.findByText(/Other Shop/);
    expect(screen.getAllByRole("button", { name: "Attach account" })).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Attach account" }));
    await user.type(screen.getByLabelText(/Account id/), "acc_Found0000001");
    await user.click(screen.getAllByRole("button", { name: "Attach account" }).at(-1)!);
    await waitFor(() => expect(calls("admin_linked_account_attach")).toHaveLength(1));
    expect(calls("admin_linked_account_attach")[0]![1]).toMatchObject({
      p_seller_id: SELLER,
      p_pa_account_id: "acc_Found0000001",
      p_expected_version: 3,
    });
  });

  it("never prints a provider id, contact or bank value that is not in the answer, and ignores unknown keys", async () => {
    serve({
      admin_settlement_queue: () => ({ items: [], next: null }),
      admin_linked_accounts_list: () =>
        list([row({ pa_account_id: "acc_SHOULD_NOT_SHOW", pan: "ABCPE1234F" })]),
    });
    await open();
    await screen.findByText(/Asha Crafts/);
    expect(document.body.textContent).not.toContain("acc_SHOULD_NOT_SHOW");
    expect(document.body.textContent).not.toContain("ABCPE1234F");
  });

  it("maps the two new server codes", () => {
    expect(mapFinanceError(new Error("confirm_required"))).toBe("confirmRequired");
    expect(mapFinanceError(new Error("duplicate_account"))).toBe("duplicateAccount");
  });
});
