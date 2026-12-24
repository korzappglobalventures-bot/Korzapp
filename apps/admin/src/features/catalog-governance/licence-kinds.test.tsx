import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

let kinds: unknown[] = [];
let failWith: string | null = null;
const calls = (n: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === n);

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  kinds = [];
  failWith = null;
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "holds_permission") return { data: true, error: null };
    if (name === "admin_categories_list")
      return { data: { categories: [], licence_codes: [], truncated: false }, error: null };
    if (name === "admin_licence_kinds")
      return { data: { fixed: ["bis", "fssai"], kinds, limit: 100 }, error: null };
    if (name === "admin_licence_kind_save" || name === "admin_licence_kind_delete") {
      if (failWith) return { data: null, error: { message: failWith } };
      return { data: { ok: true }, error: null };
    }
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
});

describe("licence kinds tab", () => {
  it("lists the built-in words and says no extra kinds exist", async () => {
    renderApp("/catalog-governance?tab=licences");
    expect(await screen.findByText("No extra kinds yet")).toBeTruthy();
    expect(screen.getByText("Built-in kinds: bis, fssai.")).toBeTruthy();
  });

  it("validates the code, then saves a kind", async () => {
    const user = userEvent.setup();
    renderApp("/catalog-governance?tab=licences");
    await user.type(await screen.findByLabelText(/^Code/), "Bad Code");
    await user.click(screen.getByRole("button", { name: "Save kind" }));
    expect(await screen.findByText(/Use lower-case letters, digits and underscores/)).toBeTruthy();
    expect(calls("admin_licence_kind_save")).toHaveLength(0);
    await user.clear(screen.getByLabelText(/^Code/));
    await user.type(screen.getByLabelText(/^Code/), "halal");
    await user.type(screen.getByLabelText(/^Name/), "Halal certificate");
    await user.click(screen.getByRole("button", { name: "Save kind" }));
    await waitFor(() => expect(calls("admin_licence_kind_save")).toHaveLength(1));
    expect(calls("admin_licence_kind_save")[0]![1]).toEqual({
      p_code: "halal",
      p_name: "Halal certificate",
      p_note: null,
    });
  });

  it("refuses to delete a kind that is in use, in words", async () => {
    kinds = [
      {
        code: "halal",
        name: "Halal",
        note: null,
        created_at: "2026-12-01T01:00:00Z",
        by_you: true,
        categories: 1,
        shops: 0,
      },
    ];
    failWith = "kind_in_use";
    const user = userEvent.setup();
    renderApp("/catalog-governance?tab=licences");
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText(/Reason/), "not needed any more");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(
      await within(dialog).findByText("A category or a shop record still uses this kind."),
    ).toBeTruthy();
  });
});
