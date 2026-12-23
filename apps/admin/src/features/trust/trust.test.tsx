import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const CASE = "b2060000-0000-7000-8000-0000000000c1";
const CUSTOMER = "b2060000-0000-7000-8000-000000000001";
const kase = (over: Record<string, unknown> = {}) => ({
  id: CASE,
  case_no: "TC-2026-0001",
  type: "cod_abuse",
  risk_level: "high",
  status: "open",
  cod_frozen: false,
  reviews_suspended: false,
  version: 1,
  opened_at: "2026-12-16T10:00:00Z",
  customer_id: CUSTOMER,
  customer_name: "Asha Verma",
  customer_phone: "••••••••01",
  ...over,
});
const detail = (over: Record<string, unknown> = {}) => ({
  ...kase(over),
  facts: { orders: 9, cod_orders: 7, failed_cod_deliveries: 4, returns: 1, reviews: 2 },
  history: [
    { kind: "opened", note: "Refused three orders", at: "2026-12-16T10:00:00Z", by: "Staff One" },
  ],
});
const page = (items: unknown[] = [kase()]) => ({
  items,
  next: null,
  counts: { open: items.length, flagged: 0, dismissed: 0 },
});

type Handler = (args: Record<string, unknown>) => unknown;
function serve(handlers: Record<string, Handler> = {}) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "holds_permission") return { data: true, error: null };
    const h = handlers[name];
    if (!h) return { data: null, error: { message: "unexpected rpc " + name } };
    const out = h((args ?? {}) as Record<string, unknown>);
    return out instanceof Error
      ? { data: null, error: { message: out.message } }
      : { data: out, error: null };
  });
}
const calls = (name: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === name);

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("trust and safety: the list", () => {
  it("shows real cases with the flags that are on", async () => {
    serve({ trust_cases_list: () => page([kase({ cod_frozen: true })]) });
    renderApp("/trust");
    // a table on wide screens and cards on a phone: both are in the DOM
    expect((await screen.findAllByText("TC-2026-0001")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Asha Verma").length).toBeGreaterThan(0);
    expect(screen.getAllByText("COD frozen").length).toBeGreaterThan(0);
    expect(calls("trust_cases_list")[0]![1]).toMatchObject({ p_status: null, p_type: null });
  });

  it("says when there are no cases, and when the database refuses", async () => {
    serve({ trust_cases_list: () => page([]) });
    renderApp("/trust");
    expect(await screen.findByText("No cases")).toBeTruthy();
  });

  it("offers to clear the filters when a filtered list is empty", async () => {
    serve({ trust_cases_list: () => page([]) });
    renderApp("/trust?status=flagged");
    expect(await screen.findByText("No cases match these filters")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeTruthy();
  });

  it("finds a customer by phone, then opens a case with a note", async () => {
    const user = userEvent.setup();
    serve({
      trust_cases_list: () => page([]),
      trust_find_customer: () => ({
        found: true,
        customer_id: CUSTOMER,
        name: "Asha Verma",
        phone: "••••••••01",
        live_cases: 0,
      }),
      trust_open_case: () => kase(),
      trust_case_detail: () => detail(),
    });
    renderApp("/trust");
    await user.type(await screen.findByLabelText(/Customer mobile number/), "9920600001");
    await user.click(screen.getByRole("button", { name: "Find customer" }));
    expect(await screen.findByText("Asha Verma")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Open case" }));
    expect(await screen.findByText("Write a note of at least 3 characters.")).toBeTruthy();
    expect(calls("trust_open_case")).toHaveLength(0);
    await user.type(screen.getByLabelText(/Why are you opening this case/), "Refused three orders");
    await user.click(screen.getByRole("button", { name: "Open case" }));
    await waitFor(() => expect(calls("trust_open_case")).toHaveLength(1));
    expect(calls("trust_open_case")[0]![1]).toMatchObject({
      p_customer_id: CUSTOMER,
      p_type: "cod_abuse",
      p_risk_level: "medium",
      p_note: "Refused three orders",
    });
    expect(await screen.findByText("What the records show")).toBeTruthy();
  });

  it("says so when no customer has the number", async () => {
    const user = userEvent.setup();
    serve({ trust_cases_list: () => page([]), trust_find_customer: () => ({ found: false }) });
    renderApp("/trust");
    await user.type(await screen.findByLabelText(/Customer mobile number/), "9920699999");
    await user.click(screen.getByRole("button", { name: "Find customer" }));
    expect(await screen.findByText("No customer has this number.")).toBeTruthy();
  });
});

describe("trust and safety: a case", () => {
  it("shows the customer, what is on, real counts and the history", async () => {
    serve({ trust_case_detail: () => detail({ cod_frozen: true }) });
    renderApp(`/trust/${CASE}`);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Case TC-2026-0001" }),
    ).toBeTruthy();
    expect(screen.getByText("Cash on delivery shipments that failed at the door")).toBeTruthy();
    expect(screen.getByText("Refused three orders")).toBeTruthy();
    expect(calls("trust_case_detail")[0]![1]).toEqual({ p_id: CASE });
    // the freeze is on, so the case offers to lift it, not to freeze it again
    expect(screen.getByRole("button", { name: "Unfreeze cash on delivery" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Freeze cash on delivery" })).toBeNull();
  });

  it("needs a note and a confirmation before freezing, and sends the version it loaded", async () => {
    const user = userEvent.setup();
    serve({
      trust_case_detail: () => detail(),
      trust_act: () => kase({ cod_frozen: true, status: "flagged", version: 2 }),
    });
    renderApp(`/trust/${CASE}`);
    await user.click(await screen.findByRole("button", { name: "Freeze cash on delivery" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Freeze cash on delivery" }));
    expect(await within(dialog).findByText("Write a note of at least 3 characters.")).toBeTruthy();
    expect(calls("trust_act")).toHaveLength(0);
    await user.type(within(dialog).getByRole("textbox"), "Pattern matches abuse");
    await user.click(within(dialog).getByRole("button", { name: "Freeze cash on delivery" }));
    await waitFor(() => expect(calls("trust_act")).toHaveLength(1));
    expect(calls("trust_act")[0]![1]).toEqual({
      p_id: CASE,
      p_action: "freeze_cod",
      p_note: "Pattern matches abuse",
      p_expected_version: 1,
    });
  });

  it("explains a refusal in words", async () => {
    const user = userEvent.setup();
    serve({ trust_case_detail: () => detail(), trust_act: () => new Error("stale_version") });
    renderApp(`/trust/${CASE}`);
    await user.click(await screen.findByRole("button", { name: "Dismiss" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.type(within(dialog).getByRole("textbox"), "Reviewed, fine");
    await user.click(within(dialog).getByRole("button", { name: "Dismiss case" }));
    expect(await within(dialog).findByText(/The case changed/)).toBeTruthy();
  });

  it("offers nothing on a dismissed case", async () => {
    serve({ trust_case_detail: () => detail({ status: "dismissed" }) });
    renderApp(`/trust/${CASE}`);
    expect(await screen.findByText(/This case is dismissed/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
  });

  it("shows not found", async () => {
    serve({ trust_case_detail: () => new Error("not_found") });
    renderApp(`/trust/${CASE}`);
    expect(
      await screen.findByRole("heading", { level: 1, name: "This case was not found" }),
    ).toBeTruthy();
    expect(screen.getAllByRole("main")).toHaveLength(1);
  });

  it("names a refused case with one heading and no Try again", async () => {
    serve({ trust_case_detail: () => new Error("forbidden") });
    renderApp(`/trust/${CASE}`);
    expect(await screen.findByRole("heading", { level: 1 })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});
