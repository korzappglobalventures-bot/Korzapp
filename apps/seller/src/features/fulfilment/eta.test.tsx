import { screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { etaWindowValid } from "./eta-form";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "56240000-0000-7000-8000-000000000001";
const SHIP = "6f1f5a38-0000-4000-8000-000000000024";
const detail = {
  shipment_id: SHIP,
  order_no: "KZ-ETA123",
  status: "out_for_delivery",
  delivery_mode: "SELF",
  payment_method: "prepaid",
  cod_amount_paise: 0,
  total_paise: 40000,
  placed_at: "2026-12-11T10:00:00Z",
  items: [{ title: "Blue Pot", qty: 1, unit_price_paise: 40000, line_total_paise: 40000 }],
};
const actions = {
  shipment_id: SHIP,
  status: "out_for_delivery",
  delivery_mode: "SELF",
  is_made_to_order: false,
  has_pack_proof: true,
  pack_proof_path: null,
  next: ["confirm_delivery"],
  dispatch_supported: true,
  has_invoice: true,
  timeline: [],
};

function serve(eta: { from: string; to: string } | null, etaError = false) {
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "get_seller_order") return { data: detail, error: null };
    if (name === "seller_shipment_actions") return { data: actions, error: null };
    if (name === "seller_get_delivery_eta")
      return etaError
        ? { data: null, error: { message: "not_found" } }
        : { data: { shipment_id: SHIP, eta }, error: null };
    if (name === "seller_set_delivery_eta" || name === "seller_clear_delivery_eta")
      return { data: { shipment_id: SHIP, eta: null }, error: null };
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("etaWindowValid", () => {
  it("needs both times, to after from, at most 12 hours", () => {
    expect(etaWindowValid("2026-12-24T10:00", "2026-12-24T12:00")).toBe(true);
    expect(etaWindowValid("2026-12-24T10:00", "2026-12-24T09:00")).toBe(false);
    expect(etaWindowValid("2026-12-24T10:00", "2026-12-24T23:00")).toBe(false);
    expect(etaWindowValid("", "2026-12-24T12:00")).toBe(false);
  });
});

describe("expected delivery window form", () => {
  it("saves a window for a SELF shipment that is out for delivery", async () => {
    serve(null);
    renderApp(`/orders/${SHIP}`);
    expect(await screen.findByText("No time window is set.", {}, { timeout: 5000 })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-12-24T16:00" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-12-24T18:00" } });
    await userEvent.click(screen.getByRole("button", { name: "Save time window" }));
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith(
        "seller_set_delivery_eta",
        expect.objectContaining({ p_shipment_id: SHIP }),
      ),
    );
  });

  it("shows the current window and removes it", async () => {
    serve({ from: "2026-12-24T10:30:00Z", to: "2026-12-24T12:30:00Z" });
    renderApp(`/orders/${SHIP}`);
    await userEvent.click(
      await screen.findByRole("button", { name: "Remove time window" }, { timeout: 5000 }),
    );
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith(
        "seller_clear_delivery_eta",
        expect.objectContaining({ p_shipment_id: SHIP }),
      ),
    );
  });

  it("renders nothing when the read fails", async () => {
    serve(null, true);
    renderApp(`/orders/${SHIP}`);
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith("seller_get_delivery_eta", expect.anything()),
    );
    expect(screen.queryByText("Expected delivery time")).toBeNull();
  });
});
