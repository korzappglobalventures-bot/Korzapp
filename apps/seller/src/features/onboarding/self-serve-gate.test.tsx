import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

// A signed-in number that belongs to no seller yet: the situation of every self-serve applicant (Become a Seller -> /onboarding).
beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  supabaseMock.rpc.mockImplementation(async (name) =>
    name === "current_seller_ids"
      ? { data: [], error: null }
      : { data: null, error: { message: "unexpected rpc " + name } },
  );
});

describe("self-serve onboarding gate", () => {
  it("lets a person with no seller reach the Create your store form", async () => {
    renderApp("/onboarding");
    expect(await screen.findByRole("heading", { name: "Create your store" })).toBeTruthy();
    expect(screen.queryByText("No seller account yet")).toBeNull();
  });

  it.each(["/orders", "/products", "/payments", "/onboarding/status"])(
    "still keeps %s behind the seller check",
    async (path) => {
      renderApp(path);
      expect(await screen.findByText("No seller account yet")).toBeTruthy();
      expect(screen.queryByText("Create your store")).toBeNull();
    },
  );

  it("sends a signed-out visitor to sign in first", async () => {
    setSession(null);
    renderApp("/onboarding");
    expect(await screen.findByText(/Sign in|OTP|phone/i)).toBeTruthy();
  });
});
