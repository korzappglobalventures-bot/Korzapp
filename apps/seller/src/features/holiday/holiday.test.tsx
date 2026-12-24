import { screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { holidayDatesValid } from "./holiday-card";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "5e240000-0000-7000-8000-000000000001";

function serve(holiday: unknown, opts: { error?: boolean; agent?: boolean } = {}) {
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "my_seller_access")
      return { data: { seller_count: 1, agent_only: opts.agent === true }, error: null };
    if (name === "seller_get_holiday")
      return opts.error
        ? { data: null, error: { message: "not_found" } }
        : { data: holiday, error: null };
    if (name === "seller_set_holiday" || name === "seller_end_holiday")
      return { data: {}, error: null };
    if (name === "get_delivery_settings" || name === "seller_get_delivery_settings")
      return { data: null, error: { message: "unexpected" } };
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("holidayDatesValid", () => {
  it("needs two dates and to not before from", () => {
    expect(holidayDatesValid("2026-12-25", "2026-12-25")).toBe(true);
    expect(holidayDatesValid("2026-12-25", "2026-12-24")).toBe(false);
    expect(holidayDatesValid("", "2026-12-24")).toBe(false);
  });
});

describe("holiday card", () => {
  it("saves a holiday with the days and a note", async () => {
    serve(null);
    renderApp("/settings/delivery");
    expect(await screen.findByText("No holiday is set.", {}, { timeout: 5000 })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("First day closed"), {
      target: { value: "2026-12-30" },
    });
    fireEvent.change(screen.getByLabelText("Last day closed"), { target: { value: "2027-01-02" } });
    await userEvent.type(screen.getByLabelText(/Message for customers/), "Back soon");
    await userEvent.click(screen.getByRole("button", { name: "Save holiday" }));
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith(
        "seller_set_holiday",
        expect.objectContaining({
          p_from_day: "2026-12-30",
          p_to_day: "2027-01-02",
          p_message: "Back soon",
        }),
      ),
    );
  });

  it("shows a running holiday and ends it early", async () => {
    serve({
      from_day: "2026-12-20",
      to_day: "2027-01-02",
      message: null,
      ended: false,
      active: true,
      upcoming: false,
      over: false,
    });
    renderApp("/settings/delivery");
    expect(
      await screen.findByText(/on holiday from 2026-12-20 to 2027-01-02/, {}, { timeout: 5000 }),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "End holiday now" }));
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith(
        "seller_end_holiday",
        expect.objectContaining({}),
      ),
    );
  });

  it("renders nothing when the read fails", async () => {
    serve(null, { error: true });
    renderApp("/settings/delivery");
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith("seller_get_holiday", expect.anything()),
    );
    expect(screen.queryByText("Store holiday")).toBeNull();
  });
});
