import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const PID = "d2540000-0000-7000-8000-000000000001";
const row = (over: Record<string, unknown> = {}) => ({
  code: "fssai",
  name: "fssai",
  required: true,
  required_count: 1,
  categories: ["Food"],
  status: "missing",
  number: null,
  expires_on: null,
  note: null,
  entered_at: null,
  verified_at: null,
  verified_by_you: null,
  ...over,
});
let checklist: unknown[] = [];
let failWith: string | null = null;
let canEdit = true;
const calls = (n: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === n);

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  checklist = [row()];
  failWith = null;
  canEdit = true;
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "holds_permission") return { data: true, error: null };
    if (name === "moderation_product")
      return {
        data: {
          product_id: PID,
          seller_id: "s1",
          title: "Pickle",
          description: "",
          category: { id: "c1", name: "Food" },
          hsn_code: "2001",
          origin_country: "IN",
          is_maker_made: true,
          status: "in_review",
          version: 2,
          review_reason: null,
          skus: [],
          images: [],
          missing: [],
          seller: { id: "s1", display_name: "Img One" },
          own_product: false,
        },
        error: null,
      };
    if (name === "moderation_takedown_state") return { data: null, error: { message: "x" } };
    if (name === "admin_seller_licences")
      return {
        data: {
          seller: { id: "s1", display_name: "Img One" },
          checklist,
          codes: ["fssai", "toys"],
          can_edit: canEdit,
        },
        error: null,
      };
    if (
      [
        "admin_seller_licence_save",
        "admin_seller_licence_verify",
        "admin_seller_licence_remove",
      ].includes(name)
    ) {
      if (failWith) return { data: null, error: { message: failWith } };
      return { data: { ok: true }, error: null };
    }
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
});

describe("shop licences on the review page", () => {
  it("shows what is missing and what the categories need", async () => {
    renderApp(`/moderation/${PID}`);
    expect(await screen.findByText("Licences of Img One")).toBeTruthy();
    expect(screen.getByText("Missing")).toBeTruthy();
    expect(screen.getByText("Needed by: Food")).toBeTruthy();
  });

  it("shows the FSSAI number large, and who entered it", async () => {
    checklist = [
      row({
        status: "unverified",
        number: "12345678901234",
        entered_at: "2026-12-01T01:00:00Z",
        entered_by_shop: true,
      }),
    ];
    renderApp(`/moderation/${PID}`);
    expect(await screen.findByText("12345678901234")).toBeTruthy();
    expect(screen.getByText("FSSAI number:")).toBeTruthy();
    expect(screen.getByText(/Entered by the shop's owner\./)).toBeTruthy();
    expect(screen.getByText(/Compare it with the licence certificate/)).toBeTruthy();
  });

  it("says staff entered it, with no reminder to compare", async () => {
    checklist = [
      row({
        status: "verified",
        number: "12345678901234",
        verified_at: "2026-12-02T01:00:00Z",
        entered_by_shop: false,
      }),
    ];
    renderApp(`/moderation/${PID}`);
    expect(await screen.findByText(/Entered by Korza staff\./)).toBeTruthy();
    expect(screen.queryByText(/Compare it with the licence certificate/)).toBeNull();
  });

  it("shows the checklist read only to staff who may read but not edit it", async () => {
    checklist = [row({ status: "unverified", number: "12345678901234", entered_by_shop: true })];
    canEdit = false;
    renderApp(`/moderation/${PID}`);
    expect(await screen.findByText("12345678901234")).toBeTruthy();
    expect(screen.getByText(/Only a listing moderator can record, verify or remove/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Mark as verified" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save record" })).toBeNull();
  });

  it("records a licence with the kind, number and expiry", async () => {
    const user = userEvent.setup();
    renderApp(`/moderation/${PID}`);
    await screen.findByText("Licences of Img One");
    await user.click(screen.getByRole("button", { name: "Save record" }));
    expect(await screen.findByText("Choose a kind and write the licence number.")).toBeTruthy();
    expect(calls("admin_seller_licence_save")).toHaveLength(0);
    await user.selectOptions(screen.getByLabelText(/Kind/), "fssai");
    await user.type(screen.getByLabelText(/Licence number/), "12345678901234");
    await user.click(screen.getByRole("button", { name: "Save record" }));
    await waitFor(() => expect(calls("admin_seller_licence_save")).toHaveLength(1));
    expect(calls("admin_seller_licence_save")[0]![1]).toEqual({
      p_seller_id: "s1",
      p_code: "fssai",
      p_number: "12345678901234",
      p_expires_on: null,
      p_note: null,
    });
  });

  it("verifies an unverified licence", async () => {
    checklist = [
      row({ status: "unverified", number: "12345678901234", entered_at: "2026-12-01T01:00:00Z" }),
    ];
    const user = userEvent.setup();
    renderApp(`/moderation/${PID}`);
    await user.click(await screen.findByRole("button", { name: "Mark as verified" }));
    await waitFor(() => expect(calls("admin_seller_licence_verify")).toHaveLength(1));
    expect(calls("admin_seller_licence_verify")[0]![1]).toEqual({
      p_seller_id: "s1",
      p_code: "fssai",
    });
  });

  it("offers no verify button for an expired licence and says why a save was refused", async () => {
    checklist = [row({ status: "expired", number: "1234567890", expires_on: "2020-01-01" })];
    failWith = "maker_checker";
    const user = userEvent.setup();
    renderApp(`/moderation/${PID}`);
    await screen.findByText("Expired");
    expect(screen.queryByRole("button", { name: "Mark as verified" })).toBeNull();
    await user.selectOptions(screen.getByLabelText(/Kind/), "fssai");
    await user.type(screen.getByLabelText(/Licence number/), "12345678901234");
    await user.click(screen.getByRole("button", { name: "Save record" }));
    expect(await screen.findByText("You cannot act on a shop you own or created.")).toBeTruthy();
  });
});
