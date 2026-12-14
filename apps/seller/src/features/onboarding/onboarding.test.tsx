import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "b4700000-0000-7000-8000-0000000000a2";

type Reply = Promise<{ data: unknown; error: unknown }>;
const app = (over: Record<string, unknown> = {}) => ({
  seller_id: SELLER,
  status: "kyc_pending",
  version: 1,
  display_name: "Rangoli Home Studio",
  legal_name: "Rangoli Legal",
  tax_segment: "A",
  home_state_code: "08",
  gstin: "08ABCDE1234F1Z5",
  enrolment_number: null,
  udyam_number: null,
  pan_last4: "234F",
  bank: { holder: "Rangoli Legal", ifsc: "HDFC0001234", account_last4: "4321", status: "verified" },
  documents: [
    { id: "d1", doc_type: "pan", status: "uploaded", created_at: "2026-12-10T10:00:00Z" },
    {
      id: "d2",
      doc_type: "gst_certificate",
      status: "verified",
      created_at: "2026-12-10T10:05:00Z",
    },
  ],
  consent: { recorded: true, at: "2026-12-10T09:00:00Z" },
  info_request: null,
  decision: null,
  can_edit: false,
  can_submit: false,
  ...over,
});

function serve(handlers: { get?: () => Reply; create?: (a: Record<string, unknown>) => Reply }) {
  // a test that supplies a create handler is about a person with no application yet: get answers not_found until create succeeded
  let created = false;
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "get_my_application") {
      if (handlers.get) return handlers.get();
      if (handlers.create && !created) return { data: null, error: { message: "not_found" } };
      return { data: app(), error: null };
    }
    if (name === "create_seller_application") {
      const r = handlers.create
        ? await handlers.create(args as Record<string, unknown>)
        : { data: app({ status: "applied" }), error: null };
      if (!r.error) created = true;
      return r;
    }
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}
const calls = (name: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === name);

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("application status", () => {
  it("shows the tracker, details with masked values and the document list", async () => {
    serve({});
    renderApp("/onboarding/status");
    expect(await screen.findByText("Rangoli Home Studio")).toBeTruthy();
    expect(screen.getAllByText("In review")).toHaveLength(2); // the badge and the tracker step
    expect(screen.getByRole("list", { name: "Application progress" })).toBeTruthy();
    expect(screen.getByText("ending 234F")).toBeTruthy();
    expect(screen.getByText("ending 4321")).toBeTruthy();
    expect(screen.getByText("PAN card")).toBeTruthy();
    expect(screen.getByText("GST certificate")).toBeTruthy();
    expect(screen.getByText("Uploaded")).toBeTruthy();
    expect(screen.getByText("Verified")).toBeTruthy();
    expect(screen.getByText("Rajasthan")).toBeTruthy();
    expect(calls("get_my_application")[0]?.[1]).toEqual({ p_seller_id: null });
  });

  it("shows the reason when we need something from the seller", async () => {
    serve({
      get: async () => ({
        data: app({
          status: "kyc_info_needed",
          info_request: { reason: "Upload a clearer PAN", at: "2026-12-11T10:00:00Z" },
        }),
        error: null,
      }),
    });
    renderApp("/onboarding/status");
    expect(await screen.findByText("We need something from you")).toBeTruthy();
    expect(screen.getByText("Reason: Upload a clearer PAN")).toBeTruthy();
    expect(screen.getByText("Needs your input")).toBeTruthy();
  });

  it("shows the decision and its reason when not approved", async () => {
    serve({
      get: async () => ({
        data: app({
          status: "rejected",
          decision: {
            outcome: "rejected",
            reason: "PAN does not match",
            at: "2026-12-11T10:00:00Z",
          },
        }),
        error: null,
      }),
    });
    renderApp("/onboarding/status");
    expect(await screen.findByText("Your application was not approved")).toBeTruthy();
    expect(screen.getByText("Reason: PAN does not match")).toBeTruthy();
  });

  it("shows approval", async () => {
    serve({ get: async () => ({ data: app({ status: "approved" }), error: null }) });
    renderApp("/onboarding/status");
    expect(await screen.findByText("Your application is approved")).toBeTruthy();
  });

  it("says when no document has been uploaded", async () => {
    serve({ get: async () => ({ data: app({ documents: [], status: "applied" }), error: null }) });
    renderApp("/onboarding/status");
    expect(await screen.findByText("No documents uploaded yet.")).toBeTruthy();
    expect(screen.getByText(/Your application is a draft/)).toBeTruthy();
  });

  it("shows an error with Try again and recovers", async () => {
    let fails = 0;
    serve({
      get: async () => {
        if (fails < 2) {
          fails += 1;
          return { data: null, error: { message: "TypeError: Failed to fetch" } };
        }
        return { data: app(), error: null };
      },
    });
    const user = userEvent.setup();
    renderApp("/onboarding/status");
    expect(
      await screen.findByText("We could not load your application.", {}, { timeout: 4000 }),
    ).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Rangoli Home Studio")).toBeTruthy();
  });

  it("offers to create a store when there is no application", async () => {
    serve({ get: async () => ({ data: null, error: { message: "not_found" } }) });
    renderApp("/onboarding/status");
    expect(await screen.findByText("No application yet")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Create your store" })).toBeTruthy();
  });

  it("is reachable from the More page", async () => {
    serve({});
    const user = userEvent.setup();
    renderApp("/more");
    await user.click(await screen.findByRole("link", { name: /Your application/ }));
    expect(await screen.findByRole("heading", { name: "Your application" })).toBeTruthy();
  });
});

async function fill(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText(/Store name/), "Rangoli Home Studio");
  await user.click(screen.getByRole("radio", { name: "Composition scheme" }));
  await user.selectOptions(screen.getByLabelText(/State/), "08");
}

describe("create your store", () => {
  it("shows errors under the fields and sends nothing when the form is empty", async () => {
    serve({ get: async () => ({ data: null, error: { message: "not_found" } }) });
    const user = userEvent.setup();
    renderApp("/onboarding");
    await user.click(await screen.findByRole("button", { name: "Continue" }));
    expect(await screen.findByText("Store name must be 3 to 60 characters.")).toBeTruthy();
    expect(screen.getByText("Choose your tax registration.")).toBeTruthy();
    expect(screen.getByText("Choose your state.")).toBeTruthy();
    expect(calls("create_seller_application")).toHaveLength(0);
  });

  it("waits for the server, then goes to the status page", async () => {
    let finish: (v: { data: unknown; error: unknown }) => void = () => {};
    serve({ create: () => new Promise((resolve) => (finish = resolve)) });
    const user = userEvent.setup();
    renderApp("/onboarding");
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await waitFor(() => expect(calls("create_seller_application")).toHaveLength(1));
    // still on the form: nothing was applied before the server answered
    expect(screen.getByRole("button", { name: "Creating…" })).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Application progress" })).toBeNull();

    finish({ data: app({ status: "applied", documents: [] }), error: null });
    expect(await screen.findByRole("heading", { name: "Your application" })).toBeTruthy();
    expect(await screen.findByText("Draft")).toBeTruthy();
    expect(calls("create_seller_application")[0]?.[1]).toMatchObject({
      p_display_name: "Rangoli Home Studio",
      p_tax_segment: "B",
      p_home_state_code: "08",
    });
    expect(
      typeof (calls("create_seller_application")[0]?.[1] as Record<string, unknown>)
        .p_idempotency_key,
    ).toBe("string");
  });

  it.each([
    ["forbidden", /do not have permission/],
    ["already_has_store", /already have a store application/],
    ["invalid_input", /were not accepted/],
    [
      "Could not find the function api.create_seller_application in the schema cache",
      /not available yet/,
    ],
    ["something unexpected", /could not create your store/],
  ])("shows a clear message for %s and keeps the form open", async (message, text) => {
    serve({ create: async () => ({ data: null, error: { message } }) });
    const user = userEvent.setup();
    renderApp("/onboarding");
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.getByLabelText(/Store name/)).toBeTruthy();
  });

  it("retries a dropped connection with the SAME idempotency key", async () => {
    let n = 0;
    serve({
      create: async () => {
        n += 1;
        return n === 1
          ? { data: null, error: { message: "TypeError: Failed to fetch" } }
          : { data: app({ status: "applied", documents: [] }), error: null };
      },
    });
    const user = userEvent.setup();
    renderApp("/onboarding");
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText(/Check your connection/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await screen.findByRole("heading", { name: "Your application" });
    const keys = calls("create_seller_application").map(
      (c) => (c[1] as Record<string, unknown>).p_idempotency_key,
    );
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });
});
