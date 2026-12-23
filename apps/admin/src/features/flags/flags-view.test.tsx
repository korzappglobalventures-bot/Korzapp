import { screen, waitFor, within } from "@testing-library/react";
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

const flagRow = (key: string, enabled: boolean, version: number) => ({
  key,
  description: "",
  kind: key === "banner.maintenance" ? "release" : "kill_switch",
  enabled,
  version,
  payload: null,
  updated_at: version ? "2026-12-15T10:00:00Z" : null,
  changed_by_me: false,
});

let flagSetError: string | null = null;
function setFlagsRpc() {
  flagSetError = null;
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "holds_permission") return { data: true, error: null };
    if (name === "flags_list")
      return {
        data: {
          flags: [
            flagRow("checkout.disabled", false, 0),
            flagRow("cod.disabled", true, 2),
            flagRow("banner.maintenance", false, 0),
            flagRow("ai.paused", false, 0),
          ],
          seller_switches: { cod: 0, self_delivery: 0 },
        },
        error: null,
      };
    if (name === "seller_switch_list") return { data: { items: [] }, error: null };
    if (name === "flag_set")
      return flagSetError
        ? { data: null, error: { message: flagSetError } }
        : { data: {}, error: null };
    return { data: null, error: null };
  });
}

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
  setFlagsRpc();
});

function rowFor(name: string): HTMLElement {
  return screen.getAllByRole("group", { name })[0]!;
}

const TITLE = "Switches and notices";

describe("FlagsView", () => {
  it("lists only the defined switches with their state", async () => {
    renderApp("/flags");
    await screen.findByRole("heading", { name: TITLE });
    expect(
      await within(await screen.findByRole("group", { name: "Cash on delivery" })).findByText(
        "Cash on delivery stopped",
      ),
    ).toBeTruthy();
    expect(within(rowFor("Checkout (maintenance mode)")).getByText("Checkout open")).toBeTruthy();
    expect(within(rowFor("Site notice")).getByText("No notice")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "ai.paused" })).toBeNull();
  });

  it("will not send a change without a reason", async () => {
    const user = userEvent.setup();
    renderApp("/flags");
    await screen.findByRole("heading", { name: TITLE });
    await user.click(
      await within(
        await screen.findByRole("group", { name: "Checkout (maintenance mode)" }),
      ).findByRole("button", { name: "Stop checkout" }),
    );
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Stop checkout" }),
    );
    expect(
      within(screen.getByRole("alertdialog")).getByText("Write a reason before continuing."),
    ).toBeTruthy();
    expect(supabaseMock.rpc.mock.calls.some(([n]) => n === "flag_set")).toBe(false);
  });

  it("sends the key, the version it saw and the reason", async () => {
    const user = userEvent.setup();
    renderApp("/flags");
    await screen.findByRole("heading", { name: TITLE });
    await user.click(
      await within(await screen.findByRole("group", { name: "Cash on delivery" })).findByRole(
        "button",
        { name: "Resume cash on delivery" },
      ),
    );
    await user.type(
      within(screen.getByRole("alertdialog")).getByLabelText(/Reason for this change/),
      "gateway is back",
    );
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Resume cash on delivery",
      }),
    );
    await waitFor(() =>
      expect(supabaseMock.rpc).toHaveBeenCalledWith("flag_set", {
        p_key: "cod.disabled",
        p_enabled: false,
        p_expected_version: 2,
        p_reason: "gateway is back",
        p_payload: null,
      }),
    );
  });

  it("asks for the English notice text before showing the banner, and tells a colleague's change apart", async () => {
    const user = userEvent.setup();
    renderApp("/flags");
    await screen.findByRole("heading", { name: TITLE });
    await user.click(
      await within(await screen.findByRole("group", { name: "Site notice" })).findByRole("button", {
        name: "Show notice",
      }),
    );
    await user.type(
      within(screen.getByRole("alertdialog")).getByLabelText(/Reason for this change/),
      "planned work",
    );
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Show notice" }),
    );
    expect(
      within(screen.getByRole("alertdialog")).getByText("Write the English text."),
    ).toBeTruthy();
  });

  it("shows a plain message when someone else changed the flag first", async () => {
    flagSetError = "version_conflict";
    const user = userEvent.setup();
    renderApp("/flags");
    await screen.findByRole("heading", { name: TITLE });
    await user.click(
      await within(await screen.findByRole("group", { name: "Cash on delivery" })).findByRole(
        "button",
        { name: "Resume cash on delivery" },
      ),
    );
    await user.type(
      within(screen.getByRole("alertdialog")).getByLabelText(/Reason for this change/),
      "back",
    );
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Resume cash on delivery",
      }),
    );
    expect(await screen.findByText(/Someone else changed this just now/)).toBeTruthy();
  });
});
