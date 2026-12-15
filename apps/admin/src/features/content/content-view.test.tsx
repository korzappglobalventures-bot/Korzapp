import { screen, within } from "@testing-library/react";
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

function tableRowFor(text: string) {
  return screen
    .getAllByText(text)
    .map((el) => el.closest("tr"))
    .find((tr) => tr !== null);
}

describe("ContentView", () => {
  it("lists static and legal pages with their status", async () => {
    renderApp("/content");
    await screen.findByRole("heading", { name: "Content, FAQs & templates" });
    const row = tableRowFor("Terms of Use");
    expect(row).toBeTruthy();
    expect(within(row!).getByText("Published")).toBeTruthy();
  });

  it("refuses to publish a version without a reason", async () => {
    const user = userEvent.setup();
    renderApp("/content");
    await screen.findByRole("heading", { name: "Content, FAQs & templates" });
    const row = tableRowFor("Grievance Page")!;
    await user.click(within(row).getByRole("button", { name: "Publish version" }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(screen.getByText("A reason is required.")).toBeTruthy();
  });

  it("publishes a draft page once a reason is given", async () => {
    const user = userEvent.setup();
    renderApp("/content");
    await screen.findByRole("heading", { name: "Content, FAQs & templates" });
    const row = tableRowFor("Returns Policy")!;
    await user.click(within(row).getByRole("button", { name: "Publish version" }));
    await pasteInto(user, screen.getByLabelText(/Reason/), "Legal review complete");
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    const updatedRow = tableRowFor("Returns Policy")!;
    expect(within(updatedRow).getByText("Published")).toBeTruthy();
  });

  it("switches to the FAQs tab and lists FAQs", async () => {
    const user = userEvent.setup();
    renderApp("/content");
    await screen.findByRole("heading", { name: "Content, FAQs & templates" });
    await user.click(screen.getByRole("tab", { name: "FAQs" }));
    expect(screen.getAllByText("How do I track my order?").length).toBeGreaterThan(0);
  });

  it("switches to the Notification templates tab and previews a template", async () => {
    const user = userEvent.setup();
    renderApp("/content");
    await screen.findByRole("heading", { name: "Content, FAQs & templates" });
    await user.click(screen.getByRole("tab", { name: "Notification templates" }));
    const row = tableRowFor("order_confirmed")!;
    await user.click(within(row).getByRole("button", { name: "Preview" }));
    expect(screen.getByText(/Your Korza order/)).toBeTruthy();
  });
});
