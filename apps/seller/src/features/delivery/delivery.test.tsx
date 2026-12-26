import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { mapDeliveryError } from "./errors";
import { parsePincodes } from "./zones";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "5e600000-0000-7000-8000-000000000001";
const settings = (over: Record<string, unknown> = {}) => ({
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
  has_pickup_address: true,
  version: 0,
  can_edit: true,
  ...over,
});

type Handler = (args: Record<string, unknown>) => unknown;
function serve(handlers: Record<string, Handler>) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "get_pickup_address" && !handlers[name])
      return {
        data: {
          seller_id: SELLER,
          label: "Main pickup",
          address: { line1: "12 Market Rd", city: "Jaipur", state_code: "08", state: "Rajasthan" },
          pincode: "302001",
          version: 1,
          has_address: true,
          can_edit: true,
          updated_at: null,
        },
        error: null,
      };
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

describe("mapDeliveryError", () => {
  it("maps server codes", () => {
    expect(mapDeliveryError(new Error("fee_above_cap"))).toBe("feeAboveCap");
    expect(mapDeliveryError(new Error("stale_version"))).toBe("stale");
    expect(mapDeliveryError(new Error("no_warehouse"))).toBe("noWarehouse");
    expect(mapDeliveryError(new Error("Failed to fetch"))).toBe("network");
  });
});

describe("delivery settings", () => {
  it("turns SELF on with a fee, sending paise and the version it loaded", async () => {
    serve({
      get_delivery_settings: () => settings(),
      set_delivery_settings: () =>
        settings({
          self_enabled: true,
          self_fee_paise: 4000,
          self_free_above_paise: 50000,
          version: 1,
        }),
    });
    const user = userEvent.setup();
    renderApp("/settings/delivery");
    await user.click(await screen.findByLabelText("I deliver orders myself"));
    await user.type(screen.getByLabelText(/Delivery fee/), "40");
    await user.type(screen.getByLabelText(/Free delivery above/), "500");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(calls("set_delivery_settings")).toHaveLength(1));
    expect(calls("set_delivery_settings")[0]![1]).toMatchObject({
      p_seller_id: SELLER,
      p_expected_version: 0,
      p_patch: { self_enabled: true, self_fee_paise: 4000, self_free_above_paise: 50000 },
    });
    // beside the button and in a toast
    expect((await screen.findAllByText("Settings saved.")).length).toBeGreaterThan(0);
  });

  it("shows the save bar only when the form has changes, and keeps room under the last field", async () => {
    serve({ get_delivery_settings: () => settings() });
    const user = userEvent.setup();
    renderApp("/settings/delivery");
    const toggle = await screen.findByLabelText("I deliver orders myself");
    expect(screen.queryByTestId("delivery-save-bar")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save settings" })).toBeNull();
    await user.click(toggle);
    const bar = await screen.findByTestId("delivery-save-bar");
    expect(bar.className).toContain("sticky");
    // A real button, in the tab order after the form (not tabindex -1, not hidden).
    const save = within(bar).getByRole("button", { name: "Save settings" });
    expect(save.getAttribute("tabindex")).not.toBe("-1");
    expect(save.getAttribute("form")).toBeTruthy();
    // The page leaves space so the bar never covers the last field.
    expect(bar.closest(".pb-24")).not.toBeNull();
    // Undoing the change hides the bar again.
    await user.click(toggle);
    await waitFor(() => expect(screen.queryByTestId("delivery-save-bar")).toBeNull());
  });

  it("will not save SELF without a fee, and says the area is not set", async () => {
    serve({ get_delivery_settings: () => settings() });
    const user = userEvent.setup();
    renderApp("/settings/delivery");
    await user.click(await screen.findByLabelText("I deliver orders myself"));
    expect(screen.getByText(/delivery area is not set yet/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText("Enter a delivery fee (0 for free).")).toBeTruthy();
    expect(screen.getByLabelText(/^Delivery fee/)).toBe(document.activeElement);
    expect(calls("set_delivery_settings")).toHaveLength(0);
  });

  it("shows the Korzapp fee cap when one is configured, and explains a refusal", async () => {
    serve({
      get_delivery_settings: () =>
        settings({
          self_enabled: true,
          self_fee_paise: 3000,
          version: 1,
          self_fee_cap_paise: 5000,
        }),
      set_delivery_settings: () => new Error("fee_above_cap"),
    });
    const user = userEvent.setup();
    renderApp("/settings/delivery");
    expect(await screen.findByText(/Korzapp allows up to/)).toBeTruthy();
    const fee = screen.getByLabelText(/Delivery fee/);
    await user.clear(fee);
    await user.type(fee, "60");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText("This fee is above what Korzapp allows.")).toBeTruthy();
  });

  it("shows no cap text while the client has not set one", async () => {
    serve({
      get_delivery_settings: () => settings({ self_enabled: true, self_fee_paise: 0, version: 1 }),
    });
    renderApp("/settings/delivery");
    expect(await screen.findByText(/Enter 0 for free delivery/)).toBeTruthy();
    expect(screen.queryByText(/Korzapp allows up to/)).toBeNull();
  });

  it("saves pickup hours for the days that are ticked", async () => {
    serve({
      get_delivery_settings: () => settings(),
      set_delivery_settings: () => settings({ pickup_enabled: true, version: 1 }),
    });
    const user = userEvent.setup();
    renderApp("/settings/delivery");
    await user.click(await screen.findByLabelText("Customers can collect from my shop"));
    await user.click(screen.getByLabelText("Monday"));
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(calls("set_delivery_settings")).toHaveLength(1));
    const patch = (calls("set_delivery_settings")[0]![1] as { p_patch: Record<string, unknown> })
      .p_patch;
    expect(patch.pickup_enabled).toBe(true);
    expect(patch.pickup_hours).toMatchObject({
      mon: { open: "10:00", close: "18:00" },
      tue: null,
      sun: null,
    });
  });

  it("asks for at least one open day before calling the server", async () => {
    serve({ get_delivery_settings: () => settings() });
    const user = userEvent.setup();
    renderApp("/settings/delivery");
    await user.click(await screen.findByLabelText("Customers can collect from my shop"));
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText(/at least one open day/)).toBeTruthy();
    expect(calls("set_delivery_settings")).toHaveLength(0);
  });

  it("is read only before the store is approved", async () => {
    serve({ get_delivery_settings: () => settings({ can_edit: false }) });
    renderApp("/settings/delivery");
    expect(await screen.findByText(/once your store is approved/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save settings" })).toBeNull();
    expect((screen.getByLabelText("I deliver orders myself") as HTMLInputElement).disabled).toBe(
      true,
    );
  });

  it("says once, under the title, that settings and pickup address are closed for changes", async () => {
    serve({
      get_delivery_settings: () => settings({ can_edit: false }),
      get_pickup_address: () => ({
        seller_id: SELLER,
        label: "Main pickup",
        address: { line1: "12 Market Rd", city: "Jaipur", state_code: "08", state: "Rajasthan" },
        pincode: "302001",
        version: 1,
        has_address: true,
        can_edit: false,
        updated_at: null,
      }),
    });
    renderApp("/settings/delivery");
    expect(
      await screen.findByText(
        "You can change delivery settings and your pickup address once your store is approved.",
      ),
    ).toBeTruthy();
    expect(screen.queryAllByText(/once your store is approved/)).toHaveLength(1);
  });

  it("shows the amount an area without its own fee uses", async () => {
    serve({
      get_delivery_settings: () =>
        settings({
          self_enabled: true,
          self_fee_paise: 3000,
          zone_count: 1,
          zones: [
            { id: "z1", name: "Old city", pincodes: ["302001"], fee_paise: null, active: true },
          ],
        }),
    });
    renderApp("/settings/delivery");
    expect(await screen.findByText("Uses your delivery fee (₹30)")).toBeTruthy();
  });

  it("shows the pickup address card, pre-filled, above the settings", async () => {
    serve({ get_delivery_settings: () => settings() });
    renderApp("/settings/delivery");
    expect(await screen.findByDisplayValue("12 Market Rd")).toBeTruthy();
    expect(screen.getByDisplayValue("302001")).toBeTruthy();
  });

  it("shows an error, with retry, when the load fails", async () => {
    serve({ get_delivery_settings: () => new Error("boom") });
    renderApp("/settings/delivery");
    expect(
      await screen.findByText("Could not load your delivery settings", {}, { timeout: 4000 }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});

describe("zones, cut-off and slots", () => {
  it("parses pincodes and maps the new codes", () => {
    expect(parsePincodes("302001, 302002 302001")).toEqual(["302001", "302002"]);
    expect(parsePincodes("012345")).toBeNull();
    expect(parsePincodes("")).toBeNull();
    expect(mapDeliveryError(new Error("duplicate_zone"))).toBe("duplicateZone");
    expect(mapDeliveryError(new Error("pincode_in_other_zone"))).toBe("pincodeInOtherZone");
  });

  it("shows no internal note about the fee cap while no cap is set", async () => {
    serve({ get_delivery_settings: () => settings() });
    renderApp("/settings/delivery");
    expect(await screen.findByText("Delivery areas")).toBeTruthy();
    expect(screen.queryByText(/\[TBD/)).toBeNull();
  });

  it("adds a zone with its pincodes and fee in paise", async () => {
    const zone = {
      id: "z1",
      name: "Old city",
      pincodes: ["302001", "302002"],
      fee_paise: 3000,
      active: true,
    };
    serve({
      get_delivery_settings: () => settings(),
      upsert_self_delivery_zone: () => settings({ zones: [zone], zone_count: 1 }),
    });
    const user = userEvent.setup();
    renderApp("/settings/delivery");
    await user.click(await screen.findByRole("button", { name: "Add a delivery area" }));
    await user.type(screen.getByLabelText(/^Area name/), "Old city");
    await user.type(screen.getByLabelText(/^PIN codes/), "302001, 302002");
    await user.type(screen.getByLabelText(/Fee for this area/), "30");
    await user.click(screen.getByRole("button", { name: "Save area" }));
    await waitFor(() => expect(calls("upsert_self_delivery_zone")).toHaveLength(1));
    expect(calls("upsert_self_delivery_zone")[0]![1]).toMatchObject({
      p_seller_id: SELLER,
      p_zone_id: null,
      p_name: "Old city",
      p_pincodes: ["302001", "302002"],
      p_fee_paise: 3000,
      p_active: true,
    });
    expect(await screen.findByText("302001, 302002")).toBeTruthy();
  });

  it("refuses a bad pincode before calling the server", async () => {
    serve({ get_delivery_settings: () => settings() });
    const user = userEvent.setup();
    renderApp("/settings/delivery");
    await user.click(await screen.findByRole("button", { name: "Add a delivery area" }));
    await user.type(screen.getByLabelText(/^Area name/), "Old city");
    await user.type(screen.getByLabelText(/^PIN codes/), "12345");
    await user.click(screen.getByRole("button", { name: "Save area" }));
    expect(await screen.findByText("Enter valid six-digit PIN codes.")).toBeTruthy();
    expect(calls("upsert_self_delivery_zone")).toHaveLength(0);
  });

  it("deletes a zone only after the confirmation dialog", async () => {
    const zone = {
      id: "z1",
      name: "Old city",
      pincodes: ["302001"],
      fee_paise: null,
      active: true,
    };
    serve({
      get_delivery_settings: () => settings({ zones: [zone], zone_count: 1 }),
      delete_self_delivery_zone: () => settings(),
    });
    const user = userEvent.setup();
    renderApp("/settings/delivery");
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    expect(calls("delete_self_delivery_zone")).toHaveLength(0);
    await user.click(await screen.findByRole("button", { name: "Delete area" }));
    await waitFor(() => expect(calls("delete_self_delivery_zone")).toHaveLength(1));
    expect(calls("delete_self_delivery_zone")[0]![1]).toMatchObject({ p_zone_id: "z1" });
  });

  it("offers Undo after a zone is deleted and creates the same area again", async () => {
    const zone = {
      id: "z1",
      name: "Old city",
      pincodes: ["302001", "302002"],
      fee_paise: 2500,
      active: true,
    };
    serve({
      get_delivery_settings: () => settings({ zones: [zone], zone_count: 1 }),
      delete_self_delivery_zone: () => settings(),
      upsert_self_delivery_zone: () => settings({ zones: [{ ...zone, id: "z2" }], zone_count: 1 }),
    });
    const user = userEvent.setup();
    renderApp("/settings/delivery");
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    await user.click(await screen.findByRole("button", { name: "Delete area" }));
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(calls("upsert_self_delivery_zone")).toHaveLength(1));
    expect(calls("upsert_self_delivery_zone")[0]![1]).toMatchObject({
      p_zone_id: null,
      p_name: "Old city",
      p_pincodes: ["302001", "302002"],
      p_fee_paise: 2500,
    });
  });

  it("saves a cut-off and a slot through the settings patch", async () => {
    serve({
      get_delivery_settings: () => settings(),
      set_delivery_settings: () => settings({ version: 1 }),
    });
    const user = userEvent.setup();
    renderApp("/settings/delivery");
    const cutoff = await screen.findByLabelText("Order cut-off time");
    await user.type(cutoff, "1630");
    await user.click(screen.getByRole("button", { name: "Add a slot" }));
    await user.type(screen.getByLabelText("Slot 1 name"), "Morning");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(calls("set_delivery_settings")).toHaveLength(1));
    expect(calls("set_delivery_settings")[0]![1]).toMatchObject({
      p_patch: { cutoff_time: "16:30", slots: [{ label: "Morning", from: "09:00", to: "13:00" }] },
    });
  });

  it("blocks overlapping slots", async () => {
    serve({
      get_delivery_settings: () =>
        settings({
          slots: [
            { label: "A", from: "09:00", to: "13:00" },
            { label: "B", from: "12:00", to: "15:00" },
          ],
        }),
    });
    const user = userEvent.setup();
    renderApp("/settings/delivery");
    // The save bar shows once the form is changed.
    await user.type(await screen.findByLabelText("Slot 2 name"), "x");
    await user.click(await screen.findByRole("button", { name: "Save settings" }));
    expect(await screen.findByText(/no overlap with another slot/)).toBeTruthy();
    expect(calls("set_delivery_settings")).toHaveLength(0);
  });
});
