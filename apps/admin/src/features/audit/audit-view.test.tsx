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

const ROWS = [
  {
    id: 2,
    at: "2026-12-01T10:05:00.000Z",
    actor_id: "stf-0001",
    actor_role: "ops_admin",
    action: "seller.suspend",
    target_type: "parties.seller",
    target_id: "slr-0001",
    reason: "policy violation",
    request_id: "req-0002",
    before: { status: "approved" },
    after: { status: "suspended" },
    row_hash: null,
  },
  {
    id: 1,
    at: "2026-12-01T10:00:00.000Z",
    actor_id: "stf-0002",
    actor_role: "compliance_officer",
    action: "kyc.approve",
    target_type: "parties.seller_document",
    target_id: "doc-0001",
    reason: null,
    request_id: "req-0001",
    before: {},
    after: { pan: "***", status: "verified" },
    row_hash: null,
  },
];

const FLAG_ROW = {
  id: 3,
  at: "2026-12-01T11:00:00.000Z",
  actor_id: "stf-0001",
  actor_role: "super_admin",
  action: "flag.toggle",
  target_type: "feature_flag",
  target_id: "new_checkout",
  reason: null,
  request_id: "req-0003",
  before: { enabled: false },
  after: { enabled: true },
  row_hash: null,
};

function mockRpcs() {
  supabaseMock.rpc.mockImplementation(async (name: string, rawArgs?: unknown) => {
    const args = (rawArgs ?? {}) as Record<string, unknown>;
    if (name === "holds_permission") return { data: true, error: null };
    if (name === "audit_log_filters") {
      return {
        data: {
          actor_roles: ["ops_admin", "compliance_officer", "super_admin"],
          actions: ["seller.suspend", "kyc.approve", "flag.toggle"],
          target_types: ["parties.seller", "parties.seller_document", "feature_flag"],
        },
        error: null,
      };
    }
    if (name === "get_audit_log") {
      if (args.p_target_type === "feature_flag") {
        return { data: { total: 1, limit: 5, offset: 0, items: [FLAG_ROW] }, error: null };
      }
      return { data: { total: 10, limit: 5, offset: 0, items: ROWS }, error: null };
    }
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["audit.view"]);
  mockRpcs();
});

async function tableRowFor(text: string): Promise<HTMLElement> {
  const table = await screen.findByRole("table");
  const cell = await within(table).findByText(text);
  const row = cell.closest("tr");
  if (!row) throw new Error(`No table row found for text: ${text}`);
  return row;
}

describe("AuditView", () => {
  it("lists real audit entries with the actor role and action", async () => {
    renderApp("/audit");
    await screen.findByRole("heading", { name: "Audit log" });
    await screen.findByText("Showing 2 of 10");
    const row = await tableRowFor("Seller · suspend");
    expect(within(row).getByText("Ops admin")).toBeTruthy();
    // The target reads as words and a short id, never a raw table name or a full id.
    expect(within(row).getByText("Seller · slr-0001")).toBeTruthy();
  });

  it("masks a PII field in the before/after diff", async () => {
    const user = userEvent.setup();
    renderApp("/audit");
    await screen.findByRole("heading", { name: "Audit log" });
    const row = await tableRowFor("KYC · approve");
    await user.click(within(row).getByRole("button", { name: "View detail" }));
    await screen.findByRole("heading", { name: "KYC · approve" });
    const afterBlock = screen.getByText("After").nextElementSibling;
    expect(afterBlock?.textContent).toContain('"pan": "***"');
  });

  it("falls back to plain words when the actor role is not a known role code", async () => {
    supabaseMock.rpc.mockImplementation(async (name: string) => {
      if (name === "holds_permission") return { data: true, error: null };
      if (name === "audit_log_filters") {
        return {
          data: { actor_roles: ["authenticated"], actions: [], target_types: [] },
          error: null,
        };
      }
      if (name === "get_audit_log") {
        return {
          data: {
            total: 1,
            limit: 5,
            offset: 0,
            items: [{ ...ROWS[0], actor_role: "authenticated" }],
          },
          error: null,
        };
      }
      return { data: null, error: { message: "unexpected rpc " + name } };
    });
    renderApp("/audit");
    await screen.findByRole("heading", { name: "Audit log" });
    const table = await screen.findByRole("table");
    expect(await within(table).findByText("Authenticated")).toBeTruthy();
  });

  it("filters the log by target type", async () => {
    const user = userEvent.setup();
    renderApp("/audit");
    await screen.findByRole("heading", { name: "Audit log" });
    await screen.findByRole("option", { name: "Feature flag" });
    await user.selectOptions(screen.getByLabelText("Target type"), "feature_flag");
    await user.click(screen.getByRole("button", { name: "Apply filters" }));
    await waitFor(() => expect(screen.getByText("Showing 1 of 1")).toBeTruthy());
    expect(await tableRowFor("Flag · toggle")).toBeTruthy();
  });

  it("shows a forbidden state without a retry action", async () => {
    supabaseMock.rpc.mockImplementation(async (name: string) => {
      if (name === "holds_permission") return { data: true, error: null };
      if (name === "audit_log_filters") {
        return { data: { actor_roles: [], actions: [], target_types: [] }, error: null };
      }
      if (name === "get_audit_log") return { data: null, error: { message: "forbidden" } };
      return { data: null, error: { message: "unexpected rpc " + name } };
    });
    renderApp("/audit");
    await screen.findByText("You do not have access to this desk");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});
