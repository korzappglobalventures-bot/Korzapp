import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import {
  fakeSession,
  resetSupabaseMock,
  setPermissions,
  setSession,
  supabaseMock,
} from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const item = (n: number, over: Record<string, unknown> = {}) => ({
  customer_id: `c0127000-0000-7000-8000-00000000000${n}`,
  display_name: `Customer ${n}`,
  phone_masked: `********0${n}`,
  city: "Jaipur",
  state_code: "08",
  orders: n,
  status: "active",
  created_at: `2026-12-0${n}T10:00:00Z`,
  ...over,
});
const page = (items: unknown[], over: Record<string, unknown> = {}) => ({
  items,
  next: null,
  total: items.length,
  total_capped: false,
  ...over,
});

type Reply = Promise<{ data: unknown; error: unknown }>;
function serve(handlers: Record<string, (args: Record<string, unknown>) => Reply>) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "holds_permission") return { data: true, error: null };
    const h = handlers[name];
    return h
      ? h((args ?? {}) as Record<string, unknown>)
      : { data: null, error: { message: "unexpected rpc " + name } };
  });
}
const calls = (name: string) =>
  supabaseMock.rpc.mock.calls
    .filter((c) => c[0] === name)
    .map((c) => c[1] as Record<string, unknown>);
const ok = (data: unknown) => async () => ({ data, error: null });
const fail = (message: string, details?: string) => async () => ({
  data: null,
  error: { message, details },
});

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
});

describe("Customers directory", () => {
  it("lists customers with the masked phone, place, orders, status and the total", async () => {
    serve({
      admin_customers_list: ok(
        page([
          item(1),
          item(2, { display_name: null, city: null, state_code: null, status: "suspended" }),
        ]),
      ),
    });
    renderApp("/customers");
    expect((await screen.findAllByText("Customer 1")).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/\*{8}01/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("No name given").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Suspended").length).toBeGreaterThan(0);
    expect(screen.getByText("Showing 2 of 2")).toBeTruthy();
    expect(calls("admin_customers_list")[0]).toMatchObject({
      p_q: null,
      p_status: null,
      p_sort: "newest",
      p_limit: 25,
      p_after: null,
    });
  });

  it("shows no full phone, email or street even if the server sent them (the row schema drops them)", async () => {
    serve({
      admin_customers_list: ok(
        page([
          { ...item(1), phone: "+919900127001", email: "a@example.test", line1: "116 Secret Road" },
        ]),
      ),
    });
    renderApp("/customers");
    await screen.findAllByText("Customer 1");
    expect(document.body.textContent).not.toMatch(/9900127001|example\.test|Secret Road/);
  });

  it("links each customer to the detail screen with a real table (caption, column and row headers)", async () => {
    serve({ admin_customers_list: ok(page([item(1)])) });
    renderApp("/customers");
    await screen.findAllByText("Customer 1");
    const table = screen.getByRole("table", { name: "Customers" });
    expect(within(table).getAllByRole("columnheader").length).toBe(6);
    expect(within(table).getByRole("rowheader", { name: "Customer 1" })).toBeTruthy();
    const link = within(table).getByRole("link", { name: "Customer 1" });
    expect(link.getAttribute("href")).toBe("/customers/c0127000-0000-7000-8000-000000000001");
  });

  it("says the screen is read only, and offers no action buttons", async () => {
    serve({ admin_customers_list: ok(page([item(1)])) });
    renderApp("/customers");
    await screen.findAllByText("Customer 1");
    expect(screen.getByText(/This screen is read only\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^(suspend|block|erase|export)\b/i })).toBeNull();
  });

  it("explains what can be searched", async () => {
    serve({ admin_customers_list: ok(page([item(1)])) });
    renderApp("/customers");
    await screen.findAllByText("Customer 1");
    const input = screen.getByRole("searchbox", { name: "Find a customer" });
    const hint = (input.getAttribute("aria-describedby") ?? "")
      .split(" ")
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ");
    expect(hint).toMatch(/10-digit phone number.*order number.*ticket number.*grievance number/);
  });

  it("searches by name and keeps the query in the URL", async () => {
    serve({ admin_customers_list: ok(page([item(1)])) });
    const { router } = renderApp("/customers");
    await screen.findAllByText("Customer 1");
    await userEvent.type(screen.getByRole("searchbox", { name: "Find a customer" }), "asha");
    await userEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(router.state.location.search).toMatchObject({ q: "asha" }));
    await waitFor(() =>
      expect(calls("admin_customers_list").some((a) => a.p_q === "asha")).toBe(true),
    );
  });

  it("refuses a part-of-a-phone-number search on screen without calling the server", async () => {
    serve({ admin_customers_list: ok(page([item(1)])) });
    renderApp("/customers");
    await screen.findAllByText("Customer 1");
    const before = calls("admin_customers_list").length;
    await userEvent.type(screen.getByRole("searchbox", { name: "Find a customer" }), "99001");
    await userEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText(/Enter the full 10-digit phone number/)).toBeTruthy();
    expect(
      screen.getByRole("searchbox", { name: "Find a customer" }).getAttribute("aria-invalid"),
    ).toBe("true");
    expect(calls("admin_customers_list").length).toBe(before);
  });

  it("refuses a name shorter than 3 characters on screen", async () => {
    serve({ admin_customers_list: ok(page([item(1)])) });
    renderApp("/customers");
    await screen.findAllByText("Customer 1");
    await userEvent.type(screen.getByRole("searchbox", { name: "Find a customer" }), "as");
    await userEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(await screen.findByText(/Enter at least 3 characters/)).toBeTruthy();
  });

  it("passes the status and sort filters from the URL", async () => {
    serve({ admin_customers_list: ok(page([item(1)])) });
    renderApp("/customers?status=deletion_requested&sort=name&q=Asha");
    await screen.findAllByText("Customer 1");
    expect(calls("admin_customers_list")[0]).toMatchObject({
      p_q: "Asha",
      p_status: "deletion_requested",
      p_sort: "name",
    });
    const group = screen.getByRole("group", { name: "Account status" });
    expect(
      within(group)
        .getByRole("button", { name: "Deletion requested" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect((screen.getByRole("combobox", { name: "Sort by" }) as HTMLSelectElement).value).toBe(
      "name",
    );
  });

  it("loads the next page with the cursor and keeps the earlier rows", async () => {
    const cursor = { k: "2026-12-01T10:00:00+00:00", id: "c0127000-0000-7000-8000-000000000001" };
    serve({
      admin_customers_list: async (a) =>
        a.p_after
          ? { data: page([item(2)], { total: 2 }), error: null }
          : { data: page([item(1)], { next: cursor, total: 2 }), error: null },
    });
    renderApp("/customers");
    await screen.findAllByText("Customer 1");
    await userEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect((await screen.findAllByText("Customer 2")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Customer 1").length).toBeGreaterThan(0);
    expect(calls("admin_customers_list")[1]?.p_after).toEqual(cursor);
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("says when the total is capped", async () => {
    serve({ admin_customers_list: ok(page([item(1)], { total: 1000, total_capped: true })) });
    renderApp("/customers");
    expect(await screen.findByText("Showing 1 of more than 1000")).toBeTruthy();
  });

  it("shows an empty state, not an error, when nothing matches", async () => {
    serve({ admin_customers_list: ok(page([])) });
    renderApp("/customers?q=nobody");
    expect(await screen.findByText("No customers match this search")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows forbidden as an error with no retry button", async () => {
    serve({ admin_customers_list: fail("forbidden") });
    renderApp("/customers");
    expect(
      await screen.findByText("You do not have access to the customer directory."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByText("No customers match this search")).toBeNull();
  });

  it("shows the hourly limit plainly and does not retry", async () => {
    serve({ admin_customers_list: fail("rate_limited") });
    renderApp("/customers?q=9900127001");
    expect(await screen.findByText(/hourly limit for number lookups/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(calls("admin_customers_list").length).toBe(1);
  });

  it("explains an invalid search sent in a pasted URL, using the reason from the server", async () => {
    serve({ admin_customers_list: fail("invalid_input", "phone_incomplete") });
    renderApp("/customers?q=99001");
    expect(await screen.findByText(/Enter the full 10-digit phone number/)).toBeTruthy();
  });

  it("shows a retry for an unexpected failure, and a failed load never reads as no customers", async () => {
    let n = 0;
    serve({
      admin_customers_list: async () =>
        ++n <= 2
          ? { data: null, error: { message: "boom" } }
          : { data: page([item(1)]), error: null },
    });
    renderApp("/customers");
    expect(
      await screen.findByText("Could not load the customers", {}, { timeout: 5000 }),
    ).toBeTruthy();
    expect(screen.queryByText("No customers match this search")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect((await screen.findAllByText("Customer 1")).length).toBeGreaterThan(0);
  });

  it("does not accept a reply that is not the contract (a failed parse is an error, not an empty list)", async () => {
    serve({ admin_customers_list: ok({ items: "nope" }) });
    renderApp("/customers");
    expect(
      await screen.findByText("Could not load the customers", {}, { timeout: 5000 }),
    ).toBeTruthy();
  });
});
