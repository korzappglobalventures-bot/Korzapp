import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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
      : name === "get_my_application"
        ? { data: null, error: { message: "not_found" } }
        : { data: null, error: { message: "unexpected rpc " + name } },
  );
});

describe("self-serve onboarding gate", () => {
  it("lets a person with no seller reach the Create your store form", async () => {
    renderApp("/onboarding");
    expect(await screen.findByRole("heading", { name: "Create your store" })).toBeTruthy();
    // No tabs and no notification bell: each needs a seller and would end at "No seller account yet" (backlog seller-onboarding-settings-12).
    expect(screen.queryByRole("link", { name: "Dashboard" })).toBeNull();
    expect(screen.queryByRole("link", { name: "Payments" })).toBeNull();
    expect(screen.queryByRole("link", { name: /^Notifications/ })).toBeNull();
    expect(screen.queryByText("No seller account yet")).toBeNull();
  });

  it.each(["/orders", "/products", "/payments", "/onboarding/status"])(
    "still keeps %s behind the seller check",
    async (path) => {
      renderApp(path);
      expect(await screen.findByText("No seller account yet")).toBeTruthy();
      // The no-seller screen offers a "Create your store" link (commit b6b9049c), but never the form itself.
      expect(screen.queryByRole("heading", { name: "Create your store" })).toBeNull();
      expect(screen.queryByRole("textbox")).toBeNull();
    },
  );

  it("sends a signed-out visitor to sign in first", async () => {
    setSession(null);
    renderApp("/onboarding");
    expect(await screen.findByText(/Sign in|OTP|phone/i)).toBeTruthy();
  });
});

const SELLER = "b4700000-0000-7000-8000-0000000000c1";
const application = (over: Record<string, unknown> = {}) => ({
  seller_id: SELLER,
  status: "applied",
  version: 1,
  display_name: "Test Seller One",
  legal_name: null,
  tax_segment: "C",
  home_state_code: "08",
  gstin: null,
  enrolment_number: null,
  udyam_number: null,
  pan_last4: null,
  bank: null,
  documents: [],
  consent: { recorded: false, at: null },
  info_request: null,
  decision: null,
  can_edit: true,
  can_submit: false,
  missing: ["legal_name", "pan", "enrolment_number", "udyam_number", "consent"],
  required_documents: [],
  timeline: [],
  ...over,
});

/** The server as a brand-new applicant sees it: no seller and no application until create_seller_application succeeds. */
function newApplicantServer() {
  let created = false;
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "current_seller_ids") return { data: created ? [SELLER] : [], error: null };
    if (name === "get_my_application")
      return created
        ? { data: application(), error: null }
        : { data: null, error: { message: "not_found" } };
    if (name === "create_seller_application") {
      created = true;
      return { data: application(), error: null };
    }
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}

describe("a new applicant, from Create your store to the application page", () => {
  it("creates the store and lands on the application page with the details form", async () => {
    newApplicantServer();
    const user = userEvent.setup();
    renderApp("/onboarding");
    await user.type(await screen.findByLabelText(/Store name/), "Test Seller One");
    await user.click(screen.getByRole("radio", { name: "Not registered for GST" }));
    await user.selectOptions(screen.getByLabelText(/State/), "08");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("heading", { name: "Your application" })).toBeTruthy();
    expect(screen.queryByText("No seller account yet")).toBeNull();
    // the details form is offered (the application is still editable)
    expect(await screen.findByLabelText(/Legal name/i)).toBeTruthy();
  });

  it("resumes at the application page after a refresh, instead of the create form", async () => {
    supabaseMock.rpc.mockImplementation(async (name) => {
      if (name === "current_seller_ids") return { data: [SELLER], error: null };
      if (name === "get_my_application") return { data: application(), error: null };
      return { data: null, error: { message: "unexpected rpc " + name } };
    });
    renderApp("/onboarding");
    expect(await screen.findByRole("heading", { name: "Your application" })).toBeTruthy();
    expect(screen.queryByLabelText(/Store name/)).toBeNull();
  });
});
