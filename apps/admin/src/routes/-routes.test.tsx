import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../features/auth/access";
import { renderApp } from "../test/render-app";
import {
  fakeSession,
  resetSupabaseMock,
  setPermissions,
  setSession,
  supabaseMock,
} from "../test/supabase-mock";
import { Route } from "./login";

vi.mock("../lib/supabase", async () => ({
  supabase: (await import("../test/supabase-mock")).supabaseMock,
}));

/**
 * The app header. A desk's own page header is also a <header>, which jsdom counts as a second "banner"; the shell's
 * comes first in the document.
 */
const appBanner = async () => (await screen.findAllByRole("banner"))[0]!;

const signedInAdmin = () => {
  setSession(fakeSession());
  setPermissions(["orders.view"]);
};

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
});

describe("login route", () => {
  it("shows the phone step when signed out", async () => {
    const { router } = renderApp("/login");
    expect(await screen.findByRole("heading", { level: 1 })).toHaveProperty(
      "textContent",
      "Sign in with your mobile number",
    );
    expect(router.state.location.pathname).toBe("/login");
  });

  it("sends a signed-in user home", async () => {
    signedInAdmin();
    const { router } = renderApp("/login");
    await appBanner();
    expect(router.state.location.pathname).toBe("/");
  });

  it("keeps next= only when it is a string", () => {
    const validate = Route.options.validateSearch as (search: Record<string, unknown>) => unknown;
    expect(validate({ next: "/", other: 1 })).toEqual({ next: "/" });
    expect(validate({ next: 5 })).toEqual({});
    expect(validate({})).toEqual({});
  });
});

describe("authed layout", () => {
  it("sends a signed-out visitor to /login and remembers where they were going", async () => {
    const { router } = renderApp("/");
    await screen.findByRole("heading", { level: 1 });
    expect(router.state.location.pathname).toBe("/login");
    expect(router.state.location.search).toEqual({ next: "/" });
  });

  it("allowed: renders the shell and the page", async () => {
    signedInAdmin();
    renderApp("/");
    const header = await appBanner();
    expect(within(header).getByText("Korzapp")).toBeTruthy();
    expect(within(header).getByText("Admin")).toBeTruthy();
    expect(screen.getByRole("main")).toBeTruthy();
    expect(within(header).getByText("2FA verified")).toBeTruthy();
    expect(within(header).getByText("+91 ******3210")).toBeTruthy();
    expect(await screen.findByRole("heading", { level: 1, name: "Dashboard" })).toBeTruthy();
  });

  it("denied: shows the no-access screen and none of the app", async () => {
    setSession(fakeSession());
    setPermissions([]);
    renderApp("/");
    expect(await screen.findByText("No access to this app")).toBeTruthy();
    expect(screen.getByText(/not an admin account/)).toBeTruthy();
    expect(screen.queryByRole("banner")).toBeNull();
    expect(screen.queryByText(/Signed in as/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
  });

  it("error: fails closed, offers Try again, and recovers when the check succeeds", async () => {
    setSession(fakeSession());
    setPermissions("error");
    renderApp("/");
    expect(await screen.findByText("Could not check your access")).toBeTruthy();
    expect(screen.queryByRole("banner")).toBeNull();

    setPermissions(["orders.view"]);
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await appBanner()).toBeTruthy();
  });
});

describe("admin shell", () => {
  it("has the skip link pointing at the main landmark", async () => {
    signedInAdmin();
    renderApp("/");
    await appBanner();
    const skip = screen.getByRole("link", { name: "Skip to main content" });
    expect(skip.getAttribute("href")).toBe("#main-content");
    expect(document.getElementById("main-content")?.tagName).toBe("MAIN");
  });

  it("is English only, with the sidebar/bottom nav for the screens the person may use", async () => {
    setSession(fakeSession());
    setPermissions(["orders.view", "sellers.kyc.review", "listings.moderate"]);
    renderApp("/");
    const navs = await screen.findAllByRole("navigation", { name: "Main navigation" });
    expect(navs.length).toBe(2); // the sidebar and the bottom bar; CSS, not jsdom, hides one
    expect(screen.queryByRole("button", { name: /हिन्दी|Language/ })).toBeNull();
    for (const label of ["Dashboard", "Orders", "Seller applications", "Listing review"]) {
      await waitFor(() => expect(screen.getAllByText(label).length).toBeGreaterThan(0));
    }
  });

  it("hides sidebar screens and whole groups the person holds no permission for", async () => {
    signedInAdmin(); // orders.view only
    renderApp("/");
    // The side nav and the dashboard's "Your desks" both link to Orders.
    await waitFor(() =>
      expect(screen.getAllByRole("link", { name: "Orders" }).length).toBeGreaterThan(0),
    );
    await waitFor(() => expect(screen.queryByText("Finance & payments")).toBeNull());
    expect(screen.queryByRole("link", { name: "Fees" })).toBeNull();
    expect(screen.queryByText("Trust & compliance")).toBeNull();
    expect(screen.queryByText("People & access")).toBeNull();
    expect(screen.getAllByText("Orders & fulfilment").length).toBeGreaterThan(0);
  });

  it("sign-out calls signOut once and returns to /login", async () => {
    signedInAdmin();
    const { router } = renderApp("/");
    await userEvent.setup().click(await screen.findByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(supabaseMock.auth.signOut).toHaveBeenCalledTimes(1);
  });
});
