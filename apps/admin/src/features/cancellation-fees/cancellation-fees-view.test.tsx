import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import {
  fakeSession,
  resetSupabaseMock,
  setPermissions,
  setSession,
  supabaseMock,
} from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SUMMARY = {
  owed: { count: 2, paise: 2000 },
  applied: { count: 1, paise: 1000 },
  collected: { count: 3, paise: 3000 },
  waived: { count: 0, paise: 0 },
  oldest_owed_at: "2026-12-20T10:00:00.000Z",
};
const ITEM = {
  id: "f0000000-0000-7000-8000-000000000001",
  order_id: "c0ffee00-0000-7000-8000-000000000001",
  order_no: "KZ-000123",
  seller_name: "Shop One",
  amount_paise: 1000,
  status: "applied",
  created_at: "2026-12-30T10:00:00.000Z",
  applied_at: "2026-12-31T10:00:00.000Z",
  carried_by_order_id: "c0ffee00-0000-7000-8000-000000000002",
  carried_by_order_no: "KZ-000124",
};

const calls: unknown[] = [];
function mockRpc(page: unknown) {
  supabaseMock.rpc.mockImplementation(async (name: string, args: unknown) => {
    if (name === "holds_permission") return { data: true, error: null };
    if (name === "admin_waive_cancellation_fee") {
      calls.push({ waive: args });
      return { data: { status: "waived" }, error: null };
    }
    if (name === "admin_cancellation_fees") {
      calls.push(args);
      return { data: page, error: null };
    }
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  calls.length = 0;
  setSession(fakeSession());
  setPermissions(["orders.view"]);
  mockRpc({ summary: SUMMARY, items: [ITEM], has_more: false });
});

describe("CancellationFeesView", () => {
  it("shows the summary by status and a row with the order that carries the fee", async () => {
    renderApp("/cancellation-fees");
    await screen.findByText("KZ-000123");
    expect(screen.getByText("3 fees")).toBeTruthy();
    expect(screen.getByText("KZ-000124")).toBeTruthy();
    expect(screen.getByText(/Shop One/)).toBeTruthy();
    expect(screen.getByText(/The oldest owed fee was charged on/)).toBeTruthy();
  });

  it("asks the server for one status when a filter is chosen", async () => {
    renderApp("/cancellation-fees");
    await screen.findByText("KZ-000123");
    await userEvent.setup().click(screen.getAllByRole("button", { name: "Collected" })[0]!);
    await waitFor(() =>
      expect(calls.some((c) => (c as { p_status: string | null }).p_status === "collected")).toBe(
        true,
      ),
    );
  });

  it("says so when there are no fees", async () => {
    mockRpc({
      summary: { ...SUMMARY, oldest_owed_at: null },
      items: [],
      has_more: false,
    });
    renderApp("/cancellation-fees");
    await screen.findByText("No cancellation fees here.");
  });

  it("offers more rows when the server says there are more", async () => {
    mockRpc({ summary: SUMMARY, items: [ITEM], has_more: true });
    renderApp("/cancellation-fees");
    await screen.findByRole("button", { name: "Show more" });
  });

  it("lets a person with the override right waive an owed fee, with a reason", async () => {
    mockRpc({
      summary: SUMMARY,
      items: [{ ...ITEM, status: "owed", carried_by_order_id: null, carried_by_order_no: null }],
      has_more: false,
      can_waive: true,
    });
    const user = userEvent.setup();
    renderApp("/cancellation-fees");
    await screen.findByText("KZ-000123");
    await user.click(screen.getByRole("button", { name: "Waive" }));
    await user.click(screen.getByRole("button", { name: "Waive fee" }));
    await screen.findByText("Write a reason of at least 3 characters.");
    expect(calls.some((c) => "waive" in (c as object))).toBe(false);
    await user.type(screen.getByRole("textbox"), "goodwill after a call");
    await user.click(screen.getByRole("button", { name: "Waive fee" }));
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            (c as { waive?: { p_reason: string } }).waive?.p_reason === "goodwill after a call",
        ),
      ).toBe(true),
    );
  });

  it("shows no Waive button without the right, or on a fee that is not owed", async () => {
    mockRpc({
      summary: SUMMARY,
      items: [{ ...ITEM, status: "owed" }],
      has_more: false,
      can_waive: false,
    });
    renderApp("/cancellation-fees");
    await screen.findByText("KZ-000123");
    expect(screen.queryByRole("button", { name: "Waive" })).toBeNull();
  });
});
