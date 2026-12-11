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
const draft = (over: Record<string, unknown> = {}) => ({
  seller_id: SELLER,
  status: "applied",
  version: 3,
  display_name: "Pgt Store One",
  legal_name: null,
  tax_segment: "B",
  home_state_code: "08",
  gstin: null,
  enrolment_number: null,
  udyam_number: null,
  pan_last4: null,
  bank: null,
  documents: [],
  required_documents: [],
  missing: ["legal_name", "pan", "consent"],
  consent: { recorded: false, at: null },
  info_request: null,
  decision: null,
  can_edit: true,
  can_submit: false,
  ...over,
});

type Handler = (args: Record<string, unknown>) => unknown;
function serve(handlers: Record<string, Handler>, initial = draft()) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "get_my_application") return { data: initial, error: null };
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

describe("application actions", () => {
  it("shows nothing editable once the application is under review", async () => {
    serve({}, draft({ status: "kyc_pending", can_edit: false }));
    renderApp("/onboarding/status");
    await screen.findByText("Pgt Store One");
    expect(screen.queryByText("Business details")).toBeNull();
    expect(screen.queryByRole("button", { name: "Submit application" })).toBeNull();
  });

  it("encrypts the PAN first and sends only ciphertext to the RPC", async () => {
    supabaseMock.functions.invoke.mockResolvedValue({
      data: { enc: "AAECAwQF", last4: "234F", key_id: "dev-1" },
      error: null,
    });
    serve({ update_seller_application: () => draft({ version: 4, pan_last4: "234F" }) });
    const user = userEvent.setup();
    renderApp("/onboarding/status");
    await user.type(
      await screen.findByLabelText("Legal name (as on your documents)"),
      "Store One Traders",
    );
    await user.type(screen.getByLabelText(/^PAN/), "abcde1234f");
    await user.click(screen.getByRole("button", { name: "Save details" }));
    await waitFor(() => expect(calls("update_seller_application")).toHaveLength(1));
    expect(supabaseMock.functions.invoke).toHaveBeenCalledWith("encrypt-kyc-field", {
      body: { seller_id: SELLER, field: "pan", value: "ABCDE1234F" },
    });
    const args = calls("update_seller_application")[0]![1] as Record<string, unknown>;
    expect(args.p_expected_version).toBe(3);
    expect(args.p_patch).toEqual({
      legal_name: "Store One Traders",
      pan: { enc: "AAECAwQF", last4: "234F", key_id: "dev-1" },
    });
    expect(JSON.stringify(args)).not.toContain("ABCDE1234F");
    expect(await screen.findByText("Details saved.")).toBeTruthy();
  });

  it("rejects a malformed PAN before any call", async () => {
    serve({});
    const user = userEvent.setup();
    renderApp("/onboarding/status");
    await user.type(await screen.findByLabelText(/^PAN/), "12345");
    await user.click(screen.getByRole("button", { name: "Save details" }));
    expect(await screen.findByText("Enter a valid PAN, for example ABCDE1234F.")).toBeTruthy();
    expect(supabaseMock.functions.invoke).not.toHaveBeenCalled();
    expect(calls("update_seller_application")).toHaveLength(0);
  });

  it("explains a duplicate GSTIN", async () => {
    serve(
      { update_seller_application: () => new Error("duplicate_gstin") },
      draft({ tax_segment: "A" }),
    );
    const user = userEvent.setup();
    renderApp("/onboarding/status");
    await user.type(await screen.findByLabelText("GSTIN"), "08ABCDE1234F1Z5");
    await user.click(screen.getByRole("button", { name: "Save details" }));
    expect(
      await screen.findByText("This GSTIN is already registered with another store."),
    ).toBeTruthy();
  });

  it("uploads to the private bucket, then records the document", async () => {
    const upload = vi.fn(async (path: string) => ({ data: { path }, error: null }));
    supabaseMock.storage.from.mockReturnValue({ upload } as never);
    serve({
      add_kyc_document: () =>
        draft({
          documents: [
            { id: "d1", doc_type: "pan", status: "uploaded", created_at: "2026-12-11T10:00:00Z" },
          ],
        }),
    });
    const user = userEvent.setup();
    renderApp("/onboarding/status");
    const input = await screen.findByLabelText("File");
    await user.upload(input, new File(["%PDF"], "pan.pdf", { type: "application/pdf" }));
    await user.click(screen.getByRole("button", { name: "Upload" }));
    await waitFor(() => expect(calls("add_kyc_document")).toHaveLength(1));
    expect(supabaseMock.storage.from).toHaveBeenCalledWith("kyc-documents");
    const path = String(upload.mock.calls[0]![0]);
    expect(path).toMatch(new RegExp(`^sellers/${SELLER}/[0-9a-f-]{36}\\.pdf$`));
    const args = calls("add_kyc_document")[0]![1] as Record<string, unknown>;
    expect(args.p_storage_path).toBe(path);
    expect(args.p_doc_type).toBe("pan");
    expect(await screen.findByText("Document uploaded.")).toBeTruthy();
  });

  it("refuses a wrong file type and an oversized file without uploading", async () => {
    const upload = vi.fn();
    supabaseMock.storage.from.mockReturnValue({ upload } as never);
    serve({});
    const user = userEvent.setup({ applyAccept: false });
    renderApp("/onboarding/status");
    const input = await screen.findByLabelText("File");
    await user.upload(input, new File(["x"], "a.exe", { type: "application/x-msdownload" }));
    await user.click(screen.getByRole("button", { name: "Upload" }));
    expect(await screen.findByText("Choose a PDF, JPG, PNG or WebP file.")).toBeTruthy();
    const big = new File(["x"], "big.pdf", { type: "application/pdf" });
    Object.defineProperty(big, "size", { value: 6 * 1024 * 1024 });
    await user.upload(input, big);
    await user.click(screen.getByRole("button", { name: "Upload" }));
    expect(await screen.findByText("The file is larger than 5 MB.")).toBeTruthy();
    expect(upload).not.toHaveBeenCalled();
  });

  it("lists what is missing and keeps submit disabled", async () => {
    serve({}, draft({ missing: ["legal_name", "document:pan", "consent"] }));
    renderApp("/onboarding/status");
    expect(await screen.findByText("Still needed before you can submit")).toBeTruthy();
    const status = within(
      screen.getByRole("status", { name: "Still needed before you can submit" }),
    );
    expect(status.getByText("Legal name")).toBeTruthy();
    expect(status.getByText("Document: PAN card")).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Submit application" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it("records consent, then submits with the fresh version", async () => {
    const user = userEvent.setup();
    serve(
      {
        record_consent: () =>
          draft({
            version: 3,
            missing: [],
            consent: { recorded: true, at: "2026-12-11T10:00:00Z" },
          }),
        submit_kyc: () =>
          draft({ status: "kyc_pending", version: 4, can_edit: false, missing: [] }),
      },
      draft({ missing: ["consent"] }),
    );
    renderApp("/onboarding/status");
    const button = await screen.findByRole("button", { name: "Submit application" });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    await user.click(screen.getByRole("checkbox"));
    await user.click(button);
    await waitFor(() => expect(calls("submit_kyc")).toHaveLength(1));
    expect(calls("record_consent")[0]![1]).toMatchObject({
      p_seller_id: SELLER,
      p_notice_version: "v0-draft",
    });
    expect(calls("submit_kyc")[0]![1]).toMatchObject({
      p_seller_id: SELLER,
      p_expected_version: 3,
    });
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Submit application" })).toBeNull(),
    );
  });

  it("maps an incomplete answer from the server", async () => {
    const user = userEvent.setup();
    serve(
      { submit_kyc: () => new Error("incomplete") },
      draft({
        missing: [],
        consent: { recorded: true, at: "2026-12-11T10:00:00Z" },
        can_submit: true,
      }),
    );
    renderApp("/onboarding/status");
    await user.click(await screen.findByRole("button", { name: "Submit application" }));
    expect(await screen.findByText("Some required items are still missing.")).toBeTruthy();
  });
});
