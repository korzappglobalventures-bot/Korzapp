import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

let holidays: unknown[] = [];
let bands: unknown[] = [];
let pins: { pincode: string; note: string | null; added_at: string; by_you: boolean }[] = [];
let failWith: string | null = null;
let allowed = true;
const calls = (n: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === n);

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  holidays = [];
  bands = [];
  pins = [];
  failWith = null;
  allowed = true;
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "holds_permission")
      return {
        data: allowed || (args as { p_key: string }).p_key !== "platform.lists.manage",
        error: null,
      };
    if (name === "admin_holidays_list")
      return { data: { limit: 400, items: holidays }, error: null };
    if (name === "admin_fee_bands_list") return { data: { limit: 50, items: bands }, error: null };
    if (name === "admin_pincodes_list")
      return { data: { items: pins, next: null, total: pins.length, limit: 30000 }, error: null };
    if (name === "admin_pincodes_add") {
      if (failWith) return { data: null, error: { message: failWith } };
      const n = (args as { p_pincodes: string[] }).p_pincodes.length;
      return { data: { added: n, already_there: 0, invalid: [], invalid_count: 0 }, error: null };
    }
    if (name === "admin_pincode_remove") return { data: { removed: true }, error: null };
    if (/^admin_(holiday|fee_band)_(save|delete)$/.test(name)) {
      if (failWith) return { data: null, error: { message: failWith } };
      return { data: { ok: true }, error: null };
    }
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
});

describe("holidays", () => {
  it("says nothing reads the calendar and starts empty", async () => {
    renderApp("/platform-lists");
    expect(await screen.findByText("No holidays yet")).toBeTruthy();
    expect(screen.getByText(/Nothing reads this calendar yet/)).toBeTruthy();
  });

  it("needs a date and a name, then saves", async () => {
    const user = userEvent.setup();
    renderApp("/platform-lists");
    await user.click(await screen.findByRole("button", { name: "Add holiday" }));
    expect(await screen.findByText("Choose a date.")).toBeTruthy();
    expect(calls("admin_holiday_save")).toHaveLength(0);
    await user.type(screen.getByLabelText(/^Date/), "2027-01-26");
    await user.click(screen.getByRole("button", { name: "Add holiday" }));
    expect(await screen.findByText("Write a name of at least 2 characters.")).toBeTruthy();
    await user.type(screen.getByLabelText(/^Name/), "Republic Day");
    await user.click(screen.getByRole("button", { name: "Add holiday" }));
    await waitFor(() => expect(calls("admin_holiday_save")).toHaveLength(1));
    expect(calls("admin_holiday_save")[0]![1]).toEqual({
      p_id: null,
      p_on_date: "2027-01-26",
      p_name: "Republic Day",
      p_note: null,
    });
  });

  it("explains a taken date", async () => {
    failWith = "date_taken";
    const user = userEvent.setup();
    renderApp("/platform-lists");
    await user.type(await screen.findByLabelText(/^Date/), "2027-01-26");
    await user.type(screen.getByLabelText(/^Name/), "Republic Day");
    await user.click(screen.getByRole("button", { name: "Add holiday" }));
    expect(await screen.findByText("There is already a holiday on that date.")).toBeTruthy();
  });

  it("deletes only with a reason", async () => {
    holidays = [
      { id: "h1", on_date: "2027-01-26", name: "Republic Day", note: null, by_you: true },
    ];
    const user = userEvent.setup();
    renderApp("/platform-lists");
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(await within(dialog).findByText(/Write a reason of at least 5 characters/)).toBeTruthy();
    expect(calls("admin_holiday_delete")).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/Reason/), "entered by mistake");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(calls("admin_holiday_delete")).toHaveLength(1));
    expect(calls("admin_holiday_delete")[0]![1]).toEqual({
      p_id: "h1",
      p_reason: "entered by mistake",
    });
  });
});

describe("fee bands", () => {
  const open = async () => {
    const user = userEvent.setup();
    renderApp("/platform-lists?tab=bands");
    return user;
  };

  it("sends rupees as paise and an empty top as no upper end", async () => {
    const user = await open();
    await user.type(await screen.findByLabelText(/^Name/), "Large");
    await user.type(screen.getByLabelText(/^From order value/), "1500");
    await user.type(screen.getByLabelText(/^Delivery fee/), "0");
    await user.click(screen.getByRole("button", { name: "Add band" }));
    await waitFor(() => expect(calls("admin_fee_band_save")).toHaveLength(1));
    expect(calls("admin_fee_band_save")[0]![1]).toEqual({
      p_id: null,
      p_name: "Large",
      p_min_paise: 150000,
      p_max_paise: null,
      p_fee_paise: 0,
      p_note: null,
    });
  });

  it("refuses a top that is not above the start before calling the server", async () => {
    const user = await open();
    await user.type(await screen.findByLabelText(/^Name/), "Small");
    await user.type(screen.getByLabelText(/^From order value/), "500");
    await user.type(screen.getByLabelText(/^Up to/), "400");
    await user.type(screen.getByLabelText(/^Delivery fee/), "40");
    await user.click(screen.getByRole("button", { name: "Add band" }));
    expect(await screen.findByText("This must be more than the start amount.")).toBeTruthy();
    expect(calls("admin_fee_band_save")).toHaveLength(0);
  });

  it("explains an overlap in words", async () => {
    failWith = "band_overlap";
    const user = await open();
    await user.type(await screen.findByLabelText(/^Name/), "Small");
    await user.type(screen.getByLabelText(/^From order value/), "0");
    await user.type(screen.getByLabelText(/^Delivery fee/), "40");
    await user.click(screen.getByRole("button", { name: "Add band" }));
    expect(await screen.findByText(/overlaps another band/)).toBeTruthy();
  });

  it("lists the bands with their range and fee", async () => {
    bands = [
      {
        id: "b1",
        name: "Small",
        min_paise: 0,
        max_paise: 50000,
        fee_paise: 4000,
        note: null,
        by_you: true,
      },
    ];
    await open();
    expect(await screen.findByText(/₹0 up to ₹500 · fee ₹40/)).toBeTruthy();
  });
});

describe("pincode lists", () => {
  it("says nothing reads the served list and starts empty", async () => {
    renderApp("/platform-lists?tab=served");
    expect(await screen.findByText("No pincodes yet")).toBeTruthy();
    expect(screen.getByText(/Nothing reads this list yet/)).toBeTruthy();
  });

  it("needs something pasted, then sends only the valid pincodes and counts the rest as skipped", async () => {
    const user = userEvent.setup();
    renderApp("/platform-lists?tab=cod");
    await user.click(await screen.findByRole("button", { name: "Add pincodes" }));
    expect(await screen.findByText("Paste at least one pincode.")).toBeTruthy();
    expect(calls("admin_pincodes_add")).toHaveLength(0);
    await user.type(screen.getByLabelText(/^Pincodes/), "324001, 324002 324001\n012345 abc");
    await user.click(screen.getByRole("button", { name: "Add pincodes" }));
    await waitFor(() => expect(calls("admin_pincodes_add")).toHaveLength(1));
    expect(calls("admin_pincodes_add")[0]![1]).toEqual({
      p_kind: "cod",
      p_pincodes: ["324001", "324002"],
      p_note: null,
    });
    expect(
      await screen.findByText(/2 added, 0 already in the list, 2 not valid and skipped/),
    ).toBeTruthy();
  });

  it("removes one pincode with a reason", async () => {
    pins = [{ pincode: "324001", note: null, added_at: "2026-12-01T01:00:00Z", by_you: true }];
    const user = userEvent.setup();
    renderApp("/platform-lists?tab=served");
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Reason/), "entered by mistake");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(calls("admin_pincode_remove")).toHaveLength(1));
    expect(calls("admin_pincode_remove")[0]![1]).toEqual({
      p_kind: "served",
      p_pincode: "324001",
      p_reason: "entered by mistake",
    });
  });

  it("explains a full list", async () => {
    failWith = "list_limit";
    const user = userEvent.setup();
    renderApp("/platform-lists?tab=served");
    await user.type(await screen.findByLabelText(/^Pincodes/), "324001");
    await user.click(screen.getByRole("button", { name: "Add pincodes" }));
    expect(await screen.findByText("The list is full.")).toBeTruthy();
  });
});

describe("access", () => {
  it("shows the forbidden state without the key", async () => {
    allowed = false;
    renderApp("/platform-lists");
    expect(await screen.findByText("You do not have access to this desk")).toBeTruthy();
    expect(calls("admin_holidays_list")).toHaveLength(0);
  });
});
