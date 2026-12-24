import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { cleanHours } from "./pickup-hours-card";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "5e250000-0000-7000-8000-000000000001";

function serve(hours: Record<string, string>, error = false) {
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "my_seller_access")
      return { data: { seller_count: 1, agent_only: false }, error: null };
    if (name === "seller_get_pickup_hours")
      return error
        ? { data: null, error: { message: "not_found" } }
        : { data: { hours }, error: null };
    if (name === "seller_set_pickup_hours") return { data: { hours: {} }, error: null };
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("cleanHours", () => {
  it("drops empty days and trims", () => {
    expect(cleanHours({ mon: " 9 to 6 ", tue: "  ", wed: "" })).toEqual({ mon: "9 to 6" });
  });
});

describe("pickup hours card", () => {
  it("saves one weekday", async () => {
    serve({ mon: "9 am to 6 pm" });
    renderApp("/settings/store");
    const tue = await screen.findByLabelText("Tuesday", {}, { timeout: 5000 });
    await userEvent.type(tue, "Closed");
    await userEvent.click(screen.getByRole("button", { name: "Save pickup hours" }));
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith(
        "seller_set_pickup_hours",
        expect.objectContaining({ p_hours: { mon: "9 am to 6 pm", tue: "Closed" } }),
      ),
    );
  });

  it("refuses a line that is too long", async () => {
    serve({});
    renderApp("/settings/store");
    const mon = await screen.findByLabelText("Monday", {}, { timeout: 5000 });
    await userEvent.type(mon, "x".repeat(41));
    expect(screen.getByText(/At most 40/)).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Save pickup hours" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("renders nothing when the read fails", async () => {
    serve({}, true);
    renderApp("/settings/store");
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith("seller_get_pickup_hours", expect.anything()),
    );
    expect(screen.queryByText("Pickup hours")).toBeNull();
  });
});
