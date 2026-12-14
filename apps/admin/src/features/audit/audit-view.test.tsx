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

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
  supabaseMock.rpc.mockImplementation(async (name) =>
    name === "holds_permission" ? { data: true, error: null } : { data: null, error: null },
  );
});

function tableRowFor(text: string): HTMLElement {
  const row = screen
    .getAllByText(text)
    .map((el) => el.closest("tr"))
    .find((tr): tr is HTMLTableRowElement => tr !== null);
  if (!row) throw new Error(`No table row found for text: ${text}`);
  return row;
}

describe("AuditView", () => {
  it("lists audit entries with the actor role and action", async () => {
    renderApp("/audit");
    await screen.findByRole("heading", { name: "Audit log" });
    expect(tableRowFor("seller.suspend")).toBeTruthy();
    expect(screen.getByText("Showing 5 of 10")).toBeTruthy();
  });

  it("masks a PII field in the before/after diff", async () => {
    const user = userEvent.setup();
    renderApp("/audit");
    await screen.findByRole("heading", { name: "Audit log" });
    const row = tableRowFor("kyc.approve");
    await user.click(within(row).getByRole("button", { name: "View detail" }));
    await screen.findByRole("heading", { name: "kyc.approve" });
    const afterBlock = screen.getByText("After").nextElementSibling;
    expect(afterBlock?.textContent).toContain('"pan": "***"');
    expect(afterBlock?.textContent).not.toContain("AAAAA0000A");
  });

  it("filters the log by target type", async () => {
    const user = userEvent.setup();
    renderApp("/audit");
    await screen.findByRole("heading", { name: "Audit log" });
    await user.selectOptions(screen.getByLabelText("Target type"), "feature_flag");
    await user.click(screen.getByRole("button", { name: "Apply filters" }));
    await waitFor(() => expect(screen.getByText("Showing 1 of 1")).toBeTruthy());
    expect(tableRowFor("flag.toggle")).toBeTruthy();
  });
});
