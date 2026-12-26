import { screen } from "@testing-library/react";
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

function serve(reply: () => Promise<{ data: unknown; error: unknown }>) {
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "seller_my_licences") return reply();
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
    expect(screen.queryByRole("button", { name: /edit|save|verify/i })).toBeNull();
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
});
