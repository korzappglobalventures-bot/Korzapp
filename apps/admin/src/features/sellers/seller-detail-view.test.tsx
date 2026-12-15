import { screen } from "@testing-library/react";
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

const ID = "b6111000-0000-7000-8000-0000000000a1";

const detail = (over: Record<string, unknown> = {}) => ({
  seller_id: ID,
  display_name: "Rangoli Home Studio",
  legal_name: "Rangoli Home Studio Pvt Ltd",
  slug: "rangoli",
  city: "Jaipur",
  home_state_code: "08",
  tax_segment: "A",
  status: "approved",
  created_at: "2026-11-01T10:00:00Z",
  approved_at: "2026-11-05T10:00:00Z",
  tax_ids: { gstin_last4: "1Z5A", udyam_last4: null, enrolment_last4: null, pan_last4: "K12Z" },
  bank: { status: "verified", last4: "4321", is_primary: true },
  maker: { verified: true, badge_valid_to: "2027-06-30", open_request: false },
  store: {
    logo_path: "store-logos/x.webp",
    description: "Block prints",
    maker_story: "Since 2010",
    saved: true,
  },
  counts: {
    products: { draft: 1, in_review: 0, published: 4, paused: 0, rejected: 0, archived: 0 },
    orders_30d: 7,
    shipments_30d: { delivered: 3, confirmed: 2 },
    grievances_open: 1,
    tickets_open_raised_by_seller: 2,
  },
  application_events: [
    {
      kind: "approved",
      from_status: "kyc_pending",
      to_status: "approved",
      at: "2026-11-05T10:00:00Z",
      reason: "Documents match",
    },
    {
      kind: "created",
      from_status: null,
      to_status: "applied",
      at: "2026-11-01T10:00:00Z",
      reason: null,
    },
  ],
  maker_history: [
    {
      status: "passed",
      method: "field_visit",
      requested_at: "2026-12-01T10:00:00Z",
      decided_at: "2026-12-03T10:00:00Z",
      reason: null,
      badge_valid_to: "2027-06-30",
    },
  ],
  ...over,
});

type Reply = Promise<{ data: unknown; error: unknown }>;
function serve(handlers: Record<string, (args: Record<string, unknown>) => Reply>) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "holds_permission") return { data: true, error: null };
    const h = handlers[name];
    return h
      ? h((args ?? {}) as Record<string, unknown>)
      : { data: null, error: { message: "unexpected rpc " + name } };
  });
}
const ok = (data: unknown) => async () => ({ data, error: null });

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
});

describe("Seller detail", () => {
  it("shows the real data: identity, last four only, bank, maker, store, counts and history", async () => {
    serve({ admin_seller_detail: ok(detail()) });
    renderApp(`/sellers/${ID}`);
    expect(await screen.findByRole("heading", { name: "Rangoli Home Studio" })).toBeTruthy();
    expect(screen.getByText("Legal name: Rangoli Home Studio Pvt Ltd")).toBeTruthy();
    expect(screen.getByText("GSTIN: ending 1Z5A")).toBeTruthy();
    expect(screen.getByText("Udyam number: Not provided")).toBeTruthy();
    expect(screen.getByText("PAN: ending K12Z")).toBeTruthy();
    expect(screen.getByText("Verified, ending 4321")).toBeTruthy();
    expect(screen.getByText(/Badge valid to/)).toBeTruthy();
    expect(screen.getByText("Block prints")).toBeTruthy();
    expect(screen.getByText(/Draft 1 · In review 0 · Published 4/)).toBeTruthy();
    expect(screen.getByText("Orders with this seller's items in the last 30 days: 7")).toBeTruthy();
    expect(screen.getByText("Shipments in the last 30 days: 5")).toBeTruthy();
    expect(screen.getByText("Open grievances about this seller: 1")).toBeTruthy();
    expect(screen.getByText("Open support tickets raised by this seller: 2")).toBeTruthy();
    expect(screen.getByText("Application approved")).toBeTruthy();
    expect(screen.getByText("Documents match")).toBeTruthy();
    expect(screen.getByText("Verified Maker request: approved")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open KYC review" }).getAttribute("href")).toBe(
      `/kyc/${ID}`,
    );
  });

  it("asks the RPC for exactly this seller", async () => {
    serve({ admin_seller_detail: ok(detail()) });
    renderApp(`/sellers/${ID}`);
    await screen.findByRole("heading", { name: "Rangoli Home Studio" });
    expect(supabaseMock.rpc.mock.calls.filter((c) => c[0] === "admin_seller_detail")).toEqual([
      ["admin_seller_detail", { p_seller_id: ID }],
    ]);
  });

  it("has no mock element and no action button, only a clear 'not available yet' section", async () => {
    serve({ admin_seller_detail: ok(detail()) });
    renderApp(`/sellers/${ID}`);
    await screen.findByRole("heading", { name: "Rangoli Home Studio" });
    expect(screen.queryByRole("button", { name: /warning|hold|suspend/i })).toBeNull();
    expect(screen.queryByText(/Mock data/i)).toBeNull();
    expect(screen.getByRole("heading", { name: "Not available yet" })).toBeTruthy();
    expect(screen.getByText(/Field-agent visit log: not available yet/)).toBeTruthy();
    expect(screen.getByText(/GST threshold alert/)).toBeTruthy();
  });

  it("handles a seller with no bank, no badge, an open maker request and no profile", async () => {
    serve({
      admin_seller_detail: ok(
        detail({
          bank: null,
          maker: { verified: false, badge_valid_to: null, open_request: true },
          store: { logo_path: null, description: null, maker_story: null, saved: false },
          application_events: [],
          maker_history: [],
        }),
      ),
    });
    renderApp(`/sellers/${ID}`);
    expect(await screen.findByText("No bank account on file.")).toBeTruthy();
    expect(screen.getByText("No badge.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open maker verifications" })).toBeTruthy();
    expect(screen.getByText("The seller has not saved a store profile yet.")).toBeTruthy();
    expect(screen.getByText("No history recorded.")).toBeTruthy();
  });

  it("says not found for an unknown or still-in-KYC seller, without a retry", async () => {
    serve({ admin_seller_detail: async () => ({ data: null, error: { message: "not_found" } }) });
    renderApp(`/sellers/${ID}`);
    expect(await screen.findByText("Seller not found.")).toBeTruthy();
    expect(screen.getByText(/find it in the KYC queue/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("says forbidden for a caller without the permission", async () => {
    serve({ admin_seller_detail: async () => ({ data: null, error: { message: "forbidden" } }) });
    renderApp(`/sellers/${ID}`);
    expect(
      await screen.findByText("You do not have access to the sellers directory."),
    ).toBeTruthy();
  });
});
