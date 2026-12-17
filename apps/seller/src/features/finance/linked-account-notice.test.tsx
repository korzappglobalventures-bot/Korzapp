import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "56730000-0000-7000-8000-000000000001";
const summary = {
  seller_id: SELLER,
  payable_paise: 0,
  receivable_paise: 0,
  reserved_paise: 0,
  available_paise: 0,
  in_progress_prepaid_net_paise: 0,
  bank: null,
  bank_pending: null,
  open_request: null,
};
const notice = (over: Record<string, unknown> = {}) => ({
  applies: true,
  state: "needs_clarification",
  reason: "provider_needs_info",
  requirements: [{ field: "kyc.pan", code: "document_missing" }],
  note: null,
  prepaid_available: false,
  cooling_until: null,
  ...over,
});
function serve(answer: () => unknown) {
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "my_notifications")
      return { data: { items: [], next: null, unread_count: 0 }, error: null };
    if (name === "seller_finance_summary") return { data: summary, error: null };
    if (name === "seller_linked_account_notice") {
      const out = answer();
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

describe("linked account notice on Payments", () => {
  it("explains in plain words why online payments are off, and that cash on delivery is unaffected", async () => {
    serve(() => notice({ note: "Please send a clearer PAN photo" }));
    renderApp("/payments");
    expect(await screen.findByText("Online payments are not open for your shop yet")).toBeTruthy();
    expect(
      screen.getByText("Our payment partner needs more information about your shop."),
    ).toBeTruthy();
    expect(screen.getByText("The payment partner asked for more information.")).toBeTruthy();
    expect(screen.getByText(/Please send a clearer PAN photo/)).toBeTruthy();
    expect(screen.getByText("Cash on delivery orders are not affected.")).toBeTruthy();
    expect(document.body.textContent).not.toContain("kyc.pan");
  });
  it("says when the safety wait is running", async () => {
    serve(() =>
      notice({
        state: "activated",
        reason: null,
        requirements: [],
        cooling_until: "2026-12-20T10:00:00Z",
      }),
    );
    renderApp("/payments");
    expect(await screen.findByText(/short safety wait/)).toBeTruthy();
    expect(screen.getByText(/Online payments open after/)).toBeTruthy();
  });
  it("shows nothing when the Route model is not in force, when prepaid works, or when the read fails", async () => {
    for (const answer of [
      () => ({ applies: false }),
      () => notice({ prepaid_available: true }),
      () => new Error("forbidden"),
      () => ({ junk: 1 }),
    ]) {
      resetSupabaseMock();
      setSession(fakeSession());
      serve(answer);
      const view = renderApp("/payments");
      expect(await screen.findByText("You can ask for")).toBeTruthy();
      expect(screen.queryByText("Online payments are not open for your shop yet")).toBeNull();
      view.unmount?.();
    }
  });
});
