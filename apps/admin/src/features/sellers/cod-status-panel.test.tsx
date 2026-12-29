import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { getMessages } from "@korza/i18n";
import { IntlProvider } from "use-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetSupabaseMock, supabaseMock } from "../../test/supabase-mock";
import { CodStatusPanel } from "./cod-status-panel";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "b2900000-0000-7000-8000-000000000a01";
const show = (codStatus: "disabled" | "eligible" | "enabled" | "blocked" = "disabled") =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <IntlProvider locale="en" messages={getMessages("en", ["adminSellers"])}>
        <CodStatusPanel sellerId={SELLER} name="Alpha" codStatus={codStatus} />
      </IntlProvider>
    </QueryClientProvider>,
  );
const rpcCalls = () => supabaseMock.rpc.mock.calls;

beforeEach(() => {
  resetSupabaseMock();
  supabaseMock.rpc.mockImplementation(async () => ({ data: {}, error: null }));
});

describe("self-delivery cash on delivery", () => {
  it("shows the current value", () => {
    show("disabled");
    expect(screen.getByText("Current: Not enabled")).toBeTruthy();
  });

  it("needs a reason, then saves the chosen status", async () => {
    const user = userEvent.setup();
    show("disabled");
    await user.click(screen.getByRole("button", { name: "Change" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.selectOptions(within(dialog).getByLabelText(/^New status/), "enabled");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      within(dialog).getByText("Choose a status and write a reason of at least 3 characters."),
    ).toBeTruthy();
    expect(rpcCalls()).toHaveLength(0);
    await user.type(
      within(dialog).getByRole("textbox"),
      "Ops approved self-delivery cash collection",
    );
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(rpcCalls()).toHaveLength(1));
    expect(rpcCalls()[0]![0]).toBe("admin_set_seller_cod_status");
    expect(rpcCalls()[0]![1]).toMatchObject({
      p_seller_id: SELLER,
      p_cod_status: "enabled",
      p_reason: "Ops approved self-delivery cash collection",
    });
  });

  it("maps maker_checker to a readable message", async () => {
    supabaseMock.rpc.mockImplementation(async () => ({
      data: null,
      error: { message: "maker_checker" },
    }));
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Change" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.type(within(dialog).getByRole("textbox"), "Testing");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await within(dialog).findByText(
        "A staff member who owns, created or is otherwise linked to this seller cannot decide this. Ask a different admin.",
      ),
    ).toBeTruthy();
  });
});
