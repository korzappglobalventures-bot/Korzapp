import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "b4300000-0000-7000-8000-0000000000a1";

type Store = {
  seller_id: string;
  display_name: string;
  slug: string;
  status: string;
  logo_path: string | null;
  description: string | null;
  maker_story: string | null;
  grievance: { name: string | null; phone: string | null; email: string | null };
  version: number;
  can_edit: boolean;
  updated_at: string | null;
};

const baseStore = (over: Partial<Store> = {}): Store => ({
  seller_id: SELLER,
  display_name: "Rangoli Home Studio",
  slug: "rangoli",
  status: "approved",
  logo_path: null,
  description: "Jaipur pottery",
  maker_story: null,
  grievance: { name: "Asha", phone: "+919876543210", email: "asha@example.com" },
  version: 2,
  can_edit: true,
  updated_at: null,
  ...over,
});

type Handlers = {
  get?: () => Promise<{ data: unknown; error: unknown }>;
  update?: (args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;
};

/** One rpc router: the seller gate's current_seller_ids plus the two store RPCs. */
function serve({ get, update }: Handlers) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "get_my_store") return get ? get() : { data: baseStore(), error: null };
    if (name === "update_store_profile") {
      return update ? update(args as Record<string, unknown>) : { data: baseStore(), error: null };
    }
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}
const calls = (name: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === name);

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

async function openEdit() {
  const user = userEvent.setup();
  renderApp("/settings/store");
  await user.click(await screen.findByRole("button", { name: "Edit" }));
  return user;
}

describe("store profile: view", () => {
  it("shows the saved details and an Edit button for someone who can edit", async () => {
    serve({});
    renderApp("/settings/store");
    expect(await screen.findByText("Rangoli Home Studio")).toBeTruthy();
    expect(screen.getByText("Jaipur pottery")).toBeTruthy();
    expect(screen.getByText("asha@example.com")).toBeTruthy();
    expect(screen.getAllByText("Not added yet").length).toBeGreaterThan(0); // the empty maker story
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    expect(calls("get_my_store")[0]?.[1]).toEqual({ p_seller_id: null });
  });

  it("hides Edit and explains why for staff without the Store settings permission", async () => {
    serve({ get: async () => ({ data: baseStore({ can_edit: false }), error: null }) });
    renderApp("/settings/store");
    await screen.findByText("Rangoli Home Studio");
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.getByText("Only the store owner can change these details.")).toBeTruthy();
  });

  it("says a suspended store cannot be edited", async () => {
    serve({
      get: async () => ({ data: baseStore({ can_edit: false, status: "suspended" }), error: null }),
    });
    renderApp("/settings/store");
    expect(await screen.findByText("This store cannot be edited right now.")).toBeTruthy();
  });

  it("shows an error with Try again when the load fails, and recovers", async () => {
    let fails = 0;
    serve({
      get: async () => {
        if (fails < 2) {
          fails += 1;
          return { data: null, error: { message: "TypeError: Failed to fetch" } };
        }
        return { data: baseStore(), error: null };
      },
    });
    const user = userEvent.setup();
    renderApp("/settings/store");
    expect(
      await screen.findByText("We could not load your store profile.", {}, { timeout: 4000 }),
    ).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Rangoli Home Studio")).toBeTruthy();
  });

  it("shows the not-found state for an account with no store", async () => {
    serve({ get: async () => ({ data: null, error: { message: "not_found" } }) });
    renderApp("/settings/store");
    expect(await screen.findByText("No store found")).toBeTruthy();
  });
});

describe("store profile: edit and save", () => {
  it("shows errors under the fields and sends nothing when the form is invalid", async () => {
    serve({
      get: async () => ({
        data: baseStore({ grievance: { name: null, phone: null, email: null } }),
        error: null,
      }),
    });
    const user = await openEdit();
    await user.clear(screen.getByLabelText(/Store name/));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Store name must be 3 to 60 characters.")).toBeTruthy();
    expect(screen.getByText("Enter a contact email.")).toBeTruthy();
    expect(calls("update_store_profile")).toHaveLength(0);
  });

  it("rejects a bad phone number with a message", async () => {
    serve({});
    const user = await openEdit();
    const phone = screen.getByLabelText(/Contact phone/);
    await user.clear(phone);
    await user.type(phone, "12345");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(
      await screen.findByText("Enter a 10-digit mobile number that starts with 6, 7, 8 or 9."),
    ).toBeTruthy();
    expect(calls("update_store_profile")).toHaveLength(0);
  });

  it("warns that a new name shows on listings", async () => {
    serve({});
    const user = await openEdit();
    expect(screen.queryByText(/will show on all your listings/)).toBeNull();
    await user.type(screen.getByLabelText(/Store name/), " Two");
    expect(
      screen.getByText("The new name will show on all your listings and to customers."),
    ).toBeTruthy();
  });

  it("waits for the server: no saved state until the RPC answers, then shows the result", async () => {
    let finish: (v: { data: unknown; error: unknown }) => void = () => {};
    serve({ update: () => new Promise((resolve) => (finish = resolve)) });
    const user = await openEdit();
    await user.type(screen.getByLabelText(/Store name/), " Two");
    await user.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => expect(calls("update_store_profile")).toHaveLength(1));
    // still the form, still the old data: nothing was applied optimistically
    expect(screen.queryByText("Your store profile is saved.")).toBeNull();
    expect(screen.getByLabelText(/Store name/)).toBeTruthy();

    finish({
      data: baseStore({ display_name: "Rangoli Home Studio Two", version: 3 }),
      error: null,
    });
    expect(await screen.findByText("Your store profile is saved.")).toBeTruthy();
    expect(screen.getByText("Rangoli Home Studio Two")).toBeTruthy();

    const args = calls("update_store_profile")[0]?.[1] as Record<string, unknown>;
    expect(args["p_seller_id"]).toBe(SELLER);
    expect(args["p_expected_version"]).toBe(2);
    expect(args["p_patch"]).toEqual({ display_name: "Rangoli Home Studio Two" });
    expect(typeof args["p_idempotency_key"]).toBe("string");
  });

  it("returns to the view without a call when nothing changed", async () => {
    serve({});
    const user = await openEdit();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("button", { name: "Edit" })).toBeTruthy();
    expect(calls("update_store_profile")).toHaveLength(0);
  });

  it("clears an optional field with null and writes the phone as +91", async () => {
    serve({});
    const user = await openEdit();
    await user.clear(screen.getByLabelText(/Short description/));
    const phone = screen.getByLabelText(/Contact phone/);
    await user.clear(phone);
    await user.type(phone, "9123456789");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText("Your store profile is saved.");
    expect(calls("update_store_profile")[0]?.[1]).toMatchObject({
      p_patch: { description: null, grievance_phone: "+919123456789" },
    });
  });

  it.each([
    ["stale_version", /changed somewhere else/],
    ["forbidden", /do not have permission/],
    ["seller_not_editable", /cannot be edited right now/],
    ["invalid_input", /were not accepted/],
    ["something unexpected", /could not save your changes/],
  ])("shows a clear message for %s and keeps the form open", async (code, text) => {
    serve({ update: async () => ({ data: null, error: { message: code } }) });
    const user = await openEdit();
    await user.type(screen.getByLabelText(/Store name/), " Two");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.getByLabelText(/Store name/)).toBeTruthy();
    expect(screen.queryByText("Your store profile is saved.")).toBeNull();
  });

  it("offers Reload after a stale version", async () => {
    serve({ update: async () => ({ data: null, error: { message: "stale_version" } }) });
    const user = await openEdit();
    await user.type(screen.getByLabelText(/Store name/), " Two");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await user.click(await screen.findByRole("button", { name: "Reload" }));
    expect(await screen.findByRole("button", { name: "Edit" })).toBeTruthy();
    await waitFor(() => expect(calls("get_my_store").length).toBeGreaterThan(1));
  });

  it("retries a dropped connection with the SAME idempotency key", async () => {
    let n = 0;
    serve({
      update: async () => {
        n += 1;
        return n === 1
          ? { data: null, error: { message: "TypeError: Failed to fetch" } }
          : {
              data: baseStore({ display_name: "Rangoli Home Studio Two", version: 3 }),
              error: null,
            };
      },
    });
    const user = await openEdit();
    await user.type(screen.getByLabelText(/Store name/), " Two");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(/Check your connection/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByText("Your store profile is saved.");
    const keys = calls("update_store_profile").map(
      (c) => (c[1] as Record<string, unknown>)["p_idempotency_key"],
    );
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
  });

  it("Cancel leaves without saving", async () => {
    serve({});
    const user = await openEdit();
    await user.type(screen.getByLabelText(/Store name/), " Two");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("button", { name: "Edit" })).toBeTruthy();
    expect(calls("update_store_profile")).toHaveLength(0);
  });
});

describe("navigation", () => {
  it("lists More in the bottom nav and reaches the store profile from it", async () => {
    serve({});
    const user = userEvent.setup();
    renderApp("/");
    await screen.findAllByRole("link", { name: "More" });
    await user.click(screen.getAllByRole("link", { name: "More" })[0]!);
    await user.click(await screen.findByRole("link", { name: /Store profile/ }));
    expect(await screen.findByRole("heading", { name: "Store profile" })).toBeTruthy();
  });
});
