import { screen } from "@testing-library/react";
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

describe("ReportsView", () => {
  it("shows the mock/placeholder notice", async () => {
    renderApp("/reports");
    await screen.findByRole("heading", { name: "Reports & analytics" });
    expect(
      screen.getByText("Mock / Placeholder preview — metrics wait on real analytics views."),
    ).toBeTruthy();
  });

  it("shows delivery performance for all four modes", async () => {
    renderApp("/reports");
    await screen.findByRole("heading", { name: "Reports & analytics" });
    expect(screen.getByText("Self delivery")).toBeTruthy();
    expect(screen.getByText("Hyperlocal")).toBeTruthy();
    expect(screen.getByText("Pickup")).toBeTruthy();
    expect(screen.getByText("Courier (All-India)")).toBeTruthy();
  });

  it("switches to a different snapshot when the date range changes", async () => {
    const user = userEvent.setup();
    renderApp("/reports");
    await screen.findByRole("heading", { name: "Reports & analytics" });
    expect(screen.getByText("3412")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Last 7 days" }));
    expect(screen.getByText("812")).toBeTruthy();
  });
});
