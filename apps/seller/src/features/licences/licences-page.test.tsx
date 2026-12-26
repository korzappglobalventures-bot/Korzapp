import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "b2540000-0000-7000-8000-0000000000a1";
const row = (over: Record<string, unknown> = {}) => ({
  code: "fssai",
  name: "fssai",
  required: true,
  required_count: 1,
  categories: ["Food"],
  status: "unverified",
  number: "12345678901234",
  expires_on: null,
  entered_at: "2026-12-01T01:00:00Z",
  verified_at: null,
  ...over,
});

function serve(
  reply: () => Promise<{ data: unknown; error: unknown }>,
  save: () => Promise<{ data: unknown; error: unknown }> = async () => ({
    data: { code: "fssai", status: "unverified" },
    error: null,
  }),
) {
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "seller_my_licences") return reply();
    if (name === "seller_save_fssai") return save();
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("seller licences page", () => {
  it("shows the status, number and the categories that need it", async () => {
    serve(async () => ({
      data: { checklist: [row({ status: "verified", verified_at: "2026-12-02T01:00:00Z" })] },
      error: null,
    }));
    renderApp("/settings/licences");
    expect(await screen.findByText("Verified")).toBeTruthy();
    expect(screen.getByText("Needed for: Food")).toBeTruthy();
    expect(screen.getByText(/Number 12345678901234/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /edit|verify/i })).toBeNull();
  });

  it("says plainly when no licence is needed", async () => {
    serve(async () => ({ data: { checklist: [] }, error: null }));
    renderApp("/settings/licences");
    expect(await screen.findByText("None of your categories asks for a licence.")).toBeTruthy();
  });

  it("offers a retry when the read fails", async () => {
    serve(async () => ({ data: null, error: { message: "boom" } }));
    renderApp("/settings/licences");
    expect(
      await screen.findByText("We could not load your licences", {}, { timeout: 5000 }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("saves the FSSAI number once, with spaces removed", async () => {
    serve(async () => ({ data: { checklist: [] }, error: null }));
    const user = userEvent.setup();
    renderApp("/settings/licences");
    await user.type(
      await screen.findByLabelText(/FSSAI licence or registration number/),
      "1234 5678 9012 34",
    );
    await user.click(screen.getByRole("button", { name: "Save FSSAI number" }));
    await waitFor(() =>
      expect(supabaseMock.rpc.mock.calls.filter((c) => c[0] === "seller_save_fssai")).toHaveLength(
        1,
      ),
    );
    expect(supabaseMock.rpc.mock.calls.find((c) => c[0] === "seller_save_fssai")![1]).toEqual({
      p_seller_id: null,
      p_number: "12345678901234",
      p_expires_on: null,
    });
    expect(await screen.findByText("Saved. Korza will check it.")).toBeTruthy();
  });

  it("does not send a number that is not 14 digits", async () => {
    serve(async () => ({ data: { checklist: [] }, error: null }));
    const user = userEvent.setup();
    renderApp("/settings/licences");
    await user.type(await screen.findByLabelText(/FSSAI licence or registration number/), "12345");
    await user.click(screen.getByRole("button", { name: "Save FSSAI number" }));
    expect(
      await screen.findByText("Enter the 14-digit number, and a date that is not in the past."),
    ).toBeTruthy();
    expect(supabaseMock.rpc.mock.calls.filter((c) => c[0] === "seller_save_fssai")).toHaveLength(0);
  });

  it("shows the saved number and asks for a fresh one when the server refuses", async () => {
    serve(
      async () => ({ data: { checklist: [row()] }, error: null }),
      async () => ({ data: null, error: { message: "invalid_input" } }),
    );
    const user = userEvent.setup();
    renderApp("/settings/licences");
    const box = (await screen.findByLabelText(
      /FSSAI licence or registration number/,
    )) as HTMLInputElement;
    expect(box.value).toBe("12345678901234");
    await user.click(screen.getByRole("button", { name: "Save FSSAI number" }));
    expect(
      await screen.findByText("Enter the 14-digit number, and a date that is not in the past."),
    ).toBeTruthy();
  });
});
