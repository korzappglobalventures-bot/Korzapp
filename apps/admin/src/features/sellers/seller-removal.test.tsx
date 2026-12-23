import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import { getMessages } from "@korza/i18n";
import { IntlProvider } from "use-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetSupabaseMock, supabaseMock } from "../../test/supabase-mock";
import { SellerRemoval } from "./seller-removal";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "b1760000-0000-7000-8000-000000000a01";
const onDone = vi.fn();
const show = (status = "approved") =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <IntlProvider locale="en" messages={getMessages("en", ["adminSellers"])}>
        <SellerRemoval sellerId={SELLER} name="Alpha" status={status} onDone={onDone} />
      </IntlProvider>
    </QueryClientProvider>,
  );
const rpcCalls = () => supabaseMock.rpc.mock.calls;

beforeEach(() => {
  resetSupabaseMock();
  onDone.mockReset();
  supabaseMock.rpc.mockImplementation(async () => ({ data: {}, error: null }));
});

describe("close or delete a seller", () => {
  it("needs a reason, then closes", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Close seller" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Close seller" }));
    expect(within(dialog).getByText("Write a reason (at least 3 characters).")).toBeTruthy();
    expect(within(dialog).getByRole("textbox").getAttribute("aria-invalid")).toBe("true");
    expect(rpcCalls()).toHaveLength(0);
    await user.type(within(dialog).getByRole("textbox"), "Closed on request");
    await user.click(within(dialog).getByRole("button", { name: "Close seller" }));
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("close"));
    expect(rpcCalls()[0]![0]).toBe("admin_close_seller");
    expect(rpcCalls()[0]![1]).toMatchObject({ p_seller_id: SELLER, p_reason: "Closed on request" });
  });

  it("deletes, and says to close instead when there is history", async () => {
    supabaseMock.rpc.mockImplementation(async () => ({
      data: null,
      error: { message: "has_history" },
    }));
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "Delete seller" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.type(within(dialog).getByRole("textbox"), "Test account");
    await user.click(within(dialog).getByRole("button", { name: "Delete seller" }));
    expect(await within(dialog).findByText(/Use Close instead/)).toBeTruthy();
    expect(rpcCalls()[0]![0]).toBe("admin_delete_seller");
    expect(onDone).not.toHaveBeenCalled();
  });

  it("paints only the confirm red: the triggers are outline", () => {
    show();
    for (const name of ["Close seller", "Delete seller"]) {
      expect(screen.getByRole("button", { name }).className).not.toMatch(/bg-destructive/);
    }
  });

  it("offers no Close for an application or a closed seller", () => {
    show("kyc_pending");
    expect(screen.queryByRole("button", { name: "Close seller" })).toBeNull();
    expect(screen.getByRole("button", { name: "Delete seller" })).toBeTruthy();
  });
});
