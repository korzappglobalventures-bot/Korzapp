import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { pasteInto } from "../../test/paste-into";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

let held: string[] = [];
let preview: Record<string, unknown> = {};
function serve(extra: Record<string, (args: Record<string, unknown>) => unknown> = {}) {
  const handlers: Record<string, (args: Record<string, unknown>) => unknown> = {
    fees_list_rates: () => ({ items: [], next: null }),
    fees_categories: () => ({
      items: [{ id: "c1", name: "Textiles", parent_id: null, path: "Textiles" }],
    }),
    fees_batches: () => ({ items: [] }),
    fees_bulk_preview: () => preview,
    fees_bulk_propose: () => ({ batch_id: "b1", status: "pending" }),
    ...extra,
  };
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    if (name === "holds_permission") return { data: held.includes(a.p_key as string), error: null };
    const h = handlers[name];
    return h
      ? { data: h(a), error: null }
      : { data: null, error: { message: "unexpected rpc " + name } };
  });
}
const calls = (name: string) =>
  supabaseMock.rpc.mock.calls
    .filter((c) => c[0] === name)
    .map((c) => c[1] as Record<string, unknown>);

const okPreview = (over: Record<string, unknown> = {}) => ({
  total: 12,
  ok: 10,
  unchanged: 1,
  blocked: 1,
  outside_guardrail: 0,
  notice_blocked: 0,
  rising: 0,
  falling: 10,
  unknown: 0,
  increase: false,
  cap: 500,
  notice_days: null,
  sample: [
    {
      product_id: "p1",
      title: "Cotton saree",
      price_paise: 100000,
      current_bps: 300,
      proposed_bps: 200,
      take_home_before_paise: 97000,
      take_home_after_paise: 98000,
    },
  ],
  ...over,
});

const batch = (over: Record<string, unknown> = {}) => ({
  id: "b1",
  kind: "category",
  target_id: "c1",
  target_label: "Textiles",
  proposed_bps: 200,
  valid_from: null,
  reason: "Festival season",
  increase: false,
  members: 10,
  skipped: { unchanged: 1, blocked: 1 },
  status: "pending",
  created_at: "2026-12-01T00:00:00Z",
  decided_at: null,
  decision_reason: null,
  mine: false,
  ...over,
});

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  held = ["fees.edit", "fees.approve"];
  preview = okPreview();
});

async function open(user: ReturnType<typeof userEvent.setup>) {
  renderApp("/fees");
  await user.click(await screen.findByRole("tab", { name: "Bulk changes" }));
  await user.selectOptions(await screen.findByLabelText(/^Category/), "c1");
  await user.type(screen.getByLabelText(/^Commission rate/), "2");
}

describe("Fees desk, Bulk changes tab", () => {
  it("previews, then sends for approval only for the same inputs", async () => {
    const user = userEvent.setup();
    serve();
    await open(user);
    expect(screen.getByText(/gives each product its own rate/)).toBeTruthy();
    expect(screen.queryByText(/Not built yet/)).toBeNull();
    const send = screen.getByRole("button", { name: "Send for approval" }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    await user.click(screen.getByRole("button", { name: "Check the effect" }));
    expect(await screen.findByText("Products found: 12. Would change: 10.")).toBeTruthy();
    expect(calls("fees_bulk_preview")[0]).toEqual({
      p_kind: "category",
      p_target_id: "c1",
      p_bps: 200,
      p_valid_from: null,
    });
    expect(screen.getByText("Cotton saree")).toBeTruthy();
    expect(send.disabled).toBe(false);
    // any edit clears the preview
    await user.type(screen.getByLabelText(/^Commission rate/), "5");
    expect(screen.queryByText("Products found: 12. Would change: 10.")).toBeNull();
    expect(
      (screen.getByRole("button", { name: "Send for approval" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await user.clear(screen.getByLabelText(/^Commission rate/));
    await user.type(screen.getByLabelText(/^Commission rate/), "2");
    await user.click(screen.getByRole("button", { name: "Check the effect" }));
    await user.click(await screen.findByLabelText(/^Reason for this change/));
    await pasteInto(user, screen.getByLabelText(/^Reason for this change/), "Festival season");
    await user.click(screen.getByRole("button", { name: "Send for approval" }));
    await waitFor(() => expect(calls("fees_bulk_propose")).toHaveLength(1));
    expect(calls("fees_bulk_propose")[0]).toEqual({
      p_kind: "category",
      p_target_id: "c1",
      p_bps: 200,
      p_valid_from: null,
      p_reason: "Festival season",
    });
  });

  it("blocks sending when products fall outside the guardrail", async () => {
    const user = userEvent.setup();
    preview = okPreview({ outside_guardrail: 3 });
    serve();
    await open(user);
    await user.click(screen.getByRole("button", { name: "Check the effect" }));
    expect(
      await screen.findByText(/3 products would get a rate outside the allowed range/),
    ).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Send for approval" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(calls("fees_bulk_propose")).toHaveLength(0);
  });

  it("asks for a valid id for a seller target and approves another person's batch after a confirmation", async () => {
    const user = userEvent.setup();
    serve({
      fees_batches: () => ({ items: [batch(), batch({ id: "b2", mine: true })] }),
      fees_bulk_decide: () => ({ batch_id: "b1", status: "approved", members: 10 }),
    });
    renderApp("/fees");
    await user.click(await screen.findByRole("tab", { name: "Bulk changes" }));
    await user.selectOptions(await screen.findByLabelText(/^Choose products by/), "seller");
    await user.type(screen.getByLabelText(/^Seller id/), "not-an-id");
    await user.type(screen.getByLabelText(/^Commission rate/), "2");
    await user.click(screen.getByRole("button", { name: "Check the effect" }));
    expect(await screen.findByText(/paste a valid id/)).toBeTruthy();
    expect(calls("fees_bulk_preview")).toHaveLength(0);

    expect(await screen.findAllByText("New rate 2% for 10 products")).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Approve" })).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Withdraw" })).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Approve" }));
    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText(/applies to all 10 products at once/)).toBeTruthy();
    await user.click(dialog.getByRole("button", { name: "Approve bulk change" }));
    await waitFor(() => expect(calls("fees_bulk_decide")).toHaveLength(1));
    expect(calls("fees_bulk_decide")[0]).toEqual({
      p_batch_id: "b1",
      p_decision: "approve",
      p_reason: null,
    });
  });
});
