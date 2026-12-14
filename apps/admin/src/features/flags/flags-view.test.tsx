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

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
  supabaseMock.rpc.mockImplementation(async (name) =>
    name === "holds_permission" ? { data: true, error: null } : { data: null, error: null },
  );
});

function rowFor(flagKey: string): HTMLElement {
  return screen.getAllByRole("group", { name: flagKey })[0]!;
}

describe("FlagsView", () => {
  it("lists the launch kill switches and feature flags with their current state", async () => {
    renderApp("/flags");
    await screen.findByRole("heading", { name: "Kill switches and feature flags" });
    expect(within(rowFor("cod.disabled")).getByText("Disabled")).toBeTruthy();
    expect(within(rowFor("hyperlocal.shadowfax.disabled")).getByText("Enabled")).toBeTruthy();
  });

  it("refuses to toggle a switch without the typed confirmation and a reason", async () => {
    const user = userEvent.setup();
    renderApp("/flags");
    await screen.findByRole("heading", { name: "Kill switches and feature flags" });

    await user.click(within(rowFor("cod.disabled")).getByRole("button", { name: "Turn on" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(screen.getByText("Type cod.disabled exactly to continue.")).toBeTruthy();
    expect(screen.getByText("Write a reason before continuing.")).toBeTruthy();
  });

  it("turns on a kill switch after the typed confirmation and a mandatory reason", async () => {
    const user = userEvent.setup();
    renderApp("/flags");
    await screen.findByRole("heading", { name: "Kill switches and feature flags" });

    await user.click(within(rowFor("cod.disabled")).getByRole("button", { name: "Turn on" }));
    await user.type(screen.getByLabelText(/Type cod\.disabled to confirm/), "cod.disabled");
    await user.type(
      screen.getByLabelText(/Reason for this action/),
      "COD refusal rate spiking platform-wide; pausing while trust reviews the queue",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(within(rowFor("cod.disabled")).getByText("Enabled")).toBeTruthy());
  });

  it("shows the rollout percentage only for a non-kill-switch flag", async () => {
    renderApp("/flags");
    await screen.findByRole("heading", { name: "Kill switches and feature flags" });
    expect(within(rowFor("sales.waiting_room")).getByText("25% rollout")).toBeTruthy();
    expect(within(rowFor("cod.disabled")).queryByText(/% rollout/)).toBeNull();
  });
});
