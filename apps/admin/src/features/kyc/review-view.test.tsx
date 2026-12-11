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

type Handler = (args: Record<string, unknown>) => unknown;
function serve(handlers: Record<string, Handler> = {}, initial = review()) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "holds_permission") return { data: true, error: null };
    if (name === "kyc_application") return { data: initial, error: null };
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
    expect(await screen.findByText("Pgt Store One")).toBeTruthy();
    expect(screen.getByText("Store One Traders")).toBeTruthy();
    expect(screen.getByText("ending 234F")).toBeTruthy();
    expect(screen.getByText("PAN card")).toBeTruthy();
    expect(screen.getByText("Not reviewed")).toBeTruthy();
    expect(calls("kyc_application")[0]?.[1]).toEqual({ p_seller_id: SELLER });
  });

  it("opens a document through the signed-URL function", async () => {
    supabaseMock.functions.invoke.mockResolvedValue({
      data: { url: "https://signed.test/x" },
      error: null,
    });
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    serve();
    const user = userEvent.setup();
    renderApp(`/kyc/${SELLER}`);
    await user.click(await screen.findByRole("button", { name: "View PAN card" }));
    await waitFor(() => expect(open).toHaveBeenCalled());
    expect(supabaseMock.functions.invoke).toHaveBeenCalledWith("kyc-document-url", {
      body: { document_id: "d1" },
    });
    expect(open.mock.calls[0]?.[0]).toBe("https://signed.test/x");
    open.mockRestore();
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
    await user.click(screen.getByRole("button", { name: "Confirm rejection" }));
    expect(await screen.findByText("Write a reason first.")).toBeTruthy();
    expect(calls("review_kyc_document")).toHaveLength(0);
    await user.type(screen.getByLabelText("Reason for the seller"), "Blurry scan");
    await user.click(screen.getByRole("button", { name: "Confirm rejection" }));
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
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText("You do not have access to review applications.")).toBeTruthy();
  });
});
