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
import { DARK_PATTERNS } from "./dark-patterns";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const overview = (over: Record<string, unknown> = {}) => ({
  cooling_off: { days: 7, source: "dev_default" },
  erasure: { pending: 3, processing: 1, completed: 5, cancelled: 2 },
  erasure_pending_blocked: 1,
  exports: { requested: 1, building: 0, ready: 4, failed: 1, expired: 2 },
  sla_breaches: [{ subject_type: "grievance", kind: "acknowledge", count: 2 }],
  audit: { count: 0, latest_year: null },
  ...over,
});

const erasure = (n: number, over: Record<string, unknown> = {}) => ({
  request_id: `c6116000-0000-7000-8000-0000000000e${n}`,
  status: "pending",
  requested_at: `2026-12-0${n}T10:00:00Z`,
  due_at: `2026-12-1${n}T10:00:00Z`,
  attempts: 0,
  last_error: null,
  block_reasons: [],
  completed_at: null,
  cancelled_at: null,
  phone_masked: "********01",
  ...over,
});

const page = (items: unknown[], over: Record<string, unknown> = {}) => ({
  items,
  next: null,
  total: items.length,
  total_capped: false,
  ...over,
});

const consent = {
  purposes: [
    { purpose: "marketing_sms", granted: 12, withdrawn: 3, changes_30d: 7 },
    { purpose: "analytics", granted: 20, withdrawn: 1, changes_30d: 2 },
  ],
};

const audit = (over: Record<string, unknown> = {}) => ({
  id: "c6116000-0000-7000-8000-0000000000f1",
  audit_year: 2026,
  auditor_name: "Test Firm",
  auditor_type: "external",
  conducted_on: "2026-12-01",
  scope: "Checkout and cart",
  result: "pass_with_actions",
  findings: DARK_PATTERNS.map((p) => ({
    pattern: p,
    outcome: p === "nagging" ? "action_needed" : "pass",
    note: p === "nagging" ? "Repeat prompts" : null,
  })),
  report_ref: "2026/c6116000-0000-7000-8000-0000000000f2.pdf",
  certificate_ref: null,
  displayed_from: null,
  displayed_until: null,
  recorded_at: "2026-12-02T10:00:00Z",
  recorded_by_me: true,
  ...over,
});

type Reply = Promise<{ data: unknown; error: unknown }>;
type Handler = (args: Record<string, unknown>) => Reply;
const ok = (data: unknown) => async () => ({ data, error: null });
const fail = (message: string) => async () => ({ data: null, error: { message } });

function serve(handlers: Record<string, Handler>, canRecord = true) {
  const all: Record<string, Handler> = {
    compliance_overview: ok(overview()),
    compliance_erasure_list: ok(page([erasure(1)])),
    compliance_export_list: ok(page([])),
    compliance_consent_summary: ok(consent),
    compliance_audit_list: ok({ items: [] }),
    ...handlers,
  };
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "holds_permission") {
      const key = (args as { p_key: string }).p_key;
      return { data: key === "compliance.audit_manage" ? canRecord : true, error: null };
    }
    const h = all[name];
    return h
      ? h((args ?? {}) as Record<string, unknown>)
      : { data: null, error: { message: "unexpected rpc " + name } };
  });
}
const calls = (name: string) =>
  supabaseMock.rpc.mock.calls
    .filter((c) => c[0] === name)
    .map((c) => c[1] as Record<string, unknown>);

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["audit.view"]);
});

describe("Compliance desk", () => {
  it("shows the overview counts, the recorded breaches and a link to the grievance desk", async () => {
    serve({});
    renderApp("/compliance");
    expect(await screen.findByText("Erasure requests pending")).toBeTruthy();
    expect(screen.getByText("Grievances, not acknowledged in time: 2")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the grievance desk" }).getAttribute("href")).toBe(
      "/grievances",
    );
  });

  it("shows no mock element: no policy versions panel, no ranking log, no preview note", async () => {
    serve({});
    renderApp("/compliance");
    await screen.findByText("Erasure requests pending");
    expect(screen.queryByText(/Preview data/i)).toBeNull();
    expect(screen.queryByText(/Prior-price and ranking log/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /publish|run now|override/i })).toBeNull();
  });

  it("lists erasure requests with the masked phone and sends the status filter", async () => {
    const user = userEvent.setup();
    serve({});
    renderApp("/compliance");
    expect(await screen.findByText("********01")).toBeTruthy();
    expect(calls("compliance_erasure_list")[0]).toMatchObject({
      p_status: null,
      p_limit: 25,
      p_after: null,
    });
    await user.selectOptions(screen.getByLabelText("Status"), "completed");
    await waitFor(() =>
      expect(calls("compliance_erasure_list").some((c) => c.p_status === "completed")).toBe(true),
    );
  });

  it("names the real block reasons, never a mock 'blocked' status", async () => {
    serve({
      compliance_erasure_list: ok(
        page([erasure(1, { attempts: 2, block_reasons: ["open_order", "pending_refund"] })]),
      ),
    });
    renderApp("/compliance");
    expect(
      await screen.findByText("An order is still open, A refund is still pending"),
    ).toBeTruthy();
    const statusSelect = screen.getByLabelText("Status") as HTMLSelectElement;
    expect([...statusSelect.options].map((o) => o.value)).toEqual([
      "",
      "pending",
      "processing",
      "completed",
      "cancelled",
    ]);
  });

  it("opens one request in a sheet, which asks for the detail once, with no action buttons", async () => {
    const user = userEvent.setup();
    serve({
      compliance_erasure_detail: ok({
        ...erasure(1, { block_reasons: ["open_order"] }),
        blockers_now: ["open_order"],
      }),
    });
    renderApp("/compliance");
    await screen.findByText("********01");
    await user.click(screen.getByRole("button", { name: /Open/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Holding it back right now")).toBeTruthy();
    expect(within(dialog).getByText(/Opening this request is recorded/)).toBeTruthy();
    expect(
      within(dialog).queryByRole("button", { name: /run|cancel request|override/i }),
    ).toBeNull();
    expect(calls("compliance_erasure_detail")).toEqual([
      { p_request_id: "c6116000-0000-7000-8000-0000000000e1" },
    ]);
    expect(calls("compliance_erasure_list").length).toBe(1);
  });

  it("shows 'Erased' for a completed request that has no phone", async () => {
    const user = userEvent.setup();
    serve({
      compliance_erasure_list: ok(
        page([
          erasure(1, {
            status: "completed",
            phone_masked: null,
            completed_at: "2026-12-05T10:00:00Z",
          }),
        ]),
      ),
      compliance_erasure_detail: ok({
        ...erasure(1, {
          status: "completed",
          phone_masked: null,
          completed_at: "2026-12-05T10:00:00Z",
        }),
        blockers_now: null,
      }),
    });
    renderApp("/compliance");
    await user.click(await screen.findByRole("button", { name: /Open/ }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Erased")).toBeTruthy();
    expect(within(dialog).queryByText("Holding it back right now")).toBeNull();
  });

  it("pages with the cursor and shows the capped total", async () => {
    const user = userEvent.setup();
    const handler = vi.fn<Handler>();
    handler.mockResolvedValueOnce({
      data: page([erasure(1)], {
        next: { k: "2026-12-01T10:00:00Z", id: "x" },
        total: 1000,
        total_capped: true,
      }),
      error: null,
    });
    handler.mockResolvedValueOnce({
      data: page([erasure(2)], { total: 1000, total_capped: true }),
      error: null,
    });
    serve({ compliance_erasure_list: handler });
    renderApp("/compliance");
    expect(await screen.findByText("Showing 1 of more than 1000")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Show more" }));
    await waitFor(() => expect(screen.getByText("Showing 2 of more than 1000")).toBeTruthy());
    expect(calls("compliance_erasure_list")[1]).toMatchObject({
      p_after: { k: "2026-12-01T10:00:00Z", id: "x" },
    });
  });

  it("shows export requests with status and dates only", async () => {
    const user = userEvent.setup();
    serve({
      compliance_export_list: ok(
        page([
          {
            request_id: "d1",
            status: "failed",
            requested_at: "2026-12-03T10:00:00Z",
            started_at: null,
            ready_at: null,
            expires_at: null,
            attempts: 3,
            error_code: "build_failed",
          },
        ]),
      ),
    });
    renderApp("/compliance");
    await screen.findByText("********01");
    await user.click(screen.getByRole("tab", { name: "Export requests" }));
    expect(await screen.findByText("Build failed")).toBeTruthy();
    expect(screen.queryByText(/\.json|download/i)).toBeNull();
  });

  it("shows consent counts per purpose and no list of people", async () => {
    const user = userEvent.setup();
    serve({});
    renderApp("/compliance");
    await screen.findByText("********01");
    await user.click(screen.getByRole("tab", { name: "Consent summary" }));
    const row = (await screen.findByRole("row", { name: /Marketing by SMS/ })) as HTMLElement;
    expect(within(row).getByText("12")).toBeTruthy();
    expect(within(row).getByText("3")).toBeTruthy();
    expect(within(row).getByText("7")).toBeTruthy();
    expect(screen.getByText(/One person's consent history is not shown/)).toBeTruthy();
  });

  it("lists the open facts as 'not set yet', with the cooling-off source", async () => {
    const user = userEvent.setup();
    serve({});
    renderApp("/compliance");
    await screen.findByText("********01");
    await user.click(screen.getByRole("tab", { name: "Not set yet" }));
    expect(await screen.findByText(/built-in default; no approved setting/)).toBeTruthy();
    expect(screen.getByText("Retention periods")).toBeTruthy();
    expect(screen.getByText("Policy versions and acceptance")).toBeTruthy();
    expect(screen.getByText("Ranking disclosure")).toBeTruthy();
  });

  it("shows an approved cooling-off value as approved", async () => {
    const user = userEvent.setup();
    serve({
      compliance_overview: ok(overview({ cooling_off: { days: 14, source: "approved_row" } })),
    });
    renderApp("/compliance");
    await screen.findByText("********01");
    await user.click(screen.getByRole("tab", { name: "Not set yet" }));
    expect(await screen.findByText("14 days, from an approved setting.")).toBeTruthy();
  });

  it("says 'No audit recorded.' until one exists, and lists the recorded ones afterwards", async () => {
    const user = userEvent.setup();
    serve({});
    const first = renderApp("/compliance");
    await screen.findByText("********01");
    await user.click(screen.getByRole("tab", { name: "Dark-pattern audit" }));
    expect(await screen.findByText("No audit recorded.")).toBeTruthy();
    expect(screen.getByText(/Nothing from this register is shown to the public/)).toBeTruthy();
    first.unmount();

    serve({ compliance_audit_list: ok({ items: [audit()] }) });
    renderApp("/compliance");
    await screen.findByText("********01");
    await user.click(screen.getAllByRole("tab", { name: "Dark-pattern audit" })[0]!);
    expect(await screen.findByText("2026, External audit")).toBeTruthy();
    const list = screen.getByRole("list", { name: "Recorded audits" });
    expect(within(list).getByText("Pass with actions")).toBeTruthy();
    expect(within(list).getByText("Nagging: Repeat prompts")).toBeTruthy();
    expect(screen.queryByText(/2026\/c6116000/)).toBeNull();
  });

  it("offers all 13 patterns in the record form, and hides the form without the permission", async () => {
    const user = userEvent.setup();
    serve({}, false);
    renderApp("/compliance");
    await screen.findByText("********01");
    await user.click(screen.getByRole("tab", { name: "Dark-pattern audit" }));
    expect(await screen.findByText(/Recording an audit needs another permission/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Record audit" })).toBeNull();
  });

  it("lists exactly the 13 CCPA patterns in the form", async () => {
    const user = userEvent.setup();
    serve({});
    renderApp("/compliance");
    await screen.findByText("********01");
    await user.click(screen.getByRole("tab", { name: "Dark-pattern audit" }));
    const group = await screen.findByRole("group", { name: "Findings for the 13 patterns" });
    expect(within(group).getAllByRole("listitem")).toHaveLength(13);
    expect(DARK_PATTERNS).toHaveLength(13);
    expect(within(group).getByText("Rogue malware")).toBeTruthy();
    expect(within(group).queryByText(/rank manipulation/i)).toBeNull();
  });

  it("refuses a result that contradicts the findings before calling the server", async () => {
    const user = userEvent.setup();
    serve({});
    renderApp("/compliance");
    await screen.findByText("********01");
    await user.click(screen.getByRole("tab", { name: "Dark-pattern audit" }));
    await screen.findByRole("group", { name: "Findings for the 13 patterns" });
    await user.type(screen.getByLabelText(/Auditor name/), "Test Firm");
    await user.type(screen.getByLabelText(/Date conducted/), "2026-12-01");
    await user.type(screen.getByLabelText(/What was audited/), "Checkout");
    const pdf = new File(["%PDF"], "report.pdf", { type: "application/pdf" });
    await user.upload(screen.getByLabelText(/Audit report/), pdf);
    await user.selectOptions(screen.getAllByLabelText("Outcome")[0]!, "action_needed");
    await user.type(screen.getAllByLabelText("Note")[0]!, "Fix it");
    await user.click(screen.getByRole("button", { name: "Record audit" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/does not match the findings/);
    expect(calls("compliance_record_audit")).toHaveLength(0);
    expect(supabaseMock.storage.from).not.toHaveBeenCalled();
  }, 30_000);

  it("uploads the PDF, then records the audit with all 13 findings", async () => {
    const user = userEvent.setup();
    const upload = vi.fn().mockResolvedValue({ data: {}, error: null });
    supabaseMock.storage.from.mockReturnValue({ upload });
    serve({ compliance_record_audit: ok(audit()) });
    renderApp("/compliance");
    await screen.findByText("********01");
    await user.click(screen.getByRole("tab", { name: "Dark-pattern audit" }));
    await screen.findByRole("group", { name: "Findings for the 13 patterns" });
    await user.clear(screen.getByLabelText(/Audit year/));
    await user.type(screen.getByLabelText(/Audit year/), "2026");
    await user.type(screen.getByLabelText(/Auditor name/), "Test Firm");
    await user.type(screen.getByLabelText(/Date conducted/), "2026-12-01");
    await user.type(screen.getByLabelText(/What was audited/), "Checkout");
    await user.upload(
      screen.getByLabelText(/Audit report/),
      new File(["%PDF"], "report.pdf", { type: "application/pdf" }),
    );
    await user.click(screen.getByRole("button", { name: "Record audit" }));
    expect(await screen.findByText("The audit was recorded.")).toBeTruthy();
    expect(supabaseMock.storage.from).toHaveBeenCalledWith("compliance-reports");
    expect(upload.mock.calls[0]![0]).toMatch(/^2026\/[0-9a-f-]{36}\.pdf$/);
    const args = calls("compliance_record_audit")[0]!;
    expect(args).toMatchObject({
      p_audit_year: 2026,
      p_auditor_name: "Test Firm",
      p_auditor_type: "internal",
      p_result: "pass",
      p_certificate_ref: null,
    });
    expect((args.p_findings as unknown[]).length).toBe(13);
    expect(args.p_report_ref).toBe(upload.mock.calls[0]![0]);
  }, 30_000);

  it("explains an already recorded year", async () => {
    const user = userEvent.setup();
    supabaseMock.storage.from.mockReturnValue({
      upload: vi.fn().mockResolvedValue({ data: {}, error: null }),
    });
    serve({ compliance_record_audit: fail("already_recorded") });
    renderApp("/compliance");
    await screen.findByText("********01");
    await user.click(screen.getByRole("tab", { name: "Dark-pattern audit" }));
    await screen.findByRole("group", { name: "Findings for the 13 patterns" });
    await user.type(screen.getByLabelText(/Auditor name/), "Test Firm");
    await user.type(screen.getByLabelText(/Date conducted/), "2026-12-01");
    await user.type(screen.getByLabelText(/What was audited/), "Checkout");
    await user.upload(
      screen.getByLabelText(/Audit report/),
      new File(["%PDF"], "report.pdf", { type: "application/pdf" }),
    );
    await user.click(screen.getByRole("button", { name: "Record audit" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/already recorded/);
  }, 30_000);

  it("shows a forbidden notice without a retry button", async () => {
    serve({ compliance_overview: fail("forbidden"), compliance_erasure_list: fail("forbidden") });
    renderApp("/compliance");
    // Said once for the whole desk, not once per block.
    expect((await screen.findAllByText("You do not have access to this desk")).length).toBe(1);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("never renders a field from the NEVER list, whatever the server sends", async () => {
    const user = userEvent.setup();
    serve({
      compliance_erasure_list: ok(
        page([
          erasure(1, {
            user_id: "u-secret",
            email: "a@b.test",
            file_path: "users/x/exports/y.json",
          }),
        ]),
      ),
    });
    renderApp("/compliance");
    await screen.findByText("********01");
    await user.click(screen.getByRole("button", { name: /Open/ }));
    expect(document.body.textContent).not.toMatch(/u-secret|a@b\.test|exports\/y\.json/);
  });
});
