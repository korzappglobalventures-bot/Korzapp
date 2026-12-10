import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../features/auth/access";
import { renderApp } from "../test/render-app";
import { Route } from "./login";
import {
  fakeSession,
  resetSupabaseMock,
  setSellerScope,
  setSession,
  supabaseMock,
} from "../test/supabase-mock";

vi.mock("../lib/supabase", async () => ({
  supabase: (await import("../test/supabase-mock")).supabaseMock,
}));

const signedInSeller = () => {
  setSession(fakeSession());
  setSellerScope(["seller-1"]);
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
    signedInSeller();
    const { router } = renderApp("/login");
    await screen.findByRole("banner");
    expect(router.state.location.pathname).toBe("/");
  });

  it("never follows a next= that leaves the site", async () => {
    signedInSeller();
    const { router } = renderApp("/login?next=https://evil.example/steal");
    await screen.findByRole("banner");
    expect(router.state.location.pathname).toBe("/");
    expect(router.state.location.href).not.toContain("evil.example");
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
    signedInSeller();
    renderApp("/");
    const header = await screen.findByRole("banner");
    expect(within(header).getByText("Korza")).toBeTruthy();
    expect(within(header).getByText("Seller")).toBeTruthy();
    expect(screen.getByRole("main")).toBeTruthy();
    expect(screen.getByText("Signed in as +91 ******3210")).toBeTruthy();
  });

  it("denied: shows the no-access screen and none of the app", async () => {
    setSession(fakeSession());
    setSellerScope([]);
    renderApp("/");
    expect(await screen.findByText("No access to this app")).toBeTruthy();
    expect(screen.queryByRole("banner")).toBeNull();
    expect(screen.queryByText(/Signed in as/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
  });

  it("error: fails closed, offers Try again, and recovers when the check succeeds", async () => {
    setSession(fakeSession());
    setSellerScope("error");
    renderApp("/");
    expect(await screen.findByText("Could not check your access")).toBeTruthy();
    expect(screen.queryByRole("banner")).toBeNull();

    setSellerScope(["seller-1"]);
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("banner")).toBeTruthy();
  });

  it("does not show the bottom nav while there is only one destination", async () => {
    signedInSeller();
    renderApp("/");
    await screen.findByRole("banner");
    expect(screen.queryByRole("navigation")).toBeNull();
  });
});

describe("seller shell", () => {
  it("has the skip link as the first focusable element, pointing at the main landmark", async () => {
    signedInSeller();
    renderApp("/");
    await screen.findByRole("banner");
    const skip = screen.getByRole("link", { name: "Skip to main content" });
    expect(skip.getAttribute("href")).toBe("#main-content");
    expect(document.getElementById("main-content")?.tagName).toBe("MAIN");
  });

  it("sign-out calls signOut once and returns to /login", async () => {
    signedInSeller();
    const { router } = renderApp("/");
    await userEvent.setup().click(await screen.findByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(supabaseMock.auth.signOut).toHaveBeenCalledTimes(1);
  });

  it("language toggle switches to Hindi, remembers it, and can switch back", async () => {
    signedInSeller();
    renderApp("/");
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /हिन्दी/ }));

    expect(await screen.findByRole("button", { name: "साइन आउट" })).toBeTruthy();
    expect(document.documentElement.lang).toBe("hi");
    expect(window.localStorage.getItem("korza.locale")).toBe("hi");

    await user.click(screen.getByRole("button", { name: /English/ }));
    expect(await screen.findByRole("button", { name: "Sign out" })).toBeTruthy();
    expect(document.documentElement.lang).toBe("en");
  });

  it("opens in the stored language", async () => {
    window.localStorage.setItem("korza.locale", "hi");
    signedInSeller();
    renderApp("/");
    expect(await screen.findByRole("button", { name: "साइन आउट" })).toBeTruthy();
  });
});
