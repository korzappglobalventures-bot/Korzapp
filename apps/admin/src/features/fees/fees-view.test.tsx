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

/** Finds the `<dd>` paired with a calculator breakdown `<dt>` of the given text. */
function ddFor(dtText: string) {
  const dt = screen.getByText(dtText);
  return dt.nextElementSibling;
}

/** Finds the desktop table `<tr>` containing the given text (the same text also appears in the mobile card). */
function tableRowFor(text: string): HTMLElement {
  const row = screen
    .getAllByText(text)
    .map((el) => el.closest("tr"))
    .find((tr): tr is HTMLTableRowElement => tr !== null);
  if (!row) throw new Error(`No table row found for text: ${text}`);
  return row;
}

describe("FeesView", () => {
  it("shows the Commission rates tab by default, with the platform default rate active", async () => {
    renderApp("/fees");
    await screen.findByRole("heading", { name: "Fees and commission" });
    expect(
      screen.getByRole("tab", { name: "Commission rates" }).getAttribute("aria-selected"),
    ).toBe("true");
    expect(screen.getAllByText("Platform default").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Active").length).toBeGreaterThan(0);
  });

  it("New / bulk rate requires at least one target before continuing", async () => {
    const user = userEvent.setup();
    renderApp("/fees");
    await screen.findByRole("heading", { name: "Fees and commission" });
    await user.click(screen.getByRole("button", { name: "New / bulk rate" }));
    await user.type(screen.getByLabelText(/Rate \(basis points\)/), "250");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText("Pick at least one target.")).toBeTruthy();
  });

  it("New / bulk rate rejects an out-of-range bps value", async () => {
    const user = userEvent.setup();
    renderApp("/fees");
    await screen.findByRole("heading", { name: "Fees and commission" });
    await user.click(screen.getByRole("button", { name: "New / bulk rate" }));
    await user.click(screen.getByRole("checkbox", { name: "Groceries" }));
    await user.type(screen.getByLabelText(/Rate \(basis points\)/), "9999");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText("Enter a whole number from 0 to 5000.")).toBeTruthy();
  });

  it("bulk-creating a rate for two categories adds one row per target after confirming with a reason", async () => {
    const user = userEvent.setup();
    renderApp("/fees");
    await screen.findByRole("heading", { name: "Fees and commission" });
    expect(screen.getByText("Showing 5 of 9")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "New / bulk rate" }));
    await user.click(screen.getByRole("checkbox", { name: "Groceries" }));
    await user.click(screen.getByRole("checkbox", { name: "Electronics" }));
    await user.type(screen.getByLabelText(/Rate \(basis points\)/), "250");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    expect(screen.getByText("Apply this rate to 2 targets?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(screen.getByText("Write a reason before continuing.")).toBeTruthy();

    await pasteInto(
      user,
      screen.getByLabelText(/Reason for this action/),
      "Quarterly category review",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(screen.getByText("Showing 5 of 11")).toBeTruthy());
    expect(screen.getAllByText(/2\.50%/).length).toBeGreaterThan(0);
  });

  it("switches to the Seller rate requests tab and shows the pending approval queue", async () => {
    const user = userEvent.setup();
    renderApp("/fees");
    await screen.findByRole("heading", { name: "Fees and commission" });
    await user.click(screen.getByRole("tab", { name: "Seller rate requests" }));
    expect((await screen.findAllByText("Anand Kirana Store")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Pending").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Approved").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Rejected").length).toBeGreaterThan(0);
  });

  it("approving a pending seller rate request requires a reason, then marks it approved", async () => {
    const user = userEvent.setup();
    renderApp("/fees");
    await screen.findByRole("heading", { name: "Fees and commission" });
    await user.click(screen.getByRole("tab", { name: "Seller rate requests" }));
    await screen.findAllByText("Anand Kirana Store");

    const row = tableRowFor("Anand Kirana Store");
    await user.click(within(row).getByRole("button", { name: "Approve" }));
    expect(screen.getByText("Approve the rate change for Home and kitchen?")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(screen.getByText("Write a reason before continuing.")).toBeTruthy();

    await pasteInto(
      user,
      screen.getByLabelText(/Reason for this action/),
      "Matches the seller's volume",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() =>
      expect(tableRowFor("Anand Kirana Store").textContent).toContain("Approved"),
    );
    expect(tableRowFor("Anand Kirana Store").textContent).toContain("Matches the seller's volume");
  });

  it("declining a pending seller rate request requires a reason, then marks it rejected", async () => {
    const user = userEvent.setup();
    renderApp("/fees");
    await screen.findByRole("heading", { name: "Fees and commission" });
    await user.click(screen.getByRole("tab", { name: "Seller rate requests" }));
    await screen.findAllByText("Modern Electronics");

    const row = tableRowFor("Wireless Earbuds");
    await user.click(within(row).getByRole("button", { name: "Decline" }));
    expect(screen.getByText("Decline the rate change for Wireless Earbuds?")).toBeTruthy();

    await pasteInto(
      user,
      screen.getByLabelText(/Reason for this action/),
      "Above the category cap",
    );
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(tableRowFor("Wireless Earbuds").textContent).toContain("Rejected"));
  });

  it("the fee calculator computes commission, GST on commission and net seller payout in paise", async () => {
    const user = userEvent.setup();
    renderApp("/fees");
    await screen.findByRole("heading", { name: "Fees and commission" });
    await user.click(screen.getByRole("tab", { name: "Fee calculator" }));
    await screen.findByText("Estimated breakdown");

    expect(ddFor("Selling price")?.textContent).toContain("1,000");
    expect(ddFor("Commission (1.00%)")?.textContent).toContain("10");
    expect(ddFor("GST on commission (18%)")?.textContent).toContain("1.80");
    expect(ddFor("Estimated net seller payout")?.textContent).toContain("988.20");
  });

  it("picking a rate from the calculator's dropdown fills in its bps", async () => {
    const user = userEvent.setup();
    renderApp("/fees");
    await screen.findByRole("heading", { name: "Fees and commission" });
    await user.click(screen.getByRole("tab", { name: "Fee calculator" }));
    await screen.findByText("Estimated breakdown");

    await user.selectOptions(screen.getByLabelText("Apply rate from"), "rate-electronics-current");
    expect((screen.getByLabelText(/Rate \(basis points\)/) as HTMLInputElement).value).toBe("350");
  });
});
