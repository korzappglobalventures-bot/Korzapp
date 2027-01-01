import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { isActivePath } from "../shell/nav-config";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { env } from "../../lib/env";
import { mapAssistedError } from "./assisted-api";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const OWNER = "0a5f0000-0000-4000-8000-000000000001";

function serve({
  held = true,
  rpc = () => ({ data: { id: "s-1", display_name: "Kota Weaves", status: "applied" } }),
}: {
  held?: boolean;
  rpc?: (args: Record<string, unknown>) => { data?: unknown; error?: { message: string } };
} = {}) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    if (name === "holds_permission")
      // without the key this person still enters the admin app (orders.view), the desk refuses
      return {
        data: a.p_key === "sellers.onboard_assisted" ? held : a.p_key === "orders.view",
        error: null,
      };
    if (name === "create_seller_application") {
      const out = rpc(a);
      return { data: out.data ?? null, error: out.error ?? null };
    }
    return { data: null, error: { message: "forbidden" } };
  });
}
const rpcCalls = (name: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === name);

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

async function fill(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText(/Seller's mobile number/), "91234 56789");
  await user.type(screen.getByLabelText(/^Store name/), "Kota Weaves");
  await user.selectOptions(screen.getByLabelText(/^Tax registration/), "C");
  await user.selectOptions(screen.getByLabelText(/^State/), "08");
}

describe("assisted onboarding /sellers/new (class A 15)", () => {
  it("creates the seller's account, then the application owned by it", async () => {
    serve();
    supabaseMock.functions.invoke.mockResolvedValue({ data: { user_id: OWNER }, error: null });
    const user = userEvent.setup();
    renderApp("/sellers/new");
    expect(await screen.findByRole("heading", { level: 1, name: "Add a seller" })).toBeTruthy();
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Create account and application" }));
    expect(await screen.findByText("Application created for Kota Weaves")).toBeTruthy();
    expect(supabaseMock.functions.invoke).toHaveBeenCalledWith("create-seller-auth-user", {
      body: { phone: "+919123456789" },
    });
    expect(rpcCalls("create_seller_application")[0]![1]).toMatchObject({
      p_display_name: "Kota Weaves",
      p_tax_segment: "C",
      p_home_state_code: "08",
      p_owner_user_id: OWNER,
    });
    // the phone is shown masked, never in full
    expect(screen.getByText(/\+91 \*\*\*\*\*\*6789/)).toBeTruthy();
  });

  it("offers an invitation message with the shop name and a WhatsApp link, and copies it", async () => {
    serve();
    supabaseMock.functions.invoke.mockResolvedValue({ data: { user_id: OWNER }, error: null });
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    renderApp("/sellers/new");
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Create account and application" }));
    const box = (await screen.findByLabelText("Invitation message")) as HTMLTextAreaElement;
    expect(box.value).toContain("Kota Weaves");
    expect(box.value).not.toContain("9123456789"); // the message never carries the number
    const wa = screen.getByRole("link", { name: "Send on WhatsApp" }) as HTMLAnchorElement;
    expect(wa.href.startsWith("https://wa.me/919123456789?text=")).toBe(true);
    expect(wa.rel).toContain("noopener");
    await user.click(screen.getByRole("button", { name: "Copy message" }));
    expect(writeText).toHaveBeenCalledWith(box.value);
    expect(await screen.findByText("Message copied.")).toBeTruthy();
  });

  it("shows a general invitation link before any seller exists, and says what is missing without the seller app address", async () => {
    serve();
    const before = env.sellerUrl;
    try {
      env.sellerUrl = "";
      const view = renderApp("/sellers/new");
      expect(await screen.findByText(/VITE_SELLER_URL/)).toBeTruthy();
      view.unmount();
      env.sellerUrl = "https://seller.example/";
      const user = userEvent.setup();
      const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
      renderApp("/sellers/new");
      const box = (await screen.findByLabelText("Invitation link")) as HTMLTextAreaElement;
      expect(box.value).toContain("https://seller.example/onboarding");
      expect(box.value).not.toContain("example//onboarding");
      const wa = screen.getByRole("link", { name: "Send on WhatsApp" }) as HTMLAnchorElement;
      expect(wa.href.startsWith("https://wa.me/?text=")).toBe(true);
      await user.click(screen.getByRole("button", { name: "Copy message" }));
      expect(writeText).toHaveBeenCalledWith(box.value);
    } finally {
      env.sellerUrl = before;
    }
  });

  it("checks every field before calling anything and focuses the first wrong one", async () => {
    serve();
    const user = userEvent.setup();
    renderApp("/sellers/new");
    await user.click(await screen.findByRole("button", { name: "Create account and application" }));
    expect(
      await screen.findByText("Enter a 10-digit mobile number that starts with 6, 7, 8 or 9."),
    ).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText(/Seller's mobile number/)),
    );
    expect(supabaseMock.functions.invoke).not.toHaveBeenCalled();
  });

  it("does not ask for the account again when only the application step failed", async () => {
    let n = 0;
    serve({
      rpc: () =>
        ++n === 1
          ? { error: { message: "Failed to fetch" } }
          : { data: { id: "s-1", display_name: "Kota Weaves", status: "applied" } },
    });
    supabaseMock.functions.invoke.mockResolvedValue({ data: { user_id: OWNER }, error: null });
    const user = userEvent.setup();
    renderApp("/sellers/new");
    await fill(user);
    const submit = screen.getByRole("button", { name: "Create account and application" });
    await user.click(submit);
    expect(await screen.findByText(/Check your connection and try again/)).toBeTruthy();
    await user.click(submit);
    expect(await screen.findByText("Application created for Kota Weaves")).toBeTruthy();
    expect(supabaseMock.functions.invoke).toHaveBeenCalledTimes(1);
    // same values, same key: the server can replay instead of creating twice
    const keys = rpcCalls("create_seller_application").map(
      (c) => (c[1] as Record<string, unknown>).p_idempotency_key,
    );
    expect(keys[0]).toBe(keys[1]);
  });

  it("says no access without the permission", async () => {
    serve({ held: false });
    renderApp("/sellers/new");
    expect(await screen.findByText("You do not have access to this desk")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Create account and application" })).toBeNull();
  });
});

describe("assisted onboarding helpers", () => {
  it("maps the Edge Function and RPC refusals to words, never raw text", () => {
    expect(mapAssistedError(new Error("phone_already_registered"))).toBe("phoneTaken");
    expect(mapAssistedError(new Error("already_has_store"))).toBe("alreadyHasStore");
    expect(mapAssistedError(new Error("http_502"))).toBe("unavailable");
    expect(mapAssistedError(new Error("boom"))).toBe("unknown");
  });
  it("marks Add a seller, not Sellers, as the current page on /sellers/new", () => {
    expect(isActivePath("/sellers/new", "/sellers/new")).toBe(true);
    expect(isActivePath("/sellers/new", "/sellers")).toBe(false);
    expect(isActivePath("/sellers/abc", "/sellers")).toBe(true);
    expect(isActivePath("/", "/")).toBe(true);
  });
});
