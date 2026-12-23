import { getMessages } from "@korza/i18n";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IntlProvider } from "use-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetSupabaseMock, supabaseMock } from "../../test/supabase-mock";
import { NoAccess } from "./no-access";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const navigate = vi.fn();
const invalidate = vi.fn();
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => navigate,
  useRouter: () => ({ invalidate }),
}));

// The contact channel is [TBD]; tests flip it on and off through this mutable stand-in.
const contact = vi.hoisted(() => ({ value: null as { href: string } | null }));
vi.mock("./support-contact", () => ({
  get SUPPORT_CONTACT() {
    return contact.value;
  },
}));

const show = (reason: "denied" | "error", locale: "en" | "hi" = "en") =>
  render(
    <IntlProvider locale={locale} messages={getMessages(locale, ["account"])}>
      <NoAccess reason={reason} />
    </IntlProvider>,
  );

beforeEach(() => {
  resetSupabaseMock();
  navigate.mockReset();
  invalidate.mockReset();
  contact.value = null;
});

describe("seller NoAccess: denied (no seller account)", () => {
  it("says there is no seller account yet, as a status and not an alert", () => {
    show("denied");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("No seller account yet");
    expect(screen.getByRole("status").textContent).toContain("isn't linked to a seller account");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers Create your store, which opens the onboarding form", async () => {
    show("denied");
    await userEvent.click(screen.getByRole("button", { name: "Create your store" }));
    expect(navigate).toHaveBeenCalledWith({ to: "/onboarding" });
  });

  it("does not offer Create your store when the access check itself failed", () => {
    show("error");
    expect(screen.queryByRole("button", { name: "Create your store" })).toBeNull();
  });

  it("offers no Retry, because trying again cannot help", () => {
    show("denied");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("hides the contact action while the contact details are [TBD]", () => {
    show("denied");
    expect(screen.queryByRole("link", { name: "Contact Korzapp" })).toBeNull();
  });

  it("shows the contact action as a 48 px link once a contact is configured", () => {
    contact.value = { href: "mailto:team@example.invalid" };
    show("denied");
    const link = screen.getByRole("link", { name: "Contact Korzapp" });
    expect(link.getAttribute("href")).toBe("mailto:team@example.invalid");
    expect(link.className).toMatch(/h-12|max\(3rem/);
  });
});

describe("seller NoAccess: error (the check failed)", () => {
  it("is announced as an alert and does not claim the user has no account", () => {
    show("error");
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Could not check your access",
    );
    expect(screen.getByRole("alert").textContent).toContain("Check your connection");
    expect(screen.queryByText(/No seller account/)).toBeNull();
  });

  it("Try again re-runs the check", async () => {
    show("error");
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(invalidate).toHaveBeenCalledTimes(1);
  });

  it("never shows the contact action", () => {
    contact.value = { href: "mailto:team@example.invalid" };
    show("error");
    expect(screen.queryByRole("link", { name: "Contact Korzapp" })).toBeNull();
  });
});

describe.each(["denied", "error"] as const)("seller NoAccess (%s)", (reason) => {
  it("has a 48 px Sign out that signs out and returns to /login", async () => {
    show(reason);
    const button = screen.getByRole("button", { name: "Sign out" });
    expect(button.className).toMatch(/h-12|max\(3rem/);
    await userEvent.setup().click(button);
    expect(supabaseMock.auth.signOut).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith({ to: "/login", replace: true });
  });

  it("has only 48 px buttons", () => {
    show(reason);
    for (const button of screen.getAllByRole("button"))
      expect(button.className).toMatch(/h-12|max\(3rem/);
  });

  it("renders in Hindi", () => {
    show(reason, "hi");
    expect(screen.getByRole("button", { name: "साइन आउट" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      reason === "denied" ? "अभी कोई विक्रेता खाता नहीं है" : "आपका एक्सेस जाँचा नहीं जा सका",
    );
  });
});
