import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "56800000-0000-7000-8000-000000000001";
let PREFS: unknown;
let SAVE_ERROR: string | null = null;

function serve() {
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "my_notification_prefs") return { data: PREFS, error: null };
    if (name === "set_my_notification_prefs")
      return SAVE_ERROR
        ? { data: null, error: { message: SAVE_ERROR } }
        : { data: { channels: ["sms"], version: 2 }, error: null };
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}
const calls = (n: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === n);

beforeEach(() => {
  PREFS = { channels: ["whatsapp", "sms"], has_phone: true, has_email: false, version: 1 };
  SAVE_ERROR = null;
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("seller message settings", () => {
  it("shows the saved order, explains the missing email and shows no contact value", async () => {
    serve();
    renderApp("/settings/messages");
    expect(await screen.findByText("Choice 1 of 2")).toBeTruthy();
    expect(screen.getByText(/no email on this account/i)).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/\+91|@/);
  });

  it("saves the chosen order, and refuses to save with nothing ticked", async () => {
    serve();
    const user = userEvent.setup();
    renderApp("/settings/messages");
    await screen.findByText("Choice 1 of 2");
    await user.click(screen.getByRole("button", { name: "Move WhatsApp down" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("set_my_notification_prefs").length).toBe(1));
    expect(calls("set_my_notification_prefs")[0]![1]).toEqual({ p_channels: ["sms", "whatsapp"] });
    expect(await screen.findByText("Saved.")).toBeTruthy();
    await user.click(screen.getByRole("checkbox", { name: "Use Text message (SMS)" }));
    await user.click(screen.getByRole("checkbox", { name: "Use WhatsApp" }));
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Tick at least one way for us to reach you.")).toBeTruthy();
  });

  it("shows a plain message when saving fails", async () => {
    SAVE_ERROR = "TypeError: Failed to fetch";
    serve();
    const user = userEvent.setup();
    renderApp("/settings/messages");
    await screen.findByText("Choice 1 of 2");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Check your connection/)).toBeTruthy();
  });
});
