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

function tableRowFor(text: string): HTMLElement {
  const row = screen
    .getAllByText(text)
    .map((el) => el.closest("tr"))
    .find((tr): tr is HTMLTableRowElement => tr !== null);
  if (!row) throw new Error(`No table row found for text: ${text}`);
  return row;
}

describe("AdminUsersView", () => {
  it("lists staff accounts on the Staff and sessions tab", async () => {
    renderApp("/admin-users");
    await screen.findByRole("heading", { name: "Admin users and roles" });
    expect(screen.getAllByText("Priyanka Deshmukh").length).toBeGreaterThan(0);
    const row = tableRowFor("Priyanka Deshmukh");
    expect(within(row).getByText("Super admin")).toBeTruthy();
  });

  it("refuses to suspend a staff account without a reason", async () => {
    const user = userEvent.setup();
    renderApp("/admin-users");
    await screen.findByRole("heading", { name: "Admin users and roles" });
    const row = tableRowFor("Arvind Subramaniam");
    await user.click(within(row).getByRole("button", { name: "Suspend" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(screen.getByText("Write a reason before continuing.")).toBeTruthy();
  });

  it("suspends a staff account after a mandatory reason is given", async () => {
    const user = userEvent.setup();
    renderApp("/admin-users");
    await screen.findByRole("heading", { name: "Admin users and roles" });
    const row = tableRowFor("Arvind Subramaniam");
    await user.click(within(row).getByRole("button", { name: "Suspend" }));
    await user.type(screen.getByLabelText(/Reason for this action/), "Left the ops team.");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() =>
      expect(within(tableRowFor("Arvind Subramaniam")).getByText("Suspended")).toBeTruthy(),
    );
  });

  it("invites an admin with a 10-digit phone number", async () => {
    const user = userEvent.setup();
    renderApp("/admin-users");
    await screen.findByRole("heading", { name: "Admin users and roles" });
    await user.click(screen.getByRole("button", { name: "Invite admin" }));
    await user.type(screen.getByLabelText(/Full name/), "Test Invitee");
    await user.type(screen.getByLabelText(/Phone number/), "9876500000");
    await user.click(screen.getByRole("button", { name: "Send invite" }));
    await waitFor(() => expect(screen.getAllByText("Test Invitee").length).toBeGreaterThan(0));
  });

  it("shows the role and permission matrix", async () => {
    const user = userEvent.setup();
    renderApp("/admin-users");
    await screen.findByRole("heading", { name: "Admin users and roles" });
    await user.click(screen.getByRole("tab", { name: "Role and permission matrix" }));
    const row = tableRowFor("grievance.manage");
    expect(within(row).getAllByLabelText("Granted").length).toBeGreaterThan(0);
  });

  it("removes an IP allow-list rule only after typing its CIDR", async () => {
    const user = userEvent.setup();
    renderApp("/admin-users");
    await screen.findByRole("heading", { name: "Admin users and roles" });
    await user.click(screen.getByRole("tab", { name: "IP allow-list rules" }));
    const row = tableRowFor("103.21.244.0/24");
    await user.click(within(row).getByRole("button", { name: "Remove rule" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(screen.getByText("Type 103.21.244.0/24 exactly to continue.")).toBeTruthy();

    await user.type(
      screen.getByLabelText(/Type 103\.21\.244\.0\/24 to confirm/),
      "103.21.244.0/24",
    );
    await user.type(screen.getByLabelText(/Reason for this action/), "Office closed.");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(screen.queryByText("103.21.244.0/24")).toBeNull());
  });
});
