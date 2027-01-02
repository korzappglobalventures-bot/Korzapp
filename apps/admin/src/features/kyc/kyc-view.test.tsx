import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const item = (n: number, over: Record<string, unknown> = {}) => ({
  seller_id: `s-${n}`,
  display_name: `Store ${n}`,
  legal_name: null,
  tax_segment: "A",
  home_state_code: "08",
  gstin: null,
  enrolment_number: null,
  udyam_number: null,
  pan_last4: "234F",
  bank_last4: "4321",
  created_by_is_agent: false,
  submitted_at: `2026-12-10T0${n}:00:00Z`,
  age_hours: 30,
  document_count: 2,
  documents_pending: 1,
  ...over,
});

type Reply = Promise<{ data: unknown; error: unknown }>;
function serve(queue: (args: Record<string, unknown>) => Reply) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "holds_permission") return { data: true, error: null };
    if (name === "kyc_queue") return queue(args as Record<string, unknown>);
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}
const queueCalls = () =>
  supabaseMock.rpc.mock.calls
    .filter((c) => c[0] === "kyc_queue")
    .map((c) => c[1] as Record<string, unknown>);

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("KYC queue", () => {
  it("lists applications with masked values and asks for the first page", async () => {
    serve(async () => ({
      data: { items: [item(1), item(2, { created_by_is_agent: true })], next: null },
      error: null,
    }));
    renderApp("/kyc");
    expect(await screen.findAllByText("Store 1")).not.toHaveLength(0);
    expect(screen.getAllByText("ending 234F").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Regular GST").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Rajasthan").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/1 to review/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("1 day").length).toBeGreaterThan(0); // 30 hours, in words
    expect(screen.getAllByText("Added by a field agent").length).toBeGreaterThan(0);
    expect(queueCalls()[0]).toEqual({ p_status: "kyc_pending", p_limit: 25, p_after: null });
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("loads the next page with the cursor the server returned", async () => {
    const cursor = { submitted_at: "2026-12-10T01:00:00Z", seller_id: "s-1" };
    serve(async (args) =>
      args.p_after === null
        ? { data: { items: [item(1)], next: cursor }, error: null }
        : { data: { items: [item(2)], next: null }, error: null },
    );
    const user = userEvent.setup();
    renderApp("/kyc");
    await screen.findAllByText("Store 1");
    await user.click(screen.getByRole("button", { name: "Load more" }));
    await screen.findAllByText("Store 2");
    expect(screen.getAllByText("Store 1").length).toBeGreaterThan(0); // page 1 stays
    // The side nav's badge shares this query and may refresh page 1; the Load more call is the one with a cursor.
    expect(queueCalls().find((c) => c.p_after !== null)?.p_after).toEqual(cursor);
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("switches tabs through the URL and asks for that status", async () => {
    serve(async () => ({ data: { items: [item(1)], next: null }, error: null }));
    const user = userEvent.setup();
    const { router } = renderApp("/kyc");
    await screen.findAllByText("Store 1");
    await user.click(
      within(screen.getByRole("group", { name: "Application status" })).getByRole("button", {
        name: "Needs info",
      }),
    );
    await screen.findAllByText("Store 1");
    expect(router.state.location.search).toEqual({ status: "kyc_info_needed" });
    expect(queueCalls().at(-1)?.p_status).toBe("kyc_info_needed");
    const active = within(screen.getByRole("group", { name: "Application status" })).getByRole(
      "button",
      { name: "Needs info" },
    );
    expect(active.getAttribute("aria-pressed")).toBe("true");
  });

  it("starts on the requested tab from the URL", async () => {
    serve(async () => ({ data: { items: [], next: null }, error: null }));
    renderApp("/kyc?status=approved");
    expect(await screen.findByText("No applications in this list")).toBeTruthy();
    expect(queueCalls()[0]?.p_status).toBe("approved");
  });

  it("shows an empty state, not an error, when nothing is waiting", async () => {
    serve(async () => ({ data: { items: [], next: null }, error: null }));
    renderApp("/kyc");
    expect(await screen.findByText("No applications in this list")).toBeTruthy();
  });

  it("explains a missing permission and offers no retry", async () => {
    serve(async () => ({ data: null, error: { message: "forbidden" } }));
    renderApp("/kyc");
    expect(await screen.findByText("You do not have access to this desk")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("shows an error before empty and recovers on Try again", async () => {
    let fails = 0;
    serve(async () => {
      if (fails < 2) {
        fails += 1;
        return { data: null, error: { message: "TypeError: Failed to fetch" } };
      }
      return { data: { items: [item(1)], next: null }, error: null };
    });
    const user = userEvent.setup();
    renderApp("/kyc");
    expect(
      await screen.findByText("Could not load the applications", {}, { timeout: 4000 }),
    ).toBeTruthy();
    expect(screen.queryByText("No applications in this list")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findAllByText("Store 1")).not.toHaveLength(0);
  });

  it("is reachable from the home screen", async () => {
    supabaseMock.rpc.mockImplementation(async (name) => {
      if (name === "holds_permission") return { data: true, error: null };
      if (name === "kyc_queue") return { data: { items: [item(1)], next: null }, error: null };
      if (name === "moderation_queue")
        return { data: { items: [], next: null, total: 0 }, error: null };
      if (name === "admin_orders")
        return { data: { total: 0, limit: 25, offset: 0, items: [] }, error: null };
      return { data: null, error: { message: "unexpected rpc " + name } };
    });
    const user = userEvent.setup();
    renderApp("/");
    await user.click(await screen.findByRole("button", { name: /Needs attention/ }));
    await user.click(await screen.findByRole("link", { name: "Open Seller applications" }));
    expect(await screen.findByRole("heading", { name: "Seller applications" })).toBeTruthy();
  });
});
