import { screen, waitFor } from "@testing-library/react";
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

import { pasteInto } from "../../test/paste-into";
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

describe("TrustDetailView", () => {
  it("shows the subject, signals and reason codes", async () => {
    renderApp("/trust/tc-0001");
    await screen.findByRole("heading", { name: "TC-2026-0301" });
    expect(screen.getByText("Ritesh Oberoi")).toBeTruthy();
    expect(screen.getByText(/cod_refusal_rate_high/)).toBeTruthy();
  });

  it("shows a not-found message for an unknown case id", async () => {
    renderApp("/trust/does-not-exist");
    await screen.findByText("Case not found.");
  });

  it("only offers Freeze COD on a COD abuse case", async () => {
    renderApp("/trust/tc-0003");
    await screen.findByRole("heading", { name: "TC-2026-0276" });
    expect(screen.queryByRole("button", { name: "Freeze COD" })).toBeNull();
    expect(screen.getByRole("button", { name: "Flag account" })).toBeTruthy();
  });

  it("freezes COD after a mandatory reason, and logs it in the history", async () => {
    const user = userEvent.setup();
    renderApp("/trust/tc-0001");
    await screen.findByRole("heading", { name: "TC-2026-0301" });

    await user.click(screen.getByRole("button", { name: "Freeze COD" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(screen.getByText("Write a reason before continuing.")).toBeTruthy();

    await pasteInto(
      user,
      screen.getByLabelText(/Reason for this action/),
      "Refusal pattern confirmed against the last 8 orders",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.getAllByText("COD frozen").length).toBeGreaterThan(0));
  });

  it("dismisses a case after a mandatory reason", async () => {
    const user = userEvent.setup();
    renderApp("/trust/tc-0004");
    await screen.findByRole("heading", { name: "TC-2026-0319" });

    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    await pasteInto(
      user,
      screen.getByLabelText(/Reason for this action/),
      "Return rate is within the normal range for this category",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.getAllByText("Dismissed").length).toBeGreaterThan(0));
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull();
  });
});
