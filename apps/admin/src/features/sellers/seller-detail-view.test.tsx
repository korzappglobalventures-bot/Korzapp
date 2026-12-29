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
  cod_status: "disabled",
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

const VISITS = {
  can_add: true,
  items: [
    {
      id: "v1",
      visited_on: "2026-12-10",
      outcome: "follow_up",
      note: "Stock room is small, check again",
      created_at: "2026-12-10T08:00:00Z",
      by_name: "Asha",
      by_me: false,
    },
  ],
};

type Reply = Promise<{ data: unknown; error: unknown }>;
function serve(handlers: Record<string, (args: Record<string, unknown>) => Reply>) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "holds_permission") return { data: true, error: null };
    if (name === "admin_field_visits" && !handlers[name]) return { data: VISITS, error: null };
    // staff who may not moderate listings get the licence read refused, and the panel draws nothing
    if (name === "admin_seller_licences" && !handlers[name])
      return { data: null, error: { message: "forbidden" } };
    const h = handlers[name];
    return h
      ? h((args ?? {}) as Record<string, unknown>)
      : { data: null, error: { message: "unexpected rpc " + name } };
  });
}
const ok = (data: unknown) => async () => ({ data, error: null });
/** The value next to a fact's label (label-left / value-right rows). */
const fact = (label: string) =>
  screen.getByText(label, { selector: "dt" }).nextElementSibling?.textContent;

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
    expect(
      await screen.findByRole("heading", { level: 1, name: "Rangoli Home Studio" }),
    ).toBeTruthy();
    expect(screen.getByRole("link", { name: "All sellers" })).toBeTruthy(); // back link above the h1
    expect(fact("Legal name")).toBe("Rangoli Home Studio Pvt Ltd");
    expect(fact("GSTIN")).toBe("ending 1Z5A");
    expect(fact("Udyam number")).toBe("Not provided");
    expect(fact("PAN")).toBe("ending K12Z");
    expect(screen.getByText("Verified, ending 4321")).toBeTruthy();
    expect(screen.getByText(/Badge valid to/)).toBeTruthy();
    expect(screen.getByText("Block prints")).toBeTruthy();
    expect(screen.getByText(/Draft 1 · In review 0 · Published 4/)).toBeTruthy();
    expect(fact("Orders in the last 30 days")).toBe("7");
    expect(fact("Shipments in the last 30 days")).toBe("5");
    expect(fact("Open grievances about this seller")).toBe("1");
    expect(fact("Open support tickets raised by this seller")).toBe("2");
    expect(screen.getByText("Application approved")).toBeTruthy();
    expect(screen.getByText("Documents match")).toBeTruthy();
    expect(screen.getByText("Verified Maker request: approved")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open KYC review" }).getAttribute("href")).toBe(
      `/kyc/${ID}`,
    );
  });

  it("shows the shop's FSSAI number and who entered it, for staff who may moderate listings", async () => {
    serve({
      admin_seller_detail: ok(detail()),
      admin_seller_licences: ok({
        seller: { id: ID, display_name: "Rangoli Home Studio" },
        checklist: [
          {
            code: "fssai",
            name: "fssai",
            required: true,
            required_count: 1,
            categories: ["Food"],
            status: "unverified",
            number: "12345678901234",
            expires_on: null,
            note: null,
            entered_at: "2026-12-01T01:00:00Z",
            verified_at: null,
            verified_by_you: null,
            entered_by_shop: true,
          },
        ],
        codes: ["fssai"],
      }),
    });
    renderApp(`/sellers/${ID}`);
    expect(await screen.findByText("12345678901234")).toBeTruthy();
    expect(screen.getByText(/Entered by the shop's owner\./)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mark as verified" })).toBeTruthy();
  });

  it("draws no licence panel when the read is refused", async () => {
    serve({ admin_seller_detail: ok(detail()) });
    renderApp(`/sellers/${ID}`);
    await screen.findByRole("heading", { name: "Rangoli Home Studio" });
    expect(screen.queryByText(/^Licences of /)).toBeNull();
    expect(screen.queryByText("We could not load the licences.")).toBeNull();
  });

  it("asks the RPC for exactly this seller", async () => {
    serve({ admin_seller_detail: ok(detail()) });
    renderApp(`/sellers/${ID}`);
    await screen.findByRole("heading", { name: "Rangoli Home Studio" });
    expect(supabaseMock.rpc.mock.calls.filter((c) => c[0] === "admin_seller_detail")).toEqual([
      ["admin_seller_detail", { p_seller_id: ID }],
    ]);
  });

  it("has no mock element, no roadmap wording and no warn, hold or suspend button", async () => {
    serve({ admin_seller_detail: ok(detail()) });
    renderApp(`/sellers/${ID}`);
    await screen.findByRole("heading", { name: "Rangoli Home Studio" });
    expect(screen.queryByRole("button", { name: /warning|hold|suspend/i })).toBeNull();
    expect(screen.queryByText(/Mock data/i)).toBeNull();
    expect(screen.queryByText(/not available yet|not recorded yet/i)).toBeNull();
    expect(fact("State")).toBe("Rajasthan"); // the state's name, never the GST code
  });

  it("disables Delete with the reason when the page shows history; Close stays", async () => {
    serve({ admin_seller_detail: ok(detail()) });
    renderApp(`/sellers/${ID}`);
    await screen.findByRole("heading", { name: "Rangoli Home Studio" });
    const del = screen.getByRole("button", { name: "Delete seller" });
    expect(del.hasAttribute("disabled")).toBe(true);
    expect(screen.getByText(/Delete is not available/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close seller" }).hasAttribute("disabled")).toBe(
      false,
    );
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
    expect(await screen.findByRole("heading", { level: 1, name: "Seller not found" })).toBeTruthy();
    expect(screen.getAllByRole("main")).toHaveLength(1);
    expect(screen.getByText(/find it in the KYC queue/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("says forbidden for a caller without the permission", async () => {
    serve({ admin_seller_detail: async () => ({ data: null, error: { message: "forbidden" } }) });
    renderApp(`/sellers/${ID}`);
    expect(await screen.findByText("You do not have access to this desk")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("lists the field visits and logs a new one with the typed values", async () => {
    const add = vi.fn(async () => ({
      data: { ...VISITS, items: [{ ...VISITS.items[0], id: "v2", note: "Met the owner" }] },
      error: null,
    }));
    serve({ admin_seller_detail: ok(detail()), admin_field_visit_add: add });
    renderApp(`/sellers/${ID}`);
    expect(await screen.findByText("Stock room is small, check again")).toBeTruthy();
    expect(screen.getByText(/2026-12-10 · Visited, needs a follow-up/)).toBeTruthy();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Save visit" }));
    expect(add).not.toHaveBeenCalled(); // note too short
    expect(await screen.findByText("Write at least 3 characters.")).toBeTruthy();
    await user.selectOptions(screen.getByLabelText(/How it went/), "not_present");
    await user.type(screen.getByLabelText(/Note/), "Met the owner");
    await user.click(screen.getByRole("button", { name: "Save visit" }));
    await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
    const args = add.mock.calls[0] as unknown as [Record<string, unknown>];
    expect(args[0]).toMatchObject({
      p_seller_id: ID,
      p_outcome: "not_present",
      p_note: "Met the owner",
    });
    expect(await screen.findByText("Met the owner")).toBeTruthy();
  });

  it("hides the add form when the caller cannot log visits, and the panel when forbidden", async () => {
    serve({
      admin_seller_detail: ok(detail()),
      admin_field_visits: ok({ ...VISITS, can_add: false }),
    });
    const first = renderApp(`/sellers/${ID}`);
    expect(await screen.findByText("Stock room is small, check again")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save visit" })).toBeNull();
    first.unmount();
    serve({
      admin_seller_detail: ok(detail()),
      admin_field_visits: async () => ({ data: null, error: { message: "forbidden" } }),
    });
    renderApp(`/sellers/${ID}`);
    await screen.findByRole("heading", { name: "Rangoli Home Studio" });
    // the side nav of a staff member who holds the key also says "Field visits" (0271), so look for the panel heading
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Field visits" })).toBeNull());
  });
});
