import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { mapPickupAddressError } from "./errors";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "5e600000-0000-7000-8000-000000000001";
const delivery = {
  seller_id: SELLER,
  self_enabled: false,
  pickup_enabled: false,
  self_fee_paise: null,
  self_free_above_paise: null,
  pickup_hours: null,
  self_fee_cap_paise: null,
  zone_count: 0,
  cutoff_time: null,
  slots: null,
  zones: [],
  fee_cap_is_tbd: true,
  has_pickup_address: false,
  version: 0,
  can_edit: true,
};
const none = (over: Record<string, unknown> = {}) => ({
  seller_id: SELLER,
  label: null,
  address: null,
  pincode: null,
  version: 0,
  has_address: false,
  can_edit: true,
  updated_at: null,
  ...over,
});
const saved = (over: Record<string, unknown> = {}) =>
  none({
    label: "Main pickup",
    address: { line1: "12 Market Rd", city: "Kota", state_code: "08", state: "Rajasthan" },
    pincode: "302001",
    version: 1,
    has_address: true,
    ...over,
  });

type Handler = (args: Record<string, unknown>) => unknown;
function serve(handlers: Record<string, Handler>) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "get_delivery_settings") return { data: delivery, error: null };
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

describe("mapPickupAddressError", () => {
  it("maps server codes and never shows raw text", () => {
    expect(mapPickupAddressError(new Error("stale_version"))).toBe("stale");
    expect(mapPickupAddressError(new Error("invalid_input"))).toBe("invalid");
    expect(mapPickupAddressError(new Error("seller_not_active"))).toBe("notActive");
    expect(mapPickupAddressError(new Error("location_not_served"))).toBe("locationNotServed");
    expect(mapPickupAddressError(new Error("Failed to fetch"))).toBe("network");
    expect(mapPickupAddressError(new Error("whatever"))).toBe("unknown");
  });
});

describe("pickup address card", () => {
  it("adds a first address: sends version 0, trimmed fields and the chosen state", async () => {
    serve({
      get_pickup_address: () => none(),
      set_pickup_address: () => saved(),
    });
    const user = userEvent.setup();
    renderApp("/settings/delivery");
    expect(await screen.findByText(/have not added a pickup address yet/)).toBeTruthy();
    await user.type(screen.getByLabelText(/^Address line 1/), "  12 Market Rd ");
    await user.selectOptions(screen.getByLabelText(/^City/), "Kota");
    await user.selectOptions(screen.getByLabelText(/^State/), "08");
    await user.type(screen.getByLabelText(/^PIN code/), "302001");
    await user.click(screen.getByRole("button", { name: "Save pickup address" }));
    await waitFor(() => expect(calls("set_pickup_address")).toHaveLength(1));
    expect(calls("set_pickup_address")[0]![1]).toMatchObject({
      p_seller_id: SELLER,
      p_expected_version: 0,
      p_label: "Main pickup",
      p_address: { line1: "12 Market Rd", city: "Kota", state_code: "08", state: "Rajasthan" },
      p_pincode: "302001",
    });
    expect((await screen.findAllByText("Pickup address saved.")).length).toBeGreaterThan(0);
  });

  it("will not save a short address, an empty state or a bad PIN code", async () => {
    serve({ get_pickup_address: () => none() });
    const user = userEvent.setup();
    renderApp("/settings/delivery");
    await user.type(await screen.findByLabelText(/^Address line 1/), "ab");
    await user.type(screen.getByLabelText(/^PIN code/), "012345");
    await user.click(screen.getByRole("button", { name: "Save pickup address" }));
    expect(await screen.findByText("Enter the address (3 to 120 characters).")).toBeTruthy();
    expect(screen.getByText("Korza currently serves Kota, Rajasthan only.")).toBeTruthy();
    expect(screen.getByText("Choose the state.")).toBeTruthy();
    expect(screen.getByText("Enter a valid 6-digit PIN code.")).toBeTruthy();
    expect(calls("set_pickup_address")).toHaveLength(0);
  });

  it("edits an existing address, sending the version it loaded", async () => {
    serve({
      get_pickup_address: () => saved(),
      set_pickup_address: () =>
        saved({
          version: 2,
          address: { line1: "99 New St", city: "Jaipur", state_code: "08", state: "Rajasthan" },
        }),
    });
    const user = userEvent.setup();
    renderApp("/settings/delivery");
    const line1 = await screen.findByDisplayValue("12 Market Rd");
    await user.clear(line1);
    await user.type(line1, "99 New St");
    await user.click(screen.getByRole("button", { name: "Save pickup address" }));
    await waitFor(() => expect(calls("set_pickup_address")).toHaveLength(1));
    expect(calls("set_pickup_address")[0]![1]).toMatchObject({
      p_expected_version: 1,
      p_label: "Main pickup",
      p_address: { line1: "99 New St", city: "Kota", state_code: "08", state: "Rajasthan" },
    });
    expect((await screen.findAllByText("Pickup address saved.")).length).toBeGreaterThan(0);
  });

  it("shows a plain message, not raw server text, when the save fails", async () => {
    serve({
      get_pickup_address: () => saved(),
      set_pickup_address: () => new Error("stale_version"),
    });
    const user = userEvent.setup();
    renderApp("/settings/delivery");
    await screen.findByDisplayValue("12 Market Rd");
    await user.click(screen.getByRole("button", { name: "Save pickup address" }));
    expect(await screen.findByText(/This address changed/)).toBeTruthy();
    expect(screen.queryByText("stale_version")).toBeNull();
  });

  it("is read only, with no save button, before the store is approved", async () => {
    serve({ get_pickup_address: () => saved({ can_edit: false }) });
    renderApp("/settings/delivery");
    expect(await screen.findByText(/once your store is approved/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save pickup address" })).toBeNull();
    expect((screen.getByLabelText(/^Address line 1/) as HTMLInputElement).disabled).toBe(true);
  });

  it("shows an error with retry when the address cannot be loaded", async () => {
    serve({ get_pickup_address: () => new Error("boom") });
    renderApp("/settings/delivery");
    expect(
      await screen.findByText("Could not load your pickup address", {}, { timeout: 4000 }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});
