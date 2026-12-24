import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "56750000-0000-7000-8000-000000000001";
beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  supabaseMock.rpc.mockImplementation(async (name) =>
    name === "current_seller_ids"
      ? { data: [SELLER], error: null }
      : { data: null, error: { message: "unexpected rpc " + name } },
  );
});

/** The two navigation lists (side bar on desktop, bottom bar on phones) share one item list; each has its own landmark. */
const navs = () =>
  screen
    .getAllByRole("navigation")
    .filter((n) => within(n).queryByRole("link", { name: "Dashboard" }));
const current = (nav: HTMLElement) =>
  within(nav)
    .queryAllByRole("link")
    .filter((a) => a.getAttribute("aria-current") === "page")
    .map((a) => a.textContent?.trim());

describe("seller navigation", () => {
  it("offers Dashboard, Orders, Products, Payments and More once each in every bar", async () => {
    renderApp("/more");
    await screen.findByRole("heading", { name: /More|और/i });
    for (const nav of navs()) {
      const labels = within(nav)
        .getAllByRole("link")
        .map((a) => a.textContent?.trim());
      expect(labels).toEqual(["Dashboard", "Orders", "Products", "Payments", "More"]);
    }
  });

  it.each([
    ["/more", "More"],
    ["/earnings", "More"],
    ["/payments", "Payments"],
    ["/products", "Products"],
    ["/products/import", "Products"],
    ["/orders", "Orders"],
  ])("highlights exactly one item on %s", async (path, label) => {
    renderApp(path);
    await screen.findAllByRole("navigation");
    for (const nav of navs()) expect(current(nav)).toEqual([label]);
  });
});

describe("seller navigation for a delivery agent", () => {
  beforeEach(() => {
    supabaseMock.rpc.mockImplementation(async (name) =>
      name === "current_seller_ids"
        ? { data: [SELLER], error: null }
        : name === "my_seller_access"
          ? { data: { seller_count: 1, agent_only: true }, error: null }
          : { data: null, error: { message: "unexpected rpc " + name } },
    );
  });

  it("shows no Products or Payments tab in either bar", async () => {
    renderApp("/more");
    await screen.findByRole("heading", { name: /More|और/i });
    await waitFor(() => {
      for (const nav of navs()) {
        const labels = within(nav)
          .getAllByRole("link")
          .map((a) => a.textContent?.trim());
        expect(labels).toEqual(["Dashboard", "Orders", "Deliveries", "More"]);
      }
    });
  });

  it("replaces the More list with a short note", async () => {
    renderApp("/more");
    expect(await screen.findByText(/Your account is for deliveries/)).toBeTruthy();
    expect(screen.queryByText("Store profile")).toBeNull();
  });
});
