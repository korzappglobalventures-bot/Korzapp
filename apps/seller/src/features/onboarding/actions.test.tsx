import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { resetDrafts } from "./drafts";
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
/** The five-step flow opens on the first step that is not done; tests jump to the step they are about. */
async function go(user: ReturnType<typeof userEvent.setup>, step: RegExp) {
  const nav = await screen.findByRole("navigation", { name: "Application steps" });
  await user.click(within(nav).getByRole("button", { name: step }));
}
const calls = (name: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === name);

beforeEach(() => {
  resetDrafts();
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
    await user.click(screen.getByRole("button", { name: "Save and continue" }));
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
    // saving a step moves on to the next one (bank account)
    expect(await screen.findByText("Step 2 of 5")).toBeTruthy();
    expect(screen.getByLabelText(/^IFSC code/)).toBeTruthy();
  });

  it("rejects a malformed PAN before any call", async () => {
    serve({});
    const user = userEvent.setup();
    renderApp("/onboarding/status");
    await user.type(await screen.findByLabelText(/^PAN/), "12345");
    await user.click(screen.getByRole("button", { name: "Save and continue" }));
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
    await user.click(screen.getByRole("button", { name: "Save and continue" }));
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
    await go(user, /Documents/);
    // the shared FileInput hides the native input beside its "Choose file" button
    await screen.findByText("Choose file");
    const input = document.querySelector("input[type=file]") as HTMLInputElement;
    await user.upload(input, new File(["%PDF"], "pan.pdf", { type: "application/pdf" }));
    await user.click(screen.getByRole("button", { name: "Upload document" }));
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
    await go(user, /Documents/);
    // the shared FileInput hides the native input beside its "Choose file" button
    await screen.findByText("Choose file");
    const input = document.querySelector("input[type=file]") as HTMLInputElement;
    await user.upload(input, new File(["x"], "a.exe", { type: "application/x-msdownload" }));
    await user.click(screen.getByRole("button", { name: "Upload document" }));
    expect(await screen.findByText("Choose a PDF, JPG, PNG or WebP file.")).toBeTruthy();
    const big = new File(["x"], "big.pdf", { type: "application/pdf" });
    Object.defineProperty(big, "size", { value: 6 * 1024 * 1024 });
    await user.upload(input, big);
    await user.click(screen.getByRole("button", { name: "Upload document" }));
    expect(await screen.findByText("The file is larger than 5 MB.")).toBeTruthy();
    expect(upload).not.toHaveBeenCalled();
  });

  it("lists what is missing and keeps submit disabled", async () => {
    serve({}, draft({ missing: ["legal_name", "document:pan", "consent"] }));
    const user = userEvent.setup();
    renderApp("/onboarding/status");
    await go(user, /Submit/);
    expect(await screen.findByText("Still needed before you can submit")).toBeTruthy();
    const status = within(
      screen.getByRole("status", { name: "Still needed before you can submit" }),
    );
    // Each gap is a button that opens the step where it is filled in (backlog seller-onboarding-settings-20).
    expect(
      status.getByRole("button", { name: "Legal name: add it in the Business step" }),
    ).toBeTruthy();
    expect(
      status.getByRole("button", { name: "Document: PAN card: add it in the Documents step" }),
    ).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Submit application" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await user.click(status.getByRole("button", { name: /Legal name/ }));
    expect(await screen.findByText("Step 1 of 5")).toBeTruthy();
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
    await go(user, /Submit/);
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
    await go(user, /Submit/);
    await user.click(await screen.findByRole("button", { name: "Submit application" }));
    expect(await screen.findByText("Some required items are still missing.")).toBeTruthy();
  });

  it("keeps the refusal on screen when the first submit records consent and is then refused", async () => {
    // Recording consent changes the application's version and missing list; the panel must not be rebuilt by that,
    // or the error of the refused submit is set on a copy that is already gone.
    const user = userEvent.setup();
    serve(
      {
        record_consent: () =>
          draft({
            version: 3,
            missing: [],
            consent: { recorded: true, at: "2026-12-11T10:00:00Z" },
          }),
        submit_kyc: () => new Error("incomplete"),
      },
      draft({ missing: ["consent"] }),
    );
    renderApp("/onboarding/status");
    await go(user, /Submit/);
    await user.click(screen.getByRole("checkbox"));
    await user.click(await screen.findByRole("button", { name: "Submit application" }));
    await waitFor(() => expect(calls("submit_kyc")).toHaveLength(1));
    expect(await screen.findByText("Some required items are still missing.")).toBeTruthy();
  });

  it("shows the five steps and opens on the first one that is not done", async () => {
    serve({}, draft({ missing: ["consent"] }));
    renderApp("/onboarding/status");
    expect(await screen.findByText("Step 2 of 5")).toBeTruthy(); // business details are complete: bank is next
    const nav = screen.getByRole("navigation", { name: "Application steps" });
    expect(within(nav).getAllByRole("button")).toHaveLength(5);
    expect(screen.getByLabelText(/^Account holder name/)).toBeTruthy();
  });

  it("walks back and forward with Previous step and Skip for now", async () => {
    const user = userEvent.setup();
    serve({}, draft({ missing: ["consent"] }));
    renderApp("/onboarding/status");
    await screen.findByText("Step 2 of 5");
    await user.click(screen.getByRole("button", { name: "Skip for now" }));
    expect(await screen.findByText("Step 3 of 5")).toBeTruthy();
    expect(screen.getByLabelText(/^PIN code/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Previous step" }));
    expect(await screen.findByText("Step 2 of 5")).toBeTruthy();
  });

  describe("bank account step", () => {
    const toBank = async () => {
      const user = userEvent.setup();
      renderApp("/onboarding/status");
      await screen.findByText("Step 2 of 5");
      return user;
    };
    const bankApp = () => draft({ missing: ["consent"], legal_name: "Store One Traders" });

    it("checks the fields before any call", async () => {
      serve({}, bankApp());
      const user = await toBank();
      await user.type(screen.getByLabelText(/^Account number(?! again)/), "123");
      await user.type(screen.getByLabelText(/^IFSC code/), "BAD");
      await user.click(screen.getByRole("button", { name: "Save and continue" }));
      expect(
        await screen.findByText("Enter a valid account number (9 to 18 digits)."),
      ).toBeTruthy();
      expect(screen.getByText("Enter a valid IFSC code, for example HDFC0001234.")).toBeTruthy();
      expect(supabaseMock.functions.invoke).not.toHaveBeenCalled();
      expect(calls("update_seller_application")).toHaveLength(0);
    });

    it("needs the account number typed twice", async () => {
      serve({}, bankApp());
      const user = await toBank();
      await user.type(screen.getByLabelText(/^Account number(?! again)/), "123456789012");
      await user.type(screen.getByLabelText(/^Account number again/), "123456789013");
      await user.type(screen.getByLabelText(/^IFSC code/), "hdfc0001234");
      await user.click(screen.getByRole("button", { name: "Save and continue" }));
      expect(await screen.findByText("The two account numbers do not match.")).toBeTruthy();
      expect(calls("update_seller_application")).toHaveLength(0);
    });

    it("encrypts the number first and sends only ciphertext and the last four digits", async () => {
      supabaseMock.functions.invoke.mockResolvedValue({
        data: { enc: "AAECAwQF", last4: "9012", key_id: "dev-1" },
        error: null,
      });
      serve(
        {
          update_seller_application: () =>
            draft({
              version: 4,
              missing: ["consent"],
              bank: {
                holder: "Store One Traders",
                ifsc: "HDFC0001234",
                account_last4: "9012",
                status: "pending",
              },
            }),
        },
        bankApp(),
      );
      const user = await toBank();
      await user.type(screen.getByLabelText(/^Account number(?! again)/), "123456789012");
      await user.type(screen.getByLabelText(/^Account number again/), "123456789012");
      await user.type(screen.getByLabelText(/^IFSC code/), "hdfc0001234");
      await user.click(screen.getByRole("button", { name: "Save and continue" }));
      await waitFor(() => expect(calls("update_seller_application")).toHaveLength(1));
      expect(supabaseMock.functions.invoke).toHaveBeenCalledWith("encrypt-kyc-field", {
        body: { seller_id: SELLER, field: "bank_account", value: "123456789012" },
      });
      const args = calls("update_seller_application")[0]![1] as Record<string, unknown>;
      expect(args.p_patch).toEqual({
        bank: {
          holder: "Store One Traders",
          ifsc: "HDFC0001234",
          account_enc: "AAECAwQF",
          account_last4: "9012",
          key_id: "dev-1",
        },
      });
      expect(JSON.stringify(args)).not.toContain("123456789012");
      expect(await screen.findByText("Step 3 of 5")).toBeTruthy(); // on to the pickup address
    });
  });

  describe("pickup address step", () => {
    it("checks the fields, then saves the address and moves on", async () => {
      serve(
        {
          update_seller_application: () =>
            draft({
              version: 4,
              missing: ["consent"],
              warehouse: {
                label: "Main pickup",
                address: { line1: "12 Market Road", city: "Kota" },
                pincode: "302001",
              },
            }),
        },
        draft({
          missing: ["consent"],
          legal_name: "Store One Traders",
          bank: {
            holder: "Store One Traders",
            ifsc: "HDFC0001234",
            account_last4: "9012",
            status: "pending",
          },
        }),
      );
      const user = userEvent.setup();
      renderApp("/onboarding/status");
      await screen.findByText("Step 3 of 5");
      await user.type(screen.getByLabelText(/^PIN code/), "12");
      await user.click(screen.getByRole("button", { name: "Save and continue" }));
      expect(await screen.findByText("Enter a valid 6-digit PIN code.")).toBeTruthy();
      expect(calls("update_seller_application")).toHaveLength(0);
      await user.type(screen.getByLabelText(/^Address line 1/), "12 Market Road");
      await user.selectOptions(screen.getByLabelText(/^City/), "Kota");
      await user.clear(screen.getByLabelText(/^PIN code/));
      await user.type(screen.getByLabelText(/^PIN code/), "302001");
      await user.click(screen.getByRole("button", { name: "Save and continue" }));
      await waitFor(() => expect(calls("update_seller_application")).toHaveLength(1));
      const patch = (
        calls("update_seller_application")[0]![1] as {
          p_patch: { warehouse: Record<string, unknown> };
        }
      ).p_patch;
      expect(patch.warehouse).toMatchObject({
        label: "Main pickup",
        pincode: "302001",
        address: { line1: "12 Market Road", city: "Kota", state_code: "08" },
      });
      expect(await screen.findByText("Step 4 of 5")).toBeTruthy();
    });
  });

  it("says bank and pickup are optional for submission but needed later", async () => {
    const user = userEvent.setup();
    serve({}, draft({ missing: ["consent"], legal_name: "Store One Traders" }));
    renderApp("/onboarding/status");
    await go(user, /Submit/);
    expect(await screen.findByText(/not added a bank account or a pickup address/)).toBeTruthy();
  });
});

describe("typed values survive moving between steps", () => {
  it("keeps the business details when the seller visits the bank step and comes back", async () => {
    const user = userEvent.setup();
    serve({}, draft({ missing: ["legal_name", "pan", "consent"] }));
    renderApp("/onboarding/status");
    await screen.findByText("Step 1 of 5");
    await user.type(
      screen.getByLabelText("Legal name (as on your documents)"),
      "Store Two Traders",
    );
    await user.type(screen.getByLabelText(/^PAN/), "ABCDE1234F");
    await go(user, /Bank/);
    await user.type(await screen.findByLabelText(/^Account holder name/), "Store Two");
    await go(user, /Business/);
    expect(
      (screen.getByLabelText("Legal name (as on your documents)") as HTMLInputElement).value,
    ).toBe("Store Two Traders");
    expect((screen.getByLabelText(/^PAN/) as HTMLInputElement).value).toBe("ABCDE1234F");
    await go(user, /Bank/);
    expect((screen.getByLabelText(/^Account holder name/) as HTMLInputElement).value).toBe(
      "Store Two",
    );
  });
});
