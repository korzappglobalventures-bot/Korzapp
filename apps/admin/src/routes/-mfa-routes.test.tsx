import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../features/auth/access";
import { renderApp } from "../test/render-app";
import {
  fakeSession,
  resetSupabaseMock,
  setAal,
  setPermissions,
  setSession,
  supabaseMock,
} from "../test/supabase-mock";

vi.mock("../lib/supabase", async () => ({
  supabase: (await import("../test/supabase-mock")).supabaseMock,
}));

const mfa = supabaseMock.auth.mfa;
const signedInAdmin = () => {
  setSession(fakeSession());
  setPermissions(["orders.view"]);
};

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
});

describe("authed layout AAL2 guard", () => {
  it("sends an AAL1 admin with a verified factor to /mfa/verify, keeping next", async () => {
    signedInAdmin();
    setAal("verify");
    const { router } = renderApp("/orders");
    await screen.findByRole("heading", { name: "Enter your authentication code" });
    expect(router.state.location.pathname).toBe("/mfa/verify");
    expect(router.state.location.search).toEqual({ next: "/orders" });
  });

  it("sends an AAL1 admin with no factor to /mfa/enroll", async () => {
    signedInAdmin();
    setAal("enroll");
    const { router } = renderApp("/");
    await screen.findByRole("heading", { name: "Set up two-factor authentication" });
    expect(router.state.location.pathname).toBe("/mfa/enroll");
  });

  it("lets an AAL2 admin through to the shell", async () => {
    signedInAdmin();
    renderApp("/");
    // The shell header; a desk's own page header is a second <header> in jsdom.
    expect((await screen.findAllByRole("banner")).length).toBeGreaterThan(0);
  });

  it("shows the denied screen, not an MFA step, to a user without a role", async () => {
    setSession(fakeSession());
    setPermissions([]);
    setAal("enroll");
    const { router } = renderApp("/");
    await screen.findByRole("heading", { level: 1 });
    expect(router.state.location.pathname).toBe("/");
    expect(mfa.getAuthenticatorAssuranceLevel).not.toHaveBeenCalled();
  });

  it("fails closed with Retry when the assurance level cannot be read", async () => {
    signedInAdmin();
    setAal("error");
    renderApp("/");
    expect(await screen.findByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByRole("banner")).toBeNull();
  });
});

describe("mfa routes", () => {
  it("sends a signed-out visitor to /login", async () => {
    const { router } = renderApp("/mfa/verify");
    await screen.findByRole("heading", { level: 1 });
    expect(router.state.location.pathname).toBe("/login");
  });

  it("sends an AAL2 session on to next, or home", async () => {
    signedInAdmin();
    const { router } = renderApp("/mfa/verify?next=%2Forders");
    await waitFor(() => expect(router.state.location.pathname).toBe("/orders"));
  });

  it("ignores an unsafe next", async () => {
    signedInAdmin();
    const { router } = renderApp("/mfa/verify?next=https%3A%2F%2Fevil.example");
    await waitFor(() => expect(router.state.location.pathname).toBe("/"));
  });

  it("sends a user who needs to enrol away from /mfa/verify", async () => {
    signedInAdmin();
    setAal("enroll");
    const { router } = renderApp("/mfa/verify");
    await screen.findByRole("heading", { name: "Set up two-factor authentication" });
    expect(router.state.location.pathname).toBe("/mfa/enroll");
  });

  it("sends a denied role to / (NoAccess) instead of the MFA screens", async () => {
    setSession(fakeSession());
    setPermissions([]);
    setAal("enroll");
    const { router } = renderApp("/mfa/enroll");
    await screen.findByRole("heading", { level: 1 });
    expect(router.state.location.pathname).toBe("/");
  });
});

describe("enrol screen", () => {
  it("shows the QR code and key, and finishes with a valid code", async () => {
    signedInAdmin();
    setAal("enroll");
    const user = userEvent.setup();
    const { router } = renderApp("/mfa/enroll?next=%2Forders");
    const qr = await screen.findByAltText(/QR code/);
    expect(qr.getAttribute("src")).toContain("data:image/svg+xml");
    expect(screen.getByText("ABCD EFGH IJKL MNOP")).toBeTruthy();

    // After a successful verify the session is AAL2.
    mfa.verify.mockImplementation(async () => {
      setAal("aal2");
      return { data: {}, error: null };
    });
    await user.type(screen.getByLabelText(/Authentication code/), "123456");
    await user.click(screen.getByRole("button", { name: "Turn on two-factor authentication" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/orders"));
    expect(mfa.verify).toHaveBeenCalledWith({
      factorId: "factor-new",
      challengeId: "challenge-1",
      code: "123456",
    });
  });

  it("shows a wrong-code error, clears the field and keeps focus on it", async () => {
    signedInAdmin();
    setAal("enroll");
    mfa.verify.mockResolvedValue({ data: null, error: { code: "mfa_verification_failed" } });
    const user = userEvent.setup();
    renderApp("/mfa/enroll");
    const input = await screen.findByLabelText(/Authentication code/);
    await user.type(input, "000000");
    await user.click(screen.getByRole("button", { name: "Turn on two-factor authentication" }));
    expect((await screen.findByRole("alert")).textContent).toContain("not correct");
    expect(document.activeElement).toBe(input);
    expect((input as HTMLInputElement).value).toBe("");
    expect(input.getAttribute("aria-invalid")).toBe("true");
  });

  it("offers Try again when setup cannot start", async () => {
    signedInAdmin();
    setAal("enroll");
    mfa.enroll.mockResolvedValueOnce({ data: null, error: { status: 500 } });
    const user = userEvent.setup();
    renderApp("/mfa/enroll");
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByAltText(/QR code/)).toBeTruthy();
  });

  it("says the account needs an email when Auth cannot build the QR code", async () => {
    signedInAdmin(); // phone-only session
    setAal("enroll");
    mfa.enroll.mockResolvedValueOnce({
      data: null,
      error: { code: "unexpected_failure", message: "Error generating QR Code", status: 500 },
    });
    renderApp("/mfa/enroll");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("has no email address");
    expect(alert.textContent).not.toContain("connection");
  });

  it("lets the user sign out from the enrol screen", async () => {
    signedInAdmin();
    setAal("enroll");
    const user = userEvent.setup();
    const { router } = renderApp("/mfa/enroll");
    await user.click(await screen.findByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/login"));
    expect(supabaseMock.auth.signOut).toHaveBeenCalled();
  });
});

describe("verify screen", () => {
  const withFactor = () =>
    mfa.listFactors.mockResolvedValue({ data: { all: [], totp: [{ id: "f1" }] }, error: null });

  it("verifies with the enrolled factor and goes on to next", async () => {
    signedInAdmin();
    setAal("verify");
    withFactor();
    mfa.verify.mockImplementation(async () => {
      setAal("aal2");
      return { data: {}, error: null };
    });
    const user = userEvent.setup();
    const { router } = renderApp("/mfa/verify?next=%2Forders");
    await user.type(await screen.findByLabelText(/Authentication code/), "654321");
    await user.click(screen.getByRole("button", { name: "Verify" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/orders"));
    expect(mfa.verify).toHaveBeenCalledWith({
      factorId: "f1",
      challengeId: "challenge-1",
      code: "654321",
    });
  });

  it.each([
    ["mfa_challenge_expired", "expired"],
    ["over_request_rate_limit", "Too many attempts"],
  ])("maps %s to a readable message", async (code, text) => {
    signedInAdmin();
    setAal("verify");
    withFactor();
    mfa.verify.mockResolvedValue({ data: null, error: { code } });
    const user = userEvent.setup();
    renderApp("/mfa/verify");
    await user.type(await screen.findByLabelText(/Authentication code/), "111111");
    await user.click(screen.getByRole("button", { name: "Verify" }));
    expect((await screen.findByRole("alert")).textContent).toContain(text);
  });

  it("fails closed when no verified factor exists", async () => {
    signedInAdmin();
    setAal("verify");
    renderApp("/mfa/verify");
    expect((await screen.findByRole("alert")).textContent).toContain("No authenticator");
    expect((screen.getByRole("button", { name: "Verify" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(mfa.verify).not.toHaveBeenCalled();
  });

  it("rejects a short code without calling the server", async () => {
    signedInAdmin();
    setAal("verify");
    withFactor();
    const user = userEvent.setup();
    renderApp("/mfa/verify");
    await user.type(await screen.findByLabelText(/Authentication code/), "123");
    await user.click(screen.getByRole("button", { name: "Verify" }));
    expect((await screen.findByRole("alert")).textContent).toContain("6-digit");
    expect(mfa.challenge).not.toHaveBeenCalled();
  });
});
