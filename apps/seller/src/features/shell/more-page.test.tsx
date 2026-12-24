import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "56750000-0000-7000-8000-000000000001";

function serveAccess(agentOnly: boolean) {
  supabaseMock.rpc.mockImplementation(async (name) =>
    name === "current_seller_ids"
      ? { data: [SELLER], error: null }
      : name === "my_seller_access"
        ? { data: { seller_count: 1, agent_only: agentOnly }, error: null }
        : { data: null, error: { message: "unexpected rpc " + name } },
  );
}

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  serveAccess(false);
});

describe("the More hub", () => {
  it("shows all four groups with their links", async () => {
    renderApp("/more");
    expect(await screen.findByRole("heading", { name: "Your store" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Sales and money" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Customers" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Settings" })).toBeTruthy();
    expect(screen.getAllByRole("link").length).toBeGreaterThanOrEqual(13);
    expect(screen.getByRole("link", { name: /Store profile/ })).toBeTruthy();
    expect(
      screen.getByRole("link", { name: /Message settings|Notification settings/ }),
    ).toBeTruthy();
  });

  it("filters the links as the seller types and shows a count beside each heading", async () => {
    const user = userEvent.setup();
    renderApp("/more");
    await screen.findByRole("heading", { name: "Your store" });
    const shopHeading = screen.getByRole("heading", { name: "Your store" });
    expect(within(shopHeading).getByText("5")).toBeTruthy();

    await user.type(screen.getByRole("searchbox"), "store");
    expect(await screen.findByRole("link", { name: /Store profile/ })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Settings" })).toBeNull();
  });

  it("shows an empty state with a clear button when nothing matches", async () => {
    const user = userEvent.setup();
    renderApp("/more");
    await screen.findByRole("heading", { name: "Your store" });
    await user.type(screen.getByRole("searchbox"), "zzz-no-match");
    expect(await screen.findByText("No matches")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Clear search" }));
    expect(await screen.findByRole("heading", { name: "Your store" })).toBeTruthy();
  });

  it("replaces the groups with a short note for a delivery agent", async () => {
    serveAccess(true);
    renderApp("/more");
    expect(await screen.findByText(/Your account is for deliveries/)).toBeTruthy();
    expect(screen.queryByText("Store profile")).toBeNull();
    expect(screen.queryByRole("searchbox")).toBeNull();
  });
});
