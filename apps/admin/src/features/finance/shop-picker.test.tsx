import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

type Handler = (args: Record<string, unknown>) => unknown;

/** A finance maker: holds the settlement keys and NOT sellers.view. */
function serve(handlers: Record<string, Handler>) {
  const held = new Set(["settlement.prepare", "fees.edit", "orders.view"]);
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    if (name === "holds_permission") return { data: held.has(String(a.p_key)), error: null };
    const base: Record<string, Handler> = {
      admin_settlement_queue: () => ({ items: [], next: null }),
      admin_cod_accounts: () => ({ sellers: [], unreconciled: [] }),
      admin_finance_audit: () => ({ items: [], next: null }),
    };
    const h = handlers[name] ?? base[name];
    if (!h) return { data: null, error: { message: "unexpected rpc " + name } };
    const out = h(a);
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

async function openAudit() {
  const user = userEvent.setup();
  renderApp("/finance");
  await user.click(await screen.findByRole("tab", { name: "Audit" }));
  return user;
}

describe("finance shop picker without the seller directory", () => {
  it("searches the shops by name through the finance search, never the directory", async () => {
    serve({
      admin_finance_sellers: () => ({
        items: [{ seller_id: "s1", display_name: "Clay House", city: "Kota" }],
      }),
    });
    const user = await openAudit();
    await user.type(await screen.findByLabelText(/^Shop/), "clay");
    expect(await screen.findByRole("button", { name: /Clay House/ })).toBeTruthy();
    expect(calls("admin_finance_sellers").at(-1)![1]).toEqual({ p_query: "clay", p_limit: 8 });
    expect(calls("admin_sellers_list")).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: /Clay House/ }));
    expect(await screen.findByText("Clay House")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Change shop" })).toBeTruthy();
  });

  it("asks nothing for a one-letter search", async () => {
    serve({ admin_finance_sellers: () => ({ items: [] }) });
    const user = await openAudit();
    await user.type(await screen.findByLabelText(/^Shop/), "c");
    expect(calls("admin_finance_sellers")).toHaveLength(0);
  });

  it("falls back to the shops already on the desk when the search is not available", async () => {
    serve({
      admin_finance_sellers: () => new Error("forbidden"),
      admin_settlement_queue: () => ({
        items: [
          {
            id: "r1",
            seller_id: "s2",
            seller_name: "Wood Works",
            amount_paise: 100,
            status: "pending",
            requested_at: "2026-12-10T10:00:00Z",
            reviewed_at: null,
            decision_reason: null,
            version: 1,
            bank: null,
            payable_paise: 0,
            payout: null,
          },
        ],
        next: null,
      }),
    });
    const user = await openAudit();
    await user.type(await screen.findByLabelText(/^Shop/), "wood");
    await waitFor(() => expect(calls("admin_finance_sellers").length).toBeGreaterThan(0));
    expect(await screen.findByRole("button", { name: /Wood Works/ })).toBeTruthy();
  });
});
