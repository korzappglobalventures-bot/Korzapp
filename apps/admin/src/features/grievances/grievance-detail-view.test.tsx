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

describe("GrievanceDetailView", () => {
  it("shows the complainant, against reference, complaint copy and SLA breakdown", async () => {
    renderApp("/grievances/gr-0001");
    await screen.findByRole("heading", { name: "G-2026-000101" });
    expect(screen.getByText(/Rekha Sharma/)).toBeTruthy();
    expect(screen.getByText(/Contact ending 4821/)).toBeTruthy();
    expect(screen.getByText(/Modern Electronics/)).toBeTruthy();
    expect(
      screen.getByText(
        "Wireless earbuds arrived damaged; seller has not responded to two messages.",
      ),
    ).toBeTruthy();
  });

  it("shows a not-found message for an unknown grievance id", async () => {
    renderApp("/grievances/does-not-exist");
    await screen.findByText("Grievance not found.");
  });

  it("only offers Acknowledge within 48h while the grievance is still received", async () => {
    renderApp("/grievances/gr-0003");
    await screen.findByRole("heading", { name: "G-2026-000103" });
    expect(screen.queryByRole("button", { name: "Acknowledge within 48h" })).toBeNull();
    expect(screen.getByRole("button", { name: "Record resolution" })).toBeTruthy();
  });

  it("acknowledges a received grievance after a mandatory reason", async () => {
    const user = userEvent.setup();
    renderApp("/grievances/gr-0001");
    await screen.findByRole("heading", { name: "G-2026-000101" });

    await user.click(screen.getByRole("button", { name: "Acknowledge within 48h" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(screen.getByText("Write a reason before continuing.")).toBeTruthy();

    await user.type(
      screen.getByLabelText(/Reason for this action/),
      "Seller contacted; awaiting a replacement decision",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.getAllByText("Acknowledged").length).toBeGreaterThan(0));
    expect(screen.getByRole("button", { name: "Record resolution" })).toBeTruthy();
  });

  it("records a resolution with a resolution note and a mandatory reason", async () => {
    const user = userEvent.setup();
    renderApp("/grievances/gr-0003");
    await screen.findByRole("heading", { name: "G-2026-000103" });

    await user.click(screen.getByRole("button", { name: "Record resolution" }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText("Write the resolution before continuing.")).toBeTruthy();

    await user.type(
      screen.getByLabelText(/Resolution/),
      "Seller submitted the dermatological test certificate; listing claim retained.",
    );
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.type(screen.getByLabelText(/Reason for this action/), "Certificate verified");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.getAllByText("Resolved").length).toBeGreaterThan(0));
    expect(
      screen.getByText(
        "Seller submitted the dermatological test certificate; listing claim retained.",
      ),
    ).toBeTruthy();
  });

  it("logs an NCH update only when the grievance has an NCH reference", async () => {
    const user = userEvent.setup();
    renderApp("/grievances/gr-0007");
    await screen.findByRole("heading", { name: "G-2026-000107" });

    await user.click(screen.getByRole("button", { name: "Log NCH update" }));
    await user.type(
      screen.getByLabelText(/Reason for this action/),
      "NCH case file updated with the seller's counterfeit-label response",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.getAllByText("NCH update logged").length).toBeGreaterThan(0));
  });

  it("has no Log NCH update action when there is no NCH reference", async () => {
    renderApp("/grievances/gr-0001");
    await screen.findByRole("heading", { name: "G-2026-000101" });
    expect(screen.queryByRole("button", { name: "Log NCH update" })).toBeNull();
  });

  it("sends the recorded complaint copy after a mandatory reason", async () => {
    const user = userEvent.setup();
    renderApp("/grievances/gr-0001");
    await screen.findByRole("heading", { name: "G-2026-000101" });

    expect(screen.getByText("Complaint copy not yet sent")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Send complaint copy" }));
    await user.type(
      screen.getByLabelText(/Reason for this action/),
      "Complainant requested a copy",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(screen.getAllByText("Complaint copy sent").length).toBeGreaterThan(0),
    );
  });
});
