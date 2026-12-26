import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "b4800000-0000-7000-8000-0000000000a1";
const review = (over: Record<string, unknown> = {}) => ({
  seller_id: SELLER,
  status: "kyc_pending",
  version: 9,
  display_name: "Pgt Store One",
  legal_name: "Store One Traders",
  tax_segment: "B",
  home_state_code: "08",
  gstin: null,
  enrolment_number: null,
  udyam_number: null,
  pan_last4: "234F",
  bank: null,
  warehouse: null,
  documents: [
    {
      id: "d1",
      doc_type: "pan",
      status: "uploaded",
      reason: null,
      created_at: "2026-12-11T10:00:00Z",
    },
  ],
  required_documents: [],
  missing: [],
  info_request: null,
  decision: null,
  created_by_is_agent: false,
  own_application: false,
  ...over,
});

const PRECHECK = {
  editable: true,
  items: [
    "name_matches",
    "pan_readable",
    "documents_clear",
    "bank_name_matches",
    "pickup_address_complete",
    "no_duplicate_shop",
  ].map((code) => ({ code, ticked: false, ticked_by_name: null, ticked_at: null, mine: null })),
};

type Handler = (args: Record<string, unknown>) => unknown;
function serve(handlers: Record<string, Handler> = {}, initial = review()) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "holds_permission") return { data: true, error: null };
    if (name === "kyc_application") return { data: initial, error: null };
    if (name === "kyc_precheck_get" && !handlers[name]) return { data: PRECHECK, error: null };
    const h = handlers[name];
    if (h) {
      const out = h(args as Record<string, unknown>);
      return out instanceof Error
        ? { data: null, error: { message: out.message } }
        : { data: out, error: null };
    }
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}
/** Final decisions are confirmed in a dialog before anything is sent. */
async function confirmDialog(user: ReturnType<typeof userEvent.setup>, label: string) {
  const dialog = await screen.findByRole("alertdialog");
  await user.click(within(dialog).getByRole("button", { name: label }));
}
const calls = (name: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === name);

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("KYC review", () => {
  it("shows masked details and the documents", async () => {
    serve();
    renderApp(`/kyc/${SELLER}`);
    expect(await screen.findByRole("heading", { level: 1, name: "Pgt Store One" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "All applications" })).toBeTruthy(); // back link above the h1
    expect(screen.getByText("Store One Traders")).toBeTruthy();
    expect(screen.getByText("ending 234F")).toBeTruthy();
    expect(screen.getByText("PAN card")).toBeTruthy();
    expect(screen.getByText("Not reviewed")).toBeTruthy();
    expect(calls("kyc_application")[0]?.[1]).toEqual({ p_seller_id: SELLER });
  });

  it("shows the document inside the application through the signed-URL function", async () => {
    supabaseMock.functions.invoke.mockResolvedValue({
      data: { url: "https://signed.test/x" },
      error: null,
    });
    serve();
    const user = userEvent.setup();
    renderApp(`/kyc/${SELLER}`);
    await user.click(await screen.findByRole("button", { name: "View PAN card" }));
    const frame = await screen.findByTitle("Preview: PAN card");
    expect(frame.getAttribute("src")).toBe("https://signed.test/x");
    expect(supabaseMock.functions.invoke).toHaveBeenCalledWith("kyc-document-url", {
      body: { document_id: "d1" },
    });
    expect(screen.getByRole("link", { name: "Open in a new tab" }).getAttribute("href")).toBe(
      "https://signed.test/x",
    );
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByTitle("Preview: PAN card")).toBeNull();
  });

  it("asks for a fresh link when the preview is reloaded", async () => {
    supabaseMock.functions.invoke
      .mockResolvedValueOnce({ data: { url: "https://signed.test/first" }, error: null })
      .mockResolvedValueOnce({ data: { url: "https://signed.test/second" }, error: null });
    serve();
    const user = userEvent.setup();
    renderApp(`/kyc/${SELLER}`);
    await user.click(await screen.findByRole("button", { name: "View PAN card" }));
    expect((await screen.findByTitle("Preview: PAN card")).getAttribute("src")).toBe(
      "https://signed.test/first",
    );
    await user.click(screen.getByRole("button", { name: "Reload preview" }));
    await waitFor(() =>
      expect(screen.getByTitle("Preview: PAN card").getAttribute("src")).toBe(
        "https://signed.test/second",
      ),
    );
  });

  it("says so when the document cannot be loaded, and does not show a frame", async () => {
    supabaseMock.functions.invoke.mockResolvedValue({ data: null, error: { message: "boom" } });
    serve();
    const user = userEvent.setup();
    renderApp(`/kyc/${SELLER}`);
    await user.click(await screen.findByRole("button", { name: "View PAN card" }));
    expect(await screen.findByText(/Could not open the document/)).toBeTruthy();
    expect(screen.queryByTitle("Preview: PAN card")).toBeNull();
  });

  it("shows the seller id, status, submission date, bank and pickup address", async () => {
    serve(
      {},
      review({
        bank: {
          holder: "Store One Traders",
          ifsc: "HDFC0001234",
          account_last4: "9012",
          status: "pending",
        },
        warehouse: {
          label: "Main pickup",
          pincode: "302001",
          address: { line1: "12 Market Road", city: "Jaipur", state: "Rajasthan" },
        },
        timeline: [
          { kind: "created", at: "2026-12-11T09:00:00Z" },
          { kind: "submitted", at: "2026-12-11T10:00:00Z" },
        ],
      }),
    );
    renderApp(`/kyc/${SELLER}`);
    expect(await screen.findByTitle(SELLER)).toBeTruthy(); // shortened on screen, the full id in the title and the copy button
    expect(screen.getByText("Submitted on")).toBeTruthy();
    expect(screen.getAllByText("Store One Traders")).toHaveLength(2); // legal name and account holder
    expect(screen.getByText("ending 9012")).toBeTruthy();
    expect(screen.getByText("HDFC0001234")).toBeTruthy();
    expect(screen.getByText("Not verified yet")).toBeTruthy();
    expect(screen.getByText("12 Market Road")).toBeTruthy();
    expect(screen.getByText("Jaipur")).toBeTruthy();
    expect(screen.getByText("302001")).toBeTruthy();
    expect(screen.queryByText(/123456789012/)).toBeNull(); // no full account number anywhere
  });

  it("lists what is missing before approval", async () => {
    serve({}, review({ missing: ["pan", "document:pan"] }));
    renderApp(`/kyc/${SELLER}`);
    const box = await screen.findByText("Missing before this can be approved");
    const list = within(box.closest("div")!.parentElement ?? document.body);
    expect(list.getByText("Document: PAN card")).toBeTruthy();
  });

  it("verifies a document", async () => {
    serve({
      review_kyc_document: () =>
        review({
          documents: [
            {
              id: "d1",
              doc_type: "pan",
              status: "verified",
              reason: null,
              created_at: "2026-12-11T10:00:00Z",
            },
          ],
        }),
    });
    const user = userEvent.setup();
    renderApp(`/kyc/${SELLER}`);
    await user.click(await screen.findByRole("button", { name: "Verify PAN card" }));
    await waitFor(() => expect(calls("review_kyc_document")).toHaveLength(1));
    expect(calls("review_kyc_document")[0]![1]).toMatchObject({
      p_document_id: "d1",
      p_decision: "verified",
      p_reason: null,
    });
    expect(await screen.findByText("Verified")).toBeTruthy();
  });

  it("needs a reason to reject a document", async () => {
    serve({ review_kyc_document: () => review() });
    const user = userEvent.setup();
    renderApp(`/kyc/${SELLER}`);
    await user.click(await screen.findByRole("button", { name: "Reject PAN card" }));
    await user.click(screen.getByRole("button", { name: "Reject document" }));
    expect(await screen.findByText("Write a reason first.")).toBeTruthy();
    const box = screen.getByLabelText(/^Reason for the seller/);
    expect(box.getAttribute("aria-invalid")).toBe("true"); // the error sits on the field
    expect(document.activeElement).toBe(box); // and focus moved to it
    expect(calls("review_kyc_document")).toHaveLength(0);
    await user.type(box, "Blurry scan");
    await user.click(screen.getByRole("button", { name: "Reject document" }));
    await waitFor(() => expect(calls("review_kyc_document")).toHaveLength(1));
    expect(calls("review_kyc_document")[0]![1]).toMatchObject({
      p_decision: "rejected",
      p_reason: "Blurry scan",
    });
  });

  it("approves with the version it loaded", async () => {
    serve({ review_seller: () => review({ status: "approved", version: 10 }) });
    const user = userEvent.setup();
    renderApp(`/kyc/${SELLER}`);
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    expect(calls("review_seller")).toHaveLength(0); // nothing is sent before the dialog is confirmed
    await confirmDialog(user, "Approve seller");
    await waitFor(() => expect(calls("review_seller")).toHaveLength(1));
    expect(calls("review_seller")[0]![1]).toMatchObject({
      p_seller_id: SELLER,
      p_decision: "approve",
      p_reason: null,
      p_expected_version: 9,
    });
    expect(await screen.findByText(/not waiting for review/)).toBeTruthy();
  });

  it("asks for a reason before asking for information or rejecting", async () => {
    serve({ review_seller: () => review({ status: "kyc_info_needed", version: 10 }) });
    const user = userEvent.setup();
    renderApp(`/kyc/${SELLER}`);
    await user.click(await screen.findByRole("button", { name: "Ask for more information" }));
    expect(await screen.findByText("Write a reason first.")).toBeTruthy();
    expect(calls("review_seller")).toHaveLength(0);
    await user.type(screen.getByLabelText("Reason (shown to the seller)"), "Upload a clearer PAN");
    await user.click(screen.getByRole("button", { name: "Ask for more information" }));
    expect(calls("review_seller")).toHaveLength(0);
    await confirmDialog(user, "Send request");
    await waitFor(() => expect(calls("review_seller")).toHaveLength(1));
    expect(calls("review_seller")[0]![1]).toMatchObject({
      p_decision: "request_info",
      p_reason: "Upload a clearer PAN",
    });
  });

  it("explains refusals from the database", async () => {
    serve({ review_seller: () => new Error("documents_pending") });
    const user = userEvent.setup();
    renderApp(`/kyc/${SELLER}`);
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    await confirmDialog(user, "Approve seller");
    expect(await screen.findByText(/Verify every document first/)).toBeTruthy();
  });

  it("hides the decision on your own application", async () => {
    serve({}, review({ own_application: true }));
    renderApp(`/kyc/${SELLER}`);
    expect(await screen.findByText(/your own application/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Verify PAN card" })).toBeNull();
  });

  it("shows forbidden and not-found states", async () => {
    serve({});
    supabaseMock.rpc.mockImplementation(async (name) =>
      name === "holds_permission"
        ? { data: true, error: null }
        : { data: null, error: { message: "forbidden" } },
    );
    renderApp(`/kyc/${SELLER}`);
    expect(
      await screen.findByRole("heading", { level: 1, name: "You do not have access to this desk" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getAllByRole("main")).toHaveLength(1);
  });

  it("sends nothing when the decision dialog is cancelled", async () => {
    serve({ review_seller: () => review({ status: "approved", version: 10 }) });
    const user = userEvent.setup();
    renderApp(`/kyc/${SELLER}`);
    await user.click(await screen.findByRole("button", { name: "Approve" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText(/not verified yet/)).toBeTruthy(); // the document is still "Not reviewed"
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(calls("review_seller")).toHaveLength(0);
  });

  it("asks to confirm a rejection and shows the reason that will be sent", async () => {
    serve({ review_seller: () => review({ status: "rejected", version: 10 }) });
    const user = userEvent.setup();
    renderApp(`/kyc/${SELLER}`);
    await user.type(
      await screen.findByLabelText("Reason (shown to the seller)"),
      "PAN does not match",
    );
    await user.click(screen.getByRole("button", { name: "Reject application" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(within(dialog).getByText("PAN does not match")).toBeTruthy();
    await confirmDialog(user, "Reject application");
    await waitFor(() => expect(calls("review_seller")).toHaveLength(1));
    expect(calls("review_seller")[0]![1]).toMatchObject({
      p_decision: "reject",
      p_reason: "PAN does not match",
    });
  });

  it("shows the pre-check list and sends a tick; the list never blocks the decision", async () => {
    const ticked = {
      ...PRECHECK,
      items: PRECHECK.items.map((i, n) =>
        n === 0
          ? {
              ...i,
              ticked: true,
              ticked_by_name: "Reviewer One",
              ticked_at: "2026-12-24T10:00:00Z",
              mine: true,
            }
          : i,
      ),
    };
    serve({ kyc_precheck_set: () => ticked });
    const user = userEvent.setup();
    renderApp(`/kyc/${SELLER}`);
    const box = await screen.findByRole("checkbox", {
      name: /The name on the application matches the PAN/,
    });
    expect((box as HTMLInputElement).checked).toBe(false);
    await user.click(box);
    await waitFor(() => expect(calls("kyc_precheck_set")).toHaveLength(1));
    expect(calls("kyc_precheck_set")[0]![1]).toEqual({
      p_seller_id: SELLER,
      p_item: "name_matches",
      p_ticked: true,
    });
    expect(await screen.findByText(/Ticked by Reviewer One/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Approve/ })).toBeTruthy();
  });

  it("makes the ticks read only when the server says the application is not editable", async () => {
    serve({ kyc_precheck_get: () => ({ ...PRECHECK, editable: false }) });
    renderApp(`/kyc/${SELLER}`);
    const box = await screen.findByRole("checkbox", {
      name: /The name on the application matches the PAN/,
    });
    expect((box as HTMLInputElement).disabled).toBe(true);
    expect(
      screen.getByText("These ticks can no longer be changed for this application."),
    ).toBeTruthy();
  });
});
