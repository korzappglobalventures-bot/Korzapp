import { screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { paragraphs, parseAgreement } from "./agreement";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "56750000-0000-7000-8000-000000000001";

function serve(page: (locale: string) => unknown) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "my_seller_access")
      return { data: { seller_count: 1, agent_only: false }, error: null };
    if (name === "my_notifications")
      return { data: { items: [], next: null, unread_count: 0 }, error: null };
    if (name === "get_static_page") {
      const a = (args ?? {}) as Record<string, unknown>;
      expect(a["p_key"]).toBe("seller_agreement");
      const out = page(String(a["p_locale"]));
      return out instanceof Error
        ? { data: null, error: { message: out.message } }
        : { data: out, error: null };
    }
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("seller agreement (class A 12)", () => {
  it("parses only a page with a title and a body", () => {
    expect(parseAgreement(null)).toBeNull();
    expect(parseAgreement({ title: "T", body: "  " })).toBeNull();
    expect(parseAgreement({ title: "T", body: "B", version: 2, published_at: "x" })).toEqual({
      title: "T",
      body: "B",
      version: 2,
      publishedAt: "x",
    });
    expect(paragraphs("one\nline\n\n\ntwo")).toEqual(["one\nline", "two"]);
  });

  it("shows the published text as paragraphs with its date and version", async () => {
    serve(() => ({
      title: "Korzapp seller terms",
      body: "First paragraph.\n\nSecond paragraph.",
      version: 3,
      published_at: "2026-12-20T10:00:00Z",
    }));
    renderApp("/settings/agreement");
    expect(
      await screen.findByRole("heading", { name: "Korzapp seller terms" }, { timeout: 4000 }),
    ).toBeTruthy();
    expect(screen.getByText("First paragraph.")).toBeTruthy();
    expect(screen.getByText("Second paragraph.")).toBeTruthy();
    expect(screen.getByText(/version 3/)).toBeTruthy();
  });

  it("says plainly that nothing is published, with no wording of its own", async () => {
    serve(() => null);
    renderApp("/settings/agreement");
    expect(await screen.findByText("The seller agreement is not published yet")).toBeTruthy();
  });

  it("shows an error with a retry when the read fails", async () => {
    serve(() => new Error("boom"));
    renderApp("/settings/agreement");
    expect(
      await screen.findByText("Could not load the seller agreement", {}, { timeout: 4000 }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("is listed on More", async () => {
    serve(() => null);
    renderApp("/more");
    expect(await screen.findByRole("link", { name: /Seller agreement/ })).toBeTruthy();
  });
});
